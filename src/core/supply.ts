// Раздел «Расчёт поставки»: настройки формы и расчёт для экрана. Движок (supplyHub.ts) — перенос MP Hub на тех же отчётах
// Ozon: «Заказы» (FBO и FBS) и «Управление остатками»; резерв — как в MP Hub, деление по кластерам — своё: каждый заказ
// ровно одному кластеру (доставка → отгрузка → ближайший выбранный), без приоритетов и наценок.
// Экран показывает то же, что лист Excel и MP Hub: резерв по товару и поставку по кластерам.
import { shiftDay } from './dates'
import {
  CANCELLED,
  DEFAULT_CLUSTERS,
  FALLBACK_CLUSTER,
  buildClusterDemand,
  calculate,
  clusterRefs,
  clusterRouter,
  collapseCards,
  collapseWarehouses,
  validOrders,
  type CalcResult,
  type ClusterEdit,
  type ClusterRef,
  type OrderLine,
  type StockItem,
  type WarehouseItem,
} from './supplyHub'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export type { ClusterEdit, ClusterRef, OrderLine, StockItem, WarehouseItem }

// ---------- настройки ----------

/** Товар в заявках на поставку, как в MP Hub: 'yes' — считать уже едущим (вычитать из поставки); 'summary' — в расчёт
 *  не идёт, но виден в сводке; 'no' — не учитывать и не показывать. На числа расчёта влияет только 'yes'. */
export type RequestsMode = 'summary' | 'yes' | 'no'
export const REQUESTS_MODES: RequestsMode[] = ['summary', 'yes', 'no']

export interface SupplySettings {
  /** Горизонт планирования: на сколько дней нужен запас. */
  horizon: number
  /** Коэффициент роста продаж. */
  growth: number
  /** За какой период считать заказы: последние N дней (включая сегодня) или даты «с — по». */
  windowMode: 'days' | 'range'
  windowDays: number
  windowFrom: string
  windowTo: string
  /** Учитывать заказы FBS. */
  fbs: boolean
  /** Что делать с товаром в заявках на поставку. */
  requests: RequestsMode
  /** Считать потребность по каждому кластеру отдельно. Снята — общий дефицит товара делится между кластерами по долям
   *  продаж. */
  byCluster: boolean
  /** Возить ли в кластер — только то, что продавец поменял сам (по названию). */
  clusters: Record<string, ClusterEdit>
}

/** Значения по умолчанию — как в форме расчёта MP Hub (горизонт 60, заявки — только в сводке). */
export const DEFAULT_SUPPLY: SupplySettings = { horizon: 60, growth: 1, windowMode: 'days', windowDays: 28, windowFrom: '', windowTo: '', fbs: false, requests: 'summary', byCluster: true, clusters: {} }
export const SUPPLY_MAX_DAYS = 180
export const FALLBACK_NAME = FALLBACK_CLUSTER
const DAY = /^\d{4}-\d{2}-\d{2}$/
const KNOWN = new Map(DEFAULT_CLUSTERS.map((c) => [c.name, c]))

/** Правки кластеров: только известные кластеры и только «возить», если отличается от справочника. Прежние приоритет,
 *  наценка и комментарий больше не нужны и отбрасываются. */
function normalizeEdits(raw: unknown, legacy: { excluded?: unknown }): Record<string, ClusterEdit> {
  const out: Record<string, ClusterEdit> = {}
  const put = (name: string, include: unknown) => {
    const base = KNOWN.get(name)
    if (!base || typeof include !== 'boolean') return
    if (include !== base.include) out[name] = { include }
    else delete out[name]
  }
  // прежние настройки: список «не возим»
  if (Array.isArray(legacy.excluded)) {
    const off = new Set(legacy.excluded.map(String))
    if (![...off].every((name) => /^\d+$/.test(name))) for (const c of DEFAULT_CLUSTERS) put(c.name, c.name === FALLBACK_CLUSTER || !off.has(c.name))
  }
  if (isObj(raw)) for (const [name, v] of Object.entries(raw)) if (isObj(v)) put(name, v.include)
  return out
}

