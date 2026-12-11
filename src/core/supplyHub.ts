// Расчёт поставки: разбор отчётов Ozon («Управление остатками», «Заказы») и резерв — перенос MP Hub один в один
// (modules/supply/backend/engine), день заказа — как в файле (UTC), как в MP Hub. Деление по кластерам — своё, по правилу
// продавца: каждый заказ ровно одному кластеру (доставка → отгрузка → ближайший выбранный по дорогам), без приоритетов и наценок.
import { readXlsxSheets } from './xlsx'

// ---------- данные (model.py) ----------

export const FALLBACK_CLUSTER = 'Москва, МО и Дальние регионы'
export const REQUEST_MODES = ['summary', 'yes', 'no'] as const
export type RequestsMode = (typeof REQUEST_MODES)[number]
export const CANCELLED = 'Отменён'
export const DELIVERED = 'Доставлен'

/** Строка листа «Товары» отчёта «Управление остатками» (до отсева уценки). */
export interface StockItem {
  offer: string
  sku: string
  name: string
  status: string
  days_to_end: number
  avg_daily_sales: number
  available: number
  preparing: number
  in_requests: number
  in_transit: number
  returning: number
  sign: string
}

/** Карточка (артикул + SKU) после отсева уценки и схлопывания строк «Признака товара». */
export interface StockCard {
  article: string
  sku: string
  name: string
  liquidity: string
  days_to_end: number
  ssp28: number
  available: number
  preparing: number
  in_requests: number
  in_transit: number
  returning: number
}

/** Строка листа «Товар-склад» (до отсева уценки). Пустой кластер или склад — null. */
export interface WarehouseItem {
  offer: string
  sku: string
  cluster: string | null
  warehouse: string | null
  available: number
  preparing: number
  in_requests: number
  in_transit: number
  returning: number
  sign: string
}

/** Остатки артикула на складе кластера. */
export interface WarehouseRow {
  article: string
  cluster: string
  warehouse: string
  available: number
  preparing: number
  in_requests: number
  in_transit: number
  returning: number
}

/** Строка заказа. n — сколько одинаковых строк отчёта сложено в эту (по строкам считаются выкуп и число заказов). */
export interface OrderLine {
  article: string
  sku: string
  qty: number
  /** День «Принят в обработку», ГГГГ-ММ-ДД. */
  day: string
  status: string
  scheme: 'FBO' | 'FBS'
  /** «Кластер отгрузки»; у FBS — название склада отгрузки. */
  ship_cluster: string | null
  warehouse: string | null
  dst_cluster: string | null
  n?: number
}

/** Кластер и возим ли туда. */
export interface ClusterRef {
  name: string
  include: boolean
}

export interface ReserveRow {
  article: string
  sku: string
  liquidity: string
  ssp28: number
  available: number
  sales_window: number
  sales_14d: number
  ssp_window: number
  ssp_14d: number
  base_speed: number
  calc_speed: number
  need: number
  in_channel: number
  reserve: number
  surplus: number
  days_cover: number | null
  deficit: number
  buyout_pct: number
}

/** Распределение дефицита артикула по кластерам; порядок ключей alloc значим для вывода. */
export interface Distribution {
  article: string
  deficit: number
  alloc: Map<string, number>
  shares: Map<string, number>
}

export interface ClusterDemand {
  article: string
  cluster: string
  demand: number
  need: number
  stock: number
  channel: number
  deficit: number
  surplus: number
}

export interface Window {
  start: string
  end: string
  days: number
}

export interface Params {
  horizon_days: number
  growth: number
  by_cluster: boolean
  include_requests: RequestsMode
  window_days: number | null
  window_from: string | null
  window_to: string | null
  fallback_cluster?: string
}

export class SupplyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SupplyError'
  }
}

const lines = (o: OrderLine): number => o.n ?? 1
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const DAY_MS = 86_400_000
const dayNum = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS
const dayOf = (num: number): string => new Date(num * DAY_MS).toISOString().slice(0, 10)

// ---------- числа (numeric.py) ----------