export function normalizeSupply(raw: (Partial<SupplySettings> & { weeks?: unknown; includeShipment?: unknown; includeRequests?: unknown; excluded?: unknown; prefs?: unknown }) | null | undefined): SupplySettings {
  const clamp = (v: unknown, min: number, max: number, fallback: number) => (Number.isFinite(Number(v)) && v !== null && v !== '' && typeof v !== 'boolean' ? Math.min(max, Math.max(min, Number(v))) : fallback)
  // настройки, сохранённые до перехода на заказы: окно было в неделях
  const legacyDays = Number.isFinite(Number(raw?.weeks)) && Number(raw?.weeks) > 0 ? Number(raw?.weeks) * 7 : DEFAULT_SUPPLY.windowDays
  const from = typeof raw?.windowFrom === 'string' && DAY.test(raw.windowFrom) ? raw.windowFrom : ''
  const to = typeof raw?.windowTo === 'string' && DAY.test(raw.windowTo) ? raw.windowTo : ''
  return {
    horizon: Math.round(clamp(raw?.horizon, 7, 180, DEFAULT_SUPPLY.horizon)),
    growth: clamp(raw?.growth, 0.1, 5, DEFAULT_SUPPLY.growth),
    windowMode: raw?.windowMode === 'range' && from && to && from <= to ? 'range' : 'days',
    windowDays: Math.round(clamp(raw?.windowDays, 1, SUPPLY_MAX_DAYS, legacyDays)),
    windowFrom: from,
    windowTo: to,
    fbs: raw?.fbs === true,
    // прежние настройки: галочка «считать уже едущим»
    requests: REQUESTS_MODES.includes(raw?.requests as RequestsMode) ? (raw?.requests as RequestsMode) : raw?.includeRequests === true || raw?.includeShipment === true ? 'yes' : DEFAULT_SUPPLY.requests,
    byCluster: raw?.byCluster !== false,
    clusters: normalizeEdits(raw?.clusters, { excluded: raw?.excluded }),
  }
}

export interface SupplyWindow {
  from: string
  to: string
  days: number
}

/** Дни периода заказов по настройкам; «последние N дней» кончаются сегодняшним днём (по Москве). */
export function supplyWindow(raw: SupplySettings, today: string): SupplyWindow {
  const settings = normalizeSupply(raw)
  const span = (from: string, to: string): SupplyWindow => ({ from, to, days: Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1 })
  if (settings.windowMode === 'range') return span(settings.windowFrom, settings.windowTo)
  return span(shiftDay(today, -(settings.windowDays - 1)), today)
}

// ---------- результат для экрана ----------

export interface ClusterInfo {
  id: string
  name: string
  included: boolean
  /** Не возим: куда уходят заказы, когда кластер отгрузки тоже не выбран (ближайший выбранный) и сколько до него км. */
  target: string | null
  distance: number | null
}

export interface SupplyCluster {
  id: string
  name: string
  /** Спрос за период, шт (вместе с перенесённым из выключенных кластеров). */
  demand: number
  /** Остаток: «Доступно» + «Готовим к продаже». */
  stock: number
  /** Едет: «В пути» + «Возвращаются» (и «В заявках», если выбрано «да»). */
  channel: number
  /** В заявках на поставку в этом кластере (как есть в отчёте, при любом выборе). */
  requests: number
  need: number
  deficit: number
  surplus: number
  /** Доля кластера в продажах товара, %. */
  share?: number
}

export interface SupplyRow {
  sku: string
  offer_id: string
  name: string
  /** «Доступно» + «Готовим к продаже» и «едет» по карточке. */
  stock: number
  transit: number
  /** В заявках на поставку по карточке. */
  requests: number
  /** Заказано за период, шт. */
  sold: number
  /** Расчётная скорость продаж в день (с ростом). */
  perDay: number
  /** На сколько дней хватит остатка; null — продаж нет. */
  cover: number | null
  /** Довезти всего, шт. */
  deficit: number
  clusters: SupplyCluster[]
}