/** round() Python без знаков: ближайшее целое, точные половины — к чётному. */
export function pyRound(value: number): number {
  const floor = Math.floor(value)
  const rest = value - floor
  if (rest !== 0.5) return rest < 0.5 ? floor : floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** round(x, n) Python: десятичное округление точного двоичного значения, точные половины — к чётному. */
export function pyRoundN(value: number, digits: number): number {
  if (!Number.isFinite(value)) return value
  const scaled = value * 10 ** digits
  if (Math.abs(scaled - Math.trunc(scaled)) === 0.5 && Number.isInteger(scaled * 2)) return pyRound(scaled) / 10 ** digits
  return Number(value.toFixed(digits))
}

/** Как numpy.round / Series.round: умножить на 10**n, округлить до чётного, разделить. */
export const npRound = (value: number, digits = 0): number => {
  const factor = 10 ** digits
  return pyRound(value * factor) / factor
}

/** Квантиль «linear» как pandas.Series.quantile. */
export function quantileLinear(sorted: number[], q: number): number {
  const n = sorted.length
  const fraction = (q * 100) / 100
  const virtual = (n - 1) * fraction
  const previous = Math.floor(virtual)
  const following = Math.min(previous + 1, n - 1)
  const gamma = virtual - previous
  const low = sorted[previous]
  const high = sorted[following]
  const diff = high - low
  let result = low + diff * gamma
  if (gamma >= 0.5) result = high - diff * (1 - gamma)
  return result
}

// ---------- ячейки отчётов (core/cells.py, core/files.py) ----------

const DOT_ZERO = /^(-?\d+)\.0+$/
const SPACES = /[\s​﻿]+/g
const NUMBER_TAIL = /[\s ₽руб.]*$/

export function cleanStr(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return Number.isFinite(value) ? (Number.isInteger(value) ? String(value) : String(value)) : ''
  let text = String(value).trim()
  if (text && (text.includes(' ') || text[0] === "'")) text = text.replace(/ /g, ' ').trim().replace(/^'+/, '').trim()
  return text
}

export function normSku(value: unknown): string {
  const text = cleanStr(value)
  const match = DOT_ZERO.exec(text)
  return match ? match[1] : text
}

export function toFloatOrNull(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const raw = String(value)
  if (!raw.trim()) return null
  const quick = Number(raw.replace(',', '.'))
  if (raw.trim() !== '' && /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(raw.replace(',', '.')) && Number.isFinite(quick)) return quick
  let text = raw.replace(SPACES, '').replace(/%/g, '')
  if (text && !/\d$/.test(text)) text = text.replace(NUMBER_TAIL, '')
  if (text.includes(',')) {
    if (!text.includes('.')) text = text.replace(/,/g, '.')
    else if (text.lastIndexOf(',') > text.lastIndexOf('.')) text = text.replace(/\./g, '').replace(/,/g, '.')
    else text = text.replace(/,/g, '')
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return null
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

export const toFloat = (value: unknown, fallback = 0): number => toFloatOrNull(value) ?? fallback
export const toInt = (value: unknown, fallback = 0): number => {
  const number = toFloatOrNull(value)
  return number === null ? fallback : Math.trunc(number)
}

/** Нижний регистр, «ё» как «е», неразрывные пробелы и переносы как пробел, пробелы схлопнуты. */
export function normText(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value).replace(/ /g, ' ').replace(/​/g, '').toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean).join(' ')
}

/** Колонка, в заголовке которой есть все части образца (подстроки без учёта регистра и «ё»). */
function findCol(headers: string[], ...patterns: string[][]): number | null {
  const normalized = headers.map(normText)
  for (const pattern of patterns) {
    const parts = pattern.map(normText)
    for (let i = 0; i < normalized.length; i++) if (normalized[i] && parts.every((p) => normalized[i].includes(p))) return i
  }
  return null
}

/** Колонка по точному названию; нет такой — по подстроке. */
function pickCol(headers: string[], exact: string[], ...contains: string[]): number | null {
  const normalized = headers.map(normText)
  for (const name of exact) {
    const target = normText(name)
    const found = normalized.indexOf(target)
    if (found >= 0) return found
  }
  return findCol(headers, ...contains.map((c) => [c]), ...exact.map((e) => [e]))
}

/** Время из отчёта «Заказы» (ГГГГ-ММ-ДД ЧЧ:ММ:СС, UTC) -> московский день. */
function moscowDay(text: string, asInFile = false): string | null {
  const t = text.trim()
  let ms: number | null = null
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(t)
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t)
  if (iso) {
    const [, y, mo, d, h = '0', mi = '0', s = '0', zone] = iso
    ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
    if (zone && zone !== 'Z') {
      const sign = zone[0] === '-' ? -1 : 1
      const digits = zone.slice(1).replace(':', '')
      ms -= sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))) * 60_000
    }
  } else if (dmy) {
    const [, d, mo, y, h = '0', mi = '0', s = '0'] = dmy
    ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
  }
  if (ms === null || !Number.isFinite(ms)) return null
  return new Date(ms + (asInFile ? 0 : 3 * 3_600_000)).toISOString().slice(0, 10)
}

/** Текст CSV -> строки ячеек (разделитель — тот, что чаще в первой строке; кавычки и "" внутри — как в модуле csv). */
export function readCsv(text: string): string[][] {
  const body = text.replace(/^﻿/, '')
  const first = body.slice(0, body.search(/\r?\n/) >>> 0 || body.length)
  const counts = [';', ',', '\t'].map((d) => [d, first.split(d).length - 1] as const)
  const delimiter = counts.reduce((a, b) => (b[1] > a[1] ? b : a))[0]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c !== ''))
}

// ---------- разбор отчётов Ozon (core/datasets/kinds/orders.py, stock.py; modules/supply inputs.py) ----------

/** Отчёт «Заказы» (CSV) одной схемы -> строки заказов. asInFile — дата из файла как есть, по UTC (так считает MP Hub и
 *  расчёт поставки расширения); без него — день по Москве. */
export function parseOrdersReport(text: string, scheme: 'FBO' | 'FBS', asInFile = false): OrderLine[] {
  const grid = readCsv(text)
  const headerAt = grid.findIndex((r) => {
    const cells = r.map(normText)
    return ['принят в обработку', 'статус'].every((k) => cells.some((c) => c.includes(k)))
  })
  if (headerAt < 0) throw new SupplyError('Ozon прислал отчёт «Заказы» без колонок «Принят в обработку» и «Статус».')
  const headers = grid[headerAt].map((h) => h.replace(/ /g, ' ').split(/\s+/).filter(Boolean).join(' '))
  const col = {
    ordered: pickCol(headers, ['Принят в обработку'], 'принят в обработку'),
    status: pickCol(headers, ['Статус'], 'статус'),
    sku: pickCol(headers, ['SKU'], 'sku'),
    offer: pickCol(headers, ['Артикул'], 'артикул'),
    qty: pickCol(headers, ['Количество'], 'количество'),
    src: pickCol(headers, ['Кластер отгрузки'], 'кластер отгрузки'),
    warehouse: pickCol(headers, ['Склад отгрузки'], 'склад отгрузки'),
    dst: pickCol(headers, ['Кластер доставки'], 'кластер доставки'),
  }
  const get = (raw: string[], index: number | null): string => (index === null ? '' : (raw[index] ?? ''))
  const out: OrderLine[] = []
  for (const raw of grid.slice(headerAt + 1)) {
    const sku = normSku(get(raw, col.sku))
    const offer = cleanStr(get(raw, col.offer))
    const status = cleanStr(get(raw, col.status))
    if (!(sku || offer || status)) continue
    const day = col.ordered === null ? null : moscowDay(cleanStr(get(raw, col.ordered)), asInFile)
    if (!day) continue
    const qty = col.qty === null ? 1 : toInt(get(raw, col.qty), 0)
    out.push(makeOrderLine({ scheme, article: offer, sku, qty, day, status, ship: cleanStr(get(raw, col.src)), warehouse: cleanStr(get(raw, col.warehouse)), dst: cleanStr(get(raw, col.dst)) }))
  }
  return out
}

/** Одинаковые строки заказов складываются (штуки и число строк): так их меньше хранить, а расчёт тот же. */
export function packOrders(orders: OrderLine[]): OrderLine[] {
  const map = new Map<string, OrderLine>()
  for (const o of orders) {
    const key = [o.scheme, o.status, o.day, o.ship_cluster, o.warehouse, o.dst_cluster, o.article, o.sku].join('\u0000')
    const have = map.get(key)
    if (have) {
      have.qty += o.qty
      have.n = (have.n ?? 1) + lines(o)
    } else map.set(key, { ...o, n: lines(o) })
  }
  return [...map.values()]
}

/** Шапка листа отчёта остатков: две первые строки склеиваются («Ликвидность Статус», «Недоступно к продаже Готовим…»). */
function combined(grid: string[][]): string[] {
  const width = Math.max(0, ...grid.slice(0, 2).map((r) => r.length))
  const out: string[] = []
  for (let i = 0; i < width; i++) {
    const parts = grid.slice(0, 2).map((r) => (r[i] ?? '').trim() === '' ? '' : String(r[i]).replace(/ /g, ' '))
    out.push(`${parts[0]} ${parts[1] ?? ''}`.trim())
  }
  return out
}

/** Отчёт «Управление остатками» (xlsx) -> строки листов «Товары» и «Товар-склад». */
export async function parseStockReport(bytes: Uint8Array): Promise<{ items: StockItem[]; wh: WarehouseItem[] }> {
  const sheets = await readXlsxSheets(bytes, ['Товары', 'Товар-склад'])
  const goods = sheets.get('Товары')
  const places = sheets.get('Товар-склад')
  if (!goods || !places) throw new SupplyError('В отчёте «Управление остатками» нет листов «Товары» и «Товар-склад»: Ozon изменил отчёт.')
  const find = (headers: string[], ...keys: string[]): number | null => findCol(headers, keys)
  const need = (m: Record<string, number | null>, sheet: string): Record<string, number> => {
    const missing = Object.entries(m).filter(([, v]) => v === null).map(([k]) => k)
    if (missing.length) throw new SupplyError(`В отчёте «Управление остатками» на листе «${sheet}» нет нужных колонок: Ozon изменил отчёт.`)
    return m as Record<string, number>
  }
  let headers = combined(goods)
  const g = need({ offer: find(headers, 'артикул'), name: find(headers, 'название'), sku: find(headers, 'sku'), status: find(headers, 'статус'), days: find(headers, 'дней до конца'), ssp: find(headers, 'среднесуточные продажи'), available: find(headers, 'доступно к продаже'), requests: find(headers, 'заявках на поставку'), transit: find(headers, 'поставках в пути'), returning: find(headers, 'возвращаются') }, 'Товары')
  let preparing = find(headers, 'готовим к продаже')
  let sign = find(headers, 'признак товара')
  const at = (raw: string[], index: number | null): string => (index !== null && index < raw.length ? raw[index] : '')
  const items: StockItem[] = []
  for (const raw of goods.slice(4)) {
    const offer = cleanStr(at(raw, g.offer))
    if (!offer) continue
    items.push({ offer, sku: normSku(at(raw, g.sku)), name: cleanStr(at(raw, g.name)), status: cleanStr(at(raw, g.status)), days_to_end: toFloat(at(raw, g.days)), avg_daily_sales: toFloat(at(raw, g.ssp)), available: toFloat(at(raw, g.available)), preparing: toFloat(at(raw, preparing)), in_requests: toFloat(at(raw, g.requests)), in_transit: toFloat(at(raw, g.transit)), returning: toFloat(at(raw, g.returning)), sign: cleanStr(at(raw, sign)) })
  }
  headers = combined(places)
  const firstRow = (places[0] ?? []).map(normText)
  const cluster = find(headers, 'кластер')
  let warehouse = find(headers, 'склад')
  if (warehouse === cluster) warehouse = null
  if (warehouse === null) {
    const i = firstRow.indexOf('склад')
    warehouse = i >= 0 ? i : null
  }
  const w = need({ offer: find(headers, 'артикул'), cluster, warehouse, available: find(headers, 'доступно к продаже'), requests: find(headers, 'заявках на поставку'), transit: find(headers, 'поставках в пути'), returning: find(headers, 'возвращаются') }, 'Товар-склад')
  preparing = find(headers, 'готовим к продаже')
  const skuCol = find(headers, 'sku')
  sign = find(headers, 'признак товара')
  const blank = (v: string): string | null => v || null
  const wh: WarehouseItem[] = []
  for (const raw of places.slice(4)) {
    const offer = cleanStr(at(raw, w.offer))
    if (!offer) continue
    wh.push({ offer, sku: normSku(at(raw, skuCol)), cluster: blank(cleanStr(at(raw, w.cluster))), warehouse: blank(cleanStr(at(raw, w.warehouse))), available: toInt(at(raw, w.available)), preparing: toInt(at(raw, preparing)), in_requests: toInt(at(raw, w.requests)), in_transit: toInt(at(raw, w.transit)), returning: toInt(at(raw, w.returning)), sign: cleanStr(at(raw, sign)) })
  }
  return { items, wh }
}

// ---------- остатки (stock.py) ----------

export const isDiscount = (sign: string): boolean => (sign || '').toLowerCase().includes('уценк')

export function collapseCards(items: StockItem[]): StockCard[] {
  const rows = items.filter((i) => !isDiscount(i.sign))
  const ordered = rows.map((item, i) => [item, i] as const).sort((a, b) => b[0].available - a[0].available || a[1] - b[1]).map(([item]) => item)
  const key = (i: StockItem): string => `${i.offer}\u0000${i.sku}`
  const groups = new Map<string, StockItem[]>()
  for (const item of ordered) {
    const k = key(item)
    const list = groups.get(k)
    if (list) list.push(item)
    else groups.set(k, [item])
  }
  const sums = new Map<string, number[]>()
  for (const item of rows) {
    const k = key(item)
    const total = sums.get(k) ?? [0, 0, 0, 0, 0]
    total[0] += item.available
    total[1] += item.preparing
    total[2] += item.in_requests
    total[3] += item.in_transit
    total[4] += item.returning
    sums.set(k, total)
  }
  return [...groups.entries()].map(([k, group]) => {
    const head = group[0]
    const [available, preparing, requests, transit, returning] = sums.get(k)!
    return { article: head.offer, sku: head.sku, name: group.find((r) => r.name)?.name ?? '', liquidity: head.status, days_to_end: head.days_to_end, ssp28: head.avg_daily_sales, available, preparing, in_requests: requests, in_transit: transit, returning }
  })
}