export interface SupplyResult {
  rows: SupplyRow[]
  clusters: ClusterInfo[]
  from: string
  to: string
  days: number
  /** Довезти всего по магазину. */
  total: number
  /** В заявках на поставку всего по магазину и вошли ли они в «едет». */
  requests: number
  requestsCounted: boolean
  byCluster: boolean
  /** Что вошло в спрос, штуки: FBO, FBS; отменённые (не идут); товары, которых нет в остатках FBO (не идут); из вошедших —
   *  заказы без кластера доставки и отгрузки (разнесены по кластерам товара пропорционально его остальным заказам). */
  orders: { fbo: number; fbs: number; cancelled: number; unknown: number; noCluster: number }
}

/** Всё о расчёте: результат движка (для Excel и файлов заявки), справочник кластеров и вид для экрана. */
export interface SupplyCalc {
  calc: CalcResult
  refs: ClusterRef[]
  /** Заказы, вошедшие в расчёт (период, схемы), — для Excel. */
  orders: OrderLine[]
  screen: SupplyResult
}

/** Остатки и заказы, прочитанные из отчётов Ozon. */
export interface SupplyInputs {
  items: StockItem[]
  wh: WarehouseItem[]
}

/** Кластеры для экрана: возить ли и куда уходят заказы невыбранного кластера. */
export function clusterList(settings: SupplySettings): ClusterInfo[] {
  const refs = clusterRefs(settings.clusters)
  const router = clusterRouter(refs)
  return refs.map((r) => ({ id: r.name, name: r.name, included: r.include, target: r.include ? null : router.nearest(r.name), distance: r.include ? null : router.distance(r.name) }))
}