export function collapseWarehouses(items: WarehouseItem[]): WarehouseRow[] {
  const sums = new Map<string, [string, string, string, number[]]>()
  for (const item of items) {
    if (isDiscount(item.sign) || item.cluster === null || item.warehouse === null) continue
    const k = `${item.offer}\u0000${item.cluster}\u0000${item.warehouse}`
    const entry = sums.get(k) ?? [item.offer, item.cluster, item.warehouse, [0, 0, 0, 0, 0]]
    const t = entry[3]
    t[0] += item.available
    t[1] += item.preparing
    t[2] += item.in_requests
    t[3] += item.in_transit
    t[4] += item.returning
    sums.set(k, entry)
  }
  return [...sums.values()].map(([article, cluster, warehouse, t]) => ({ article, cluster, warehouse, available: t[0], preparing: t[1], in_requests: t[2], in_transit: t[3], returning: t[4] }))
}

// ---------- заказы (orders.py) ----------

export function makeOrderLine(o: { scheme: 'FBO' | 'FBS'; article: string; sku: string; qty: number; day: string; status: string; ship: string; warehouse: string; dst: string }): OrderLine {
  let ship: string | null = o.ship.trim() || null
  const wh = o.warehouse.trim() || null
  if (o.scheme === 'FBS' && wh) ship = wh
  return { article: o.article.trim(), sku: o.sku.trim(), qty: o.qty, day: o.day, status: o.status.trim(), scheme: o.scheme, ship_cluster: ship, warehouse: wh, dst_cluster: o.dst.trim() || null }
}

export const validOrders = (orders: OrderLine[]): OrderLine[] => orders.filter((o) => o.status !== CANCELLED)

/** Процент выкупа по строкам «Доставлен» и «Отменён»: общий и по артикулам (0..100). */
export function buyoutRate(orders: OrderLine[]): [number, Map<string, number>] {
  let total = 0
  let delivered = 0
  const counts = new Map<string, [number, number]>()
  for (const o of orders) {
    if (o.status !== DELIVERED && o.status !== CANCELLED) continue
    const n = lines(o)
    total += n
    if (o.status === DELIVERED) delivered += n
    if (!o.article) continue
    const pair = counts.get(o.article) ?? [0, 0]
    pair[0] += n
    if (o.status === DELIVERED) pair[1] += n
    counts.set(o.article, pair)
  }
  const perArticle = new Map<string, number>()
  for (const [article, [n, d]] of counts) perArticle.set(article, n > 0 ? (d / n) * 100 : 0)
  return [total > 0 ? (delivered / total) * 100 : 0, perArticle]
}

export function resolveWindow(valid: OrderLine[], windowDays: number | null, from: string | null, to: string | null): Window {
  if (!valid.length) throw new SupplyError('Нет ни одного не отменённого заказа: считать скорость продаж не по чему.')
  let maxDay = valid[0].day
  let minDay = valid[0].day
  for (const o of valid) {
    if (o.day > maxDay) maxDay = o.day
    if (o.day < minDay) minDay = o.day
  }
  let start: string
  let end: string
  if (from && to) [start, end] = [from, to]
  else if (windowDays) {
    end = maxDay
    start = dayOf(dayNum(end) - (windowDays - 1))
  } else [start, end] = [minDay, maxDay]
  const days = dayNum(end) - dayNum(start) + 1
  if (days < 1) throw new SupplyError('Окно получилось пустым: дата «по» раньше даты «с». Поправьте даты.')
  return { start, end, days }
}

// ---------- резерв (reserve.py) ----------

const GUARD_DAYS = 14
const IDLE_RESERVE_CAP = 5

function qtyBy(orders: OrderLine[], key: 'article' | 'sku'): Map<string, number> {
  const sums = new Map<string, number>()
  for (const o of orders) sums.set(o[key], (sums.get(o[key]) ?? 0) + o.qty)
  return sums
}

function salesPerRow(cards: StockCard[], slice: OrderLine[], byArticle: Map<string, number>): number[] {
  const perRow = cards.map((c) => byArticle.get(c.article) ?? 0)
  const count = new Map<string, number>()
  for (const c of cards) count.set(c.article, (count.get(c.article) ?? 0) + 1)
  if (![...count.values()].some((n) => n > 1)) return perRow.map(pyRound)
  const bySku = qtyBy(slice, 'sku')
  const skuSales = cards.map((c) => bySku.get(c.sku) ?? 0)
  const groupSales = new Map<string, number>()
  cards.forEach((c, i) => groupSales.set(c.article, (groupSales.get(c.article) ?? 0) + skuSales[i]))
  return cards.map((c, i) => {
    const n = count.get(c.article)!
    let value = perRow[i]
    if (n > 1) {
      const total = groupSales.get(c.article)!
      value = value * (total > 0 ? skuSales[i] / total : 1 / n)
    }
    return pyRound(value)
  })
}

export function calculateReserve(cards: StockCard[], valid: OrderLine[], window: Window, horizon: number, growth: number, requestsInChannel: boolean): ReserveRow[] {
  const inWindow = valid.filter((o) => o.day >= window.start && o.day <= window.end)
  let maxDay = valid[0].day
  for (const o of valid) if (o.day > maxDay) maxDay = o.day
  const guardStart = dayOf(dayNum(maxDay) - (GUARD_DAYS - 1))
  const guardDays = dayNum(maxDay) - dayNum(guardStart) + 1
  const guard = valid.filter((o) => o.day >= guardStart)
  const salesWindow = salesPerRow(cards, inWindow, qtyBy(inWindow, 'article'))
  const salesGuard = salesPerRow(cards, guard, qtyBy(guard, 'article'))
  return cards.map((card, i) => {
    const windowSales = salesWindow[i]
    const guardSales = salesGuard[i]
    const sspWindow = npRound(windowSales / window.days, 2)
    const sspGuard = npRound(guardSales / guardDays, 2)
    let base = (window.days < 3 || windowSales < 3) && sspGuard > sspWindow ? sspGuard : sspWindow
    base = npRound(base, 2)
    const speed = npRound(base * growth, 2)
    const need = Math.ceil(speed * horizon)
    const inChannel = Math.trunc(card.in_transit + card.returning + (requestsInChannel ? card.in_requests : 0))
    const available = Math.trunc(card.available + card.preparing)
    const reserve = base === 0 ? (available > 0 ? Math.min(available, IDLE_RESERVE_CAP) : 0) : Math.min(Math.max(need - inChannel, 0), available)
    return {
      article: card.article, sku: card.sku, liquidity: card.liquidity, ssp28: card.ssp28, available, sales_window: windowSales, sales_14d: guardSales,
      ssp_window: sspWindow, ssp_14d: sspGuard, base_speed: base, calc_speed: speed, need, in_channel: inChannel, reserve,
      surplus: Math.max(available - reserve, 0), days_cover: speed > 0 ? Math.trunc(available / speed) : null, deficit: Math.max(need - inChannel - available, 0), buyout_pct: 0,
    }
  })
}

// ---------- распределение: каждый заказ — ровно одному кластеру ----------

/** Первый ключ с наибольшим значением (как max(dict, key=…) в Python). */
function firstMax<K>(keys: Iterable<K>, value: (key: K) => number): K {
  let best: K | undefined
  let bestValue = -Infinity
  for (const k of keys) {
    const v = value(k)
    if (best === undefined || v > bestValue) {
      best = k
      bestValue = v
    }
  }
  return best as K
}

const MSK = 'Москва, МО и Дальние регионы'
const SPB = 'Санкт-Петербург и СЗО'

/** Дороги между кластерами: [кластер, кластер, примерно км по дороге между их главными городами]. По ним ищется
 *  ближайший выбранный кластер — кратчайшим путём, через любые невыбранные. Карта связная: из любого кластера есть путь
 *  в любой, поэтому выбранный находится всегда. Расстояния примерные; Ozon расстояний между кластерами не даёт. */
export const CLUSTER_ROADS: readonly (readonly [string, string, number])[] = [
  [MSK, 'Тверь', 180],
  [MSK, 'Ярославль', 270],
  [MSK, 'Воронеж', 520],
  [MSK, SPB, 710],
  [MSK, 'Казань', 820],
  [MSK, 'Калининград', 1250],
  [MSK, 'Беларусь', 700],
  [SPB, 'Тверь', 530],
  [SPB, 'Ярославль', 800],
  [SPB, 'Калининград', 1000],
  [SPB, 'Беларусь', 800],
  ['Тверь', 'Ярославль', 300],
  ['Тверь', 'Беларусь', 720],
  ['Ярославль', 'Казань', 800],
  ['Воронеж', 'Саратов', 520],
  ['Воронеж', 'Ростов', 570],
  ['Ростов', 'Краснодар', 280],
  ['Ростов', 'Невинномысск', 430],
  ['Краснодар', 'Невинномысск', 290],
  ['Невинномысск', 'Махачкала', 560],
  ['Невинномысск', 'Грузия', 520],
  ['Махачкала', 'Грузия', 600],
  ['Махачкала', 'Азербайджан', 470],
  ['Грузия', 'Армения', 280],
  ['Грузия', 'Азербайджан', 570],
  ['Казань', 'Самара', 360],
  ['Казань', 'Уфа', 525],
  ['Казань', 'Пермь', 650],
  ['Самара', 'Саратов', 440],
  ['Самара', 'Оренбург', 420],
  ['Самара', 'Уфа', 460],
  ['Оренбург', 'Уфа', 370],
  ['Уфа', 'Пермь', 490],
  ['Уфа', 'Екатеринбург', 530],
  ['Пермь', 'Екатеринбург', 360],
  ['Екатеринбург', 'Тюмень', 330],
  ['Тюмень', 'Омск', 630],
  ['Омск', 'Новосибирск', 650],
  ['Омск', 'Астана', 750],
  ['Новосибирск', 'Красноярск', 800],
  ['Новосибирск', 'Алматы', 1500],
  ['Красноярск', 'Дальний Восток', 3600],
  ['Астана', 'Алматы', 1200],
  ['Алматы', 'Кыргызстан', 240],
  ['Кыргызстан', 'Узбекистан', 600],
  ['Узбекистан', 'Оренбург', 2000],
  ['Узбекистан', 'Туркменистан', 1300],
  ['Туркменистан', 'Оренбург', 2600],
]

const ROADS = new Map<string, [string, number][]>()
for (const [a, b, km] of CLUSTER_ROADS) {
  ROADS.set(a, [...(ROADS.get(a) ?? []), [b, km]])
  ROADS.set(b, [...(ROADS.get(b) ?? []), [a, km]])
}

/** Кратчайшие расстояния по дорогам от кластера до всех остальных (Дейкстра; кластеров три десятка). */
export function roadDistances(start: string): Map<string, number> {
  const dist = new Map([[start, 0]])
  const done = new Set<string>()
  for (;;) {
    let current: string | null = null
    for (const [name, d] of dist) if (!done.has(name) && (current === null || d < dist.get(current)! || (d === dist.get(current)! && cmp(name, current) < 0))) current = name
    if (current === null) return dist
    done.add(current)
    for (const [next, km] of ROADS.get(current) ?? []) {
      const d = dist.get(current)! + km
      if (d < (dist.get(next) ?? Infinity)) dist.set(next, d)
    }
  }
}