const cmpName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Расчёт поставки за дни [from, to]: движок MP Hub и вид для экрана. Ошибки данных — SupplyError с понятным текстом. */
export function supplyCalc(stock: SupplyInputs, orders: OrderLine[], raw: SupplySettings, window: { from: string; to: string }): SupplyCalc {
  const settings = normalizeSupply(raw)
  const refs = clusterRefs(settings.clusters)
  const used = orders.filter((o) => o.day >= window.from && o.day <= window.to && (o.scheme === 'FBO' || settings.fbs))
  const cards = collapseCards(stock.items)
  const wh = collapseWarehouses(stock.wh)
  const withRequests = settings.requests === 'yes'
  const calc = calculate(cards, wh, used, refs, { horizon_days: settings.horizon, growth: settings.growth, by_cluster: settings.byCluster, include_requests: settings.requests, window_days: null, window_from: window.from, window_to: window.to })
  const router = clusterRouter(refs)
  const included = router.included
  const position = new Map(refs.map((r, i) => [r.name, i]))
  // остатки по артикулу и кластеру
  const byPair = new Map<string, [number, number, number, number, number]>()
  for (const w of wh) {
    const k = `${w.article}\u0000${w.cluster}`
    const s = byPair.get(k) ?? [0, 0, 0, 0, 0]
    s[0] += w.available
    s[1] += w.preparing
    s[2] += w.in_transit
    s[3] += w.returning
    s[4] += w.in_requests
    byPair.set(k, s)
  }
  const pairStock = (article: string, cluster: string) => {
    const s = byPair.get(`${article}\u0000${cluster}`)
    return { stock: s ? s[0] + s[1] : 0, channel: s ? s[2] + s[3] + (withRequests ? s[4] : 0) : 0, requests: s ? s[4] : 0 }
  }
  const valid = validOrders(used)
  const inWindow = valid.filter((o) => o.day >= calc.window.start && o.day <= calc.window.end)
  const articles = new Set(cards.map((c) => c.article))
  const counted = { fbo: 0, fbs: 0, cancelled: 0, unknown: 0, noCluster: 0 }
  for (const o of used) {
    if (o.status === CANCELLED) counted.cancelled += o.qty
    else if (!articles.has(o.article)) counted.unknown += o.qty
    else {
      counted[o.scheme === 'FBO' ? 'fbo' : 'fbs'] += o.qty
      if (router.route(o) === null) counted.noCluster += o.qty
    }
  }
  const sorter = (list: SupplyCluster[]) => list.sort((a, b) => b.deficit - a.deficit || b.demand - a.demand || (position.get(a.name) ?? 1e9) - (position.get(b.name) ?? 1e9) || cmpName(a.name, b.name))
  const perArticle = new Map<string, SupplyCluster[]>()
  if (settings.byCluster) {
    for (const d of buildClusterDemand(calc.reserve, valid, wh.length ? wh : null, refs, calc.window, settings.horizon, settings.growth, withRequests)) {
      const list = perArticle.get(d.article) ?? []
      list.push({ id: d.cluster, name: d.cluster, demand: d.demand, stock: d.stock, channel: d.channel, requests: pairStock(d.article, d.cluster).requests, need: d.need, deficit: d.deficit, surplus: d.surplus })
      perArticle.set(d.article, list)
    }
  } else {
    const sales = new Map<string, Map<string, number>>()
    for (const o of inWindow) {
      const cluster = router.route(o)
      if (cluster === null) continue
      const per = sales.get(o.article) ?? new Map<string, number>()
      per.set(cluster, (per.get(cluster) ?? 0) + o.qty)
      sales.set(o.article, per)
    }
    const dist = new Map(calc.distributions.map((d) => [d.article, d]))
    for (const article of articles) {
      const d = dist.get(article)
      const per = sales.get(article) ?? new Map<string, number>()
      const names = new Set([...(d ? d.alloc.keys() : []), ...[...per.keys()].filter((n) => included.has(n)), ...wh.filter((w) => w.article === article && included.has(w.cluster)).map((w) => w.cluster)])
      perArticle.set(article, [...names].map((name) => ({ id: name, name, demand: per.get(name) ?? 0, ...pairStock(article, name), need: 0, deficit: d?.alloc.get(name) ?? 0, surplus: 0, ...(d?.shares.has(name) ? { share: d.shares.get(name) } : {}) })))
    }
  }
  const deficitOf = new Map<string, number>()
  for (const d of calc.distributions) deficitOf.set(d.article, (deficitOf.get(d.article) ?? 0) + d.deficit)
  const cardOf = new Map(cards.map((c) => [`${c.article}\u0000${c.sku}`, c]))
  const shown = new Set<string>()
  const rank = (cover: number | null, base: number) => (base === 0 ? 2 : cover !== null && cover < settings.horizon ? 0 : 1)
  const rows: SupplyRow[] = calc.reserve
    .map((r, i) => [r, i] as const)
    .sort((a, b) => rank(a[0].days_cover, a[0].base_speed) - rank(b[0].days_cover, b[0].base_speed) || b[0].base_speed - a[0].base_speed || a[1] - b[1])
    .map(([r]) => {
      const card = cardOf.get(`${r.article}\u0000${r.sku}`)
      // у артикула с несколькими карточками кластеры и поставка показываются один раз — у первой
      const first = !shown.has(r.article)
      shown.add(r.article)
      return {
        sku: r.sku,
        offer_id: r.article,
        name: card?.name ?? '',
        stock: r.available,
        transit: r.in_channel,
        requests: Math.trunc(card?.in_requests ?? 0),
        sold: r.sales_window,
        perDay: r.calc_speed,
        cover: r.days_cover,
        deficit: first ? (deficitOf.get(r.article) ?? 0) : 0,
        clusters: first ? sorter(perArticle.get(r.article) ?? []) : [],
      }
    })
  const total = calc.distributions.reduce((n, d) => n + d.deficit, 0)
  const requests = cards.reduce((n, c) => n + Math.trunc(c.in_requests), 0)
  return {
    calc,
    refs,
    orders: used,
    screen: { rows, clusters: clusterList(settings), from: calc.window.start, to: calc.window.end, days: calc.window.days, total, requests, requestsCounted: withRequests, byCluster: settings.byCluster, orders: counted },
  }
}

/** Количества к поставке по кластерам: кластер -> [артикул, штук][]; кластеры по убыванию объёма. */
export function supplyByCluster(result: SupplyResult): { id: string; name: string; total: number; lines: [string, number][] }[] {
  const map = new Map<string, { id: string; name: string; total: number; lines: [string, number][] }>()
  for (const row of result.rows) {
    for (const c of row.clusters) {
      if (c.deficit <= 0) continue
      let entry = map.get(c.id)
      if (!entry) {
        entry = { id: c.id, name: c.name, total: 0, lines: [] }
        map.set(c.id, entry)
      }
      entry.total += c.deficit
      entry.lines.push([row.offer_id || row.sku, c.deficit])
    }
  }
  return [...map.values()].sort((a, b) => b.total - a.total)
}