/** Куда относить заказы при выбранных кластерах. */
export interface ClusterRouter {
  /** Выбранные кластеры («возить»); ни одного не выбрано — считается выбранной Москва. */
  included: Set<string>
  /** Москва, если выбрана; иначе ближайший к ней выбранный. Сюда идёт то, что больше некуда отнести. */
  home: string
  /** Сам кластер, если выбран; иначе ближайший выбранный по дорогам. */
  nearest(cluster: string): string
  /** Сколько км до ближайшего выбранного (0 — сам выбран; null — кластера нет на карте, идёт в home). */
  distance(cluster: string): number | null
  /** Кластер, которому идёт заказ, — ровно один: доставка, если выбрана; иначе отгрузка этого заказа, если выбрана;
   *  иначе ближайший выбранный к доставке (нет доставки — к отгрузке). null — в заказе нет ни одного кластера. */
  route(o: OrderLine): string | null
}

export function clusterRouter(refs: ClusterRef[], fallback = FALLBACK_CLUSTER): ClusterRouter {
  let included = new Set(refs.filter((r) => r.include).map((r) => r.name))
  if (!included.size) included = new Set([fallback])
  const closest = (start: string): [string, number] | null => {
    let best: [string, number] | null = null
    for (const [name, d] of roadDistances(start)) if (included.has(name) && (best === null || d < best[1] || (d === best[1] && cmp(name, best[0]) < 0))) best = [name, d]
    return best
  }
  const home = included.has(fallback) ? fallback : (closest(fallback)?.[0] ?? [...included].sort(cmp)[0])
  const cache = new Map<string, [string, number] | null>()
  const lookup = (cluster: string): [string, number] | null => {
    if (included.has(cluster)) return [cluster, 0]
    if (!cache.has(cluster)) cache.set(cluster, closest(cluster))
    return cache.get(cluster)!
  }
  const nearest = (cluster: string): string => lookup(cluster)?.[0] ?? home
  const route = (o: OrderLine): string | null => {
    if (o.dst_cluster !== null && included.has(o.dst_cluster)) return o.dst_cluster
    if (o.ship_cluster !== null && included.has(o.ship_cluster)) return o.ship_cluster
    const from = o.dst_cluster ?? o.ship_cluster
    return from === null ? null : nearest(from)
  }
  return { included, home, nearest, distance: (cluster) => lookup(cluster)?.[1] ?? null, route }
}

/** Продажи по кластерам, куда их относит правило: артикул -> кластер -> штук. */
export function salesByCluster(valid: OrderLine[], router: ClusterRouter): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>()
  for (const o of valid) {
    const cluster = router.route(o)
    if (cluster === null) continue
    const per = result.get(o.article) ?? new Map<string, number>()
    per.set(cluster, (per.get(cluster) ?? 0) + o.qty)
    result.set(o.article, per)
  }
  return result
}

/** Общий дефицит артикула делится между кластерами пропорционально продажам (каждый заказ — одному кластеру, по правилу
 *  clusterRouter; заказы без кластера пропорций не меняют). Нет продаж — весь дефицит в home. */
export function buildDistribution(reserve: ReserveRow[], valid: OrderLine[], refs: ClusterRef[], fallback = FALLBACK_CLUSTER): Distribution[] {
  const router = clusterRouter(refs, fallback)
  const home = router.home
  const sales = salesByCluster(valid, router)
  const out: Distribution[] = []
  for (const row of reserve) {
    const deficit = Math.trunc(row.deficit)
    if (deficit <= 0) continue
    const per = sales.get(row.article) ?? new Map<string, number>()
    const clusterSales = new Map([...per.keys()].sort(cmp).map((c) => [c, per.get(c)!]))
    let total = 0
    for (const v of clusterSales.values()) total += v
    if (total === 0) {
      out.push({ article: row.article, deficit, alloc: new Map([[home, deficit]]), shares: new Map([[home, 100]]) })
      continue
    }
    const raw = new Map([...clusterSales].map(([c, v]) => [c, pyRound((deficit * v) / total)]))
    let sum = 0
    for (const v of raw.values()) sum += v
    if (sum !== deficit) {
      const top = firstMax(clusterSales.keys(), (c) => clusterSales.get(c)!)
      raw.set(top, raw.get(top)! + deficit - sum)
    }
    const alloc = new Map([...raw].filter(([, q]) => q > 0))
    out.push({ article: row.article, deficit, alloc, shares: new Map([...alloc.keys()].map((c) => [c, npRound((clusterSales.get(c)! / total) * 100, 1)])) })
  }
  return out
}

export function buildClusterDemand(reserve: ReserveRow[], valid: OrderLine[], stockWh: WarehouseRow[] | null, refs: ClusterRef[], window: Window, horizon: number, growth: number, includeRequests: boolean, fallback = FALLBACK_CLUSTER): ClusterDemand[] {
  const router = clusterRouter(refs, fallback)
  const included = router.included
  const articles = new Set(reserve.map((r) => r.article))
  const key = (a: string, c: string): string => `${a}\u0000${c}`
  const demand = new Map<string, number>()
  const add = (article: string, cluster: string, qty: number): void => {
    if (qty) demand.set(key(article, cluster), (demand.get(key(article, cluster)) ?? 0) + qty)
  }
  // каждый заказ — ровно одному кластеру (clusterRouter.route): не дублируется и не теряется
  const noCluster = new Map<string, number>()
  for (const o of valid) {
    if (!(o.day >= window.start && o.day <= window.end) || !articles.has(o.article)) continue
    const cluster = router.route(o)
    if (cluster !== null) add(o.article, cluster, o.qty)
    else noCluster.set(o.article, (noCluster.get(o.article) ?? 0) + o.qty)
  }
  // заказы без кластера доставки и отгрузки — по кластерам этого товара пропорционально его остальным заказам; других нет — в home
  for (const [article, qty] of noCluster) {
    const own = [...demand].filter(([k]) => k.startsWith(`${article}\u0000`))
    const total = own.reduce((n, [, v]) => n + v, 0)
    if (!total) add(article, router.home, qty)
    else for (const [k, v] of own) demand.set(k, v + (qty * v) / total)
  }
  const byCluster = new Map<string, number[]>()
  for (const row of stockWh ?? []) {
    const k = key(row.article, row.cluster)
    const total = byCluster.get(k) ?? [0, 0, 0, 0, 0]
    total[0] += row.available
    total[1] += row.preparing
    total[2] += row.in_transit
    total[3] += row.returning
    total[4] += row.in_requests
    byCluster.set(k, total)
  }
  const keys = new Set(demand.keys())
  for (const k of byCluster.keys()) {
    const [a, c] = k.split('\u0000')
    if (articles.has(a) && included.has(c)) keys.add(k)
  }
  const sorted = [...keys].map((k) => k.split('\u0000') as [string, string]).sort((x, y) => cmp(x[0], y[0]) || cmp(x[1], y[1]))
  return sorted.map(([article, cluster]) => {
    const qty = demand.get(key(article, cluster)) ?? 0
    const speed = window.days ? qty / window.days : 0
    const need = Math.ceil(speed * growth * horizon)
    const found = byCluster.get(key(article, cluster))
    const available = found ? Math.trunc(found[0] + found[1]) : 0
    const channel = found ? Math.trunc(found[2] + found[3] + (includeRequests ? found[4] : 0)) : 0
    return { article, cluster, demand: pyRound(qty), need, stock: available, channel, deficit: Math.max(need - channel - available, 0), surplus: Math.max(available - need, 0) }
  })
}

export function buildDistributionByCluster(reserve: ReserveRow[], valid: OrderLine[], stockWh: WarehouseRow[] | null, refs: ClusterRef[], window: Window, horizon: number, growth: number, includeRequests: boolean, fallback = FALLBACK_CLUSTER): Distribution[] {
  const rows = buildClusterDemand(reserve, valid, stockWh, refs, window, horizon, growth, includeRequests, fallback)
  const perArticle = new Map<string, ClusterDemand[]>()
  for (const r of rows) {
    const list = perArticle.get(r.article)
    if (list) list.push(r)
    else perArticle.set(r.article, [r])
  }
  const out: Distribution[] = []
  for (const [article, items] of perArticle) {
    const alloc = new Map(items.filter((r) => r.deficit > 0).map((r) => [r.cluster, r.deficit]))
    if (!alloc.size) continue
    let totalDemand = 0
    for (const r of items) totalDemand += r.demand
    const shares = new Map(items.filter((r) => alloc.has(r.cluster)).map((r) => [r.cluster, totalDemand ? pyRoundN((r.demand / totalDemand) * 100, 1) : 0]))
    let sum = 0
    for (const v of alloc.values()) sum += v
    out.push({ article, deficit: sum, alloc, shares })
  }
  const order = new Map<string, number>()
  reserve.forEach((r, i) => order.set(r.article, i))
  return out.map((d, i) => [d, i] as const).sort((a, b) => (order.get(a[0].article) ?? 1e9) - (order.get(b[0].article) ?? 1e9) || a[1] - b[1]).map(([d]) => d)
}

// ---------- весь расчёт (pipeline.py) ----------

export interface CalcResult {
  window: Window
  reserve: ReserveRow[]
  distributions: Distribution[]
  total_buyout_pct: number
  stock_wh: WarehouseRow[]
  orders_total: number
  orders_valid: number
  orders_cancelled: number
}

export function calculate(cards: StockCard[], stockWh: WarehouseRow[], orders: OrderLine[], refs: ClusterRef[], params: Params): CalcResult {
  if (!cards.length) throw new SupplyError('В отчёте «Управление остатками» не осталось ни одной карточки: пусто или все строки — уценка.')
  const valid = validOrders(orders)
  if (!valid.length) throw new SupplyError('Валидных заказов не найдено: в заказах за период нет ни одной строки кроме отменённых.')
  const window = resolveWindow(valid, params.window_days, params.window_from, params.window_to)
  const reserve = calculateReserve(cards, valid, window, params.horizon_days, params.growth, params.include_requests === 'yes')
  const [totalBuyout, perArticle] = buyoutRate(orders)
  for (const row of reserve) row.buyout_pct = perArticle.get(row.article) ?? 0
  const fallback = params.fallback_cluster ?? FALLBACK_CLUSTER
  const distributions = params.by_cluster
    ? buildDistributionByCluster(reserve, valid, stockWh.length ? stockWh : null, refs, window, params.horizon_days, params.growth, params.include_requests === 'yes', fallback)
    : buildDistribution(reserve, valid, refs, fallback)
  let total = 0
  let validLines = 0
  for (const o of orders) total += lines(o)
  for (const o of valid) validLines += lines(o)
  return { window, reserve, distributions, total_buyout_pct: totalBuyout, stock_wh: stockWh, orders_total: total, orders_valid: validLines, orders_cancelled: total - validLines }
}

// ---------- сводные таблицы (matrix.py) ----------

export const COVERAGE_ZERO_COLOR = 'F8696B'
export const COVERAGE_RAMP = ['FCA97A', 'FFD666', 'FFEB84', 'C6E08B', '63BE7B']
const NICE_STEPS = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]

export interface ColumnMeta {
  cluster: string
  warehouse: string | null
  is_total: boolean
}

export interface Band {
  upper: number | null
  color: string
  label: string
}

export function buildClusterPivot(source: [string, string, string | null, number][], articles: string[], clustersOrder: string[]): [ColumnMeta[], number[][]] {
  const pairKeys = new Set<string>()
  const onlyClusters = new Set<string>()
  for (const [, cluster, warehouse] of source) {
    if (warehouse !== null) pairKeys.add(`${cluster}\u0000${warehouse}`)
    else onlyClusters.add(cluster)
  }
  const pairs = [...pairKeys].map((k) => k.split('\u0000') as [string, string]).sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]))
  const clusterToWarehouses = new Map<string, string[]>()
  for (const cluster of [...new Set([...pairs.map(([c]) => c), ...onlyClusters])].sort(cmp)) clusterToWarehouses.set(cluster, [])
  for (const [cluster, warehouse] of pairs) clusterToWarehouses.get(cluster)!.push(warehouse)
  const ordered: string[] = []
  const seen = new Set<string>()
  for (const cluster of clustersOrder) {
    if (clusterToWarehouses.has(cluster) && !seen.has(cluster)) {
      ordered.push(cluster)
      seen.add(cluster)
    }
  }
  for (const cluster of clusterToWarehouses.keys()) if (!seen.has(cluster)) ordered.push(cluster)
  const meta: ColumnMeta[] = []
  for (const cluster of ordered) {
    meta.push({ cluster, warehouse: null, is_total: true })
    for (const warehouse of [...clusterToWarehouses.get(cluster)!].sort(cmp)) meta.push({ cluster, warehouse, is_total: false })
  }
  const detail = new Map<string, number>()
  const total = new Map<string, number>()
  for (const [article, cluster, warehouse, value] of source) {
    total.set(`${article}\u0000${cluster}`, (total.get(`${article}\u0000${cluster}`) ?? 0) + value)
    if (warehouse !== null) detail.set(`${article}\u0000${cluster}\u0000${warehouse}`, (detail.get(`${article}\u0000${cluster}\u0000${warehouse}`) ?? 0) + value)
  }
  const matrix = articles.map((article) => meta.map((c) => Math.trunc(c.is_total ? (total.get(`${article}\u0000${c.cluster}`) ?? 0) : (detail.get(`${article}\u0000${c.cluster}\u0000${c.warehouse ?? ''}`) ?? 0))))
  return [meta, matrix]
}

export function buildClusterMatrix(distributions: Distribution[]): [string[], [string, Map<string, number>][]] {
  const firstSeen: string[] = []
  const seen = new Set<string>()
  const totals = new Map<string, number>()
  const rows: [string, Map<string, number>, number][] = []
  distributions.forEach((d, index) => {
    for (const [cluster, qty] of d.alloc) {
      if (!seen.has(cluster)) {
        seen.add(cluster)
        firstSeen.push(cluster)
      }
      totals.set(cluster, (totals.get(cluster) ?? 0) + Math.trunc(qty))
    }
    rows.push([d.article, d.alloc, index])
  })
  const position = new Map(firstSeen.map((c, i) => [c, i]))
  const clustersOrder = [...firstSeen].sort((a, b) => totals.get(b)! - totals.get(a)! || position.get(a)! - position.get(b)!)
  const sum = (m: Map<string, number>): number => {
    let s = 0
    for (const v of m.values()) s += Math.trunc(v)
    return s
  }
  rows.sort((a, b) => sum(b[1]) - sum(a[1]) || a[2] - b[2])
  return [clustersOrder, rows.map(([article, alloc]) => [article, alloc])]
}

export function niceCeil(value: number): number {
  if (value <= 0) return 0
  for (const step of NICE_STEPS) if (value <= step) return step
  return Math.ceil(value / 1000) * 1000
}

export function clusterCoverage(stockWh: WarehouseRow[] | null, includeRequestsMode: RequestsMode = 'no'): Map<string, number> {
  const result = new Map<string, number>()
  if (!stockWh?.length) return result
  for (const row of stockWh) {
    let value = row.available + row.preparing + row.in_transit + row.returning
    if (includeRequestsMode === 'yes') value += row.in_requests
    const k = `${row.article}\u0000${row.cluster}`
    result.set(k, (result.get(k) ?? 0) + value)
  }
  return result
}

export function buildCoverageBands(values: number[]): Band[] {
  const vals = values.map((v) => Math.trunc(v))
  if (!vals.length) return []
  const nonZero = vals.filter((v) => v > 0).sort((a, b) => a - b)
  if (!nonZero.length) return [{ upper: 0, color: COVERAGE_ZERO_COLOR, label: '0' }]
  let cuts: number[] = []
  for (const q of [0.33, 0.66, 0.9]) {
    const edge = niceCeil(quantileLinear(nonZero, q))
    if (edge > 0 && !cuts.includes(edge)) cuts.push(edge)
  }
  const top = nonZero[nonZero.length - 1]
  cuts = cuts.filter((c) => c < top)
  const nBands = cuts.length + 1
  let colors: string[]
  if (nBands === 1) colors = [COVERAGE_RAMP[COVERAGE_RAMP.length - 1]]
  else {
    const step = (COVERAGE_RAMP.length - 1) / (nBands - 1)
    colors = Array.from({ length: nBands }, (_, i) => COVERAGE_RAMP[pyRound(i * step)])
  }
  const bands: Band[] = [{ upper: 0, color: COVERAGE_ZERO_COLOR, label: '0' }]
  let prev = 0
  cuts.forEach((edge, i) => {
    bands.push({ upper: edge, color: colors[i], label: `${prev + 1}—${edge}` })
    prev = edge
  })
  bands.push({ upper: null, color: colors[colors.length - 1], label: `> ${prev}` })
  return bands
}

// ---------- справочник кластеров (assets/default_clusters.json + clusters.py) ----------

/** Кластеры Ozon и возим ли туда по умолчанию (как в MP Hub): зарубеж, Дальний Восток и Ярославль — нет. */
export const DEFAULT_CLUSTERS: ClusterRef[] = (
  [
    ['Москва, МО и Дальние регионы', true],
    ['Санкт-Петербург и СЗО', true],
    ['Краснодар', true],
    ['Ростов', true],
    ['Невинномысск', true],
    ['Махачкала', true],
    ['Казань', true],
    ['Екатеринбург', true],
    ['Уфа', true],
    ['Пермь', true],
    ['Оренбург', true],
    ['Новосибирск', true],
    ['Омск', true],
    ['Красноярск', true],
    ['Тюмень', true],
    ['Самара', true],
    ['Саратов', true],
    ['Воронеж', true],
    ['Тверь', true],
    ['Ярославль', false],
    ['Калининград', true],
    ['Дальний Восток', false],
    ['Алматы', false],
    ['Астана', false],
    ['Беларусь', false],
    ['Армения', false],
    ['Азербайджан', false],
    ['Грузия', false],
    ['Кыргызстан', false],
    ['Узбекистан', false],
    ['Туркменистан', false],
  ] as const
).map(([name, include]) => ({ name, include }))

/** Настройка кластера, которую продавец поменял сам (остальное — как в справочнике по умолчанию). */
export interface ClusterEdit {
  include?: boolean
}

/** Справочник кластеров с правками продавца, в порядке справочника. */
export function clusterRefs(edits: Record<string, ClusterEdit>): ClusterRef[] {
  return DEFAULT_CLUSTERS.map((ref) => ({ ...ref, ...(edits[ref.name] ?? {}) }))
}
