// Готовые ответы для экрана (перенос backend/views.py из MP Hub): «Все магазины» и «По дням» одного магазина.
//
// Изменение к прошлому периоду: прошлый период — той же длины сразу перед выбранным. Если выбранный период кончается
// сегодня (по Москве), последний день прошлого периода берётся только до того же времени суток (иначе сегодняшний
// неполный день сравнивался бы с целым вчерашним). Изменение не показывается, когда данных за прошлый период нет
// (data_since магазина позже его начала).
import { dayList, mskHourMinute, mskMoment, dayIn, MSK, shiftDay } from './dates'
import { applyDenied, previousPeriod, spendFor, spendJson, type Spend } from './spend'
import { METRICS, addTotals, totalsByDay, totalsOfDayBefore, zero, type DayTotals, type MetricKey, type StoredPosting, type Totals } from './summary'

export const MAX_DAYS = 400
/** Мини-график карточки: последние 7 дней, какой бы период ни показывался. */
export const TREND_DAYS = 7

/** Магазин = компания Ozon из кабинета пользователя. */
export interface ShopRecord {
  company_id: string
  name: string
  /** Обновлять и показывать (кнопка «Убрать» выключает). */
  enabled: boolean
  /** Компания есть в списке кабинета при последнем обновлении (вход мог смениться). */
  reachable: boolean
  /** С какого дня в базе есть данные магазина. */
  data_since: string | null
  position: number
  created_at: string
}

/** Итог одного обновления магазина. */
export interface RunRecord {
  id?: number
  company_id: string
  started_at: string
  finished_at: string | null
  ok: boolean
  rows: number
  pages: number
  period_from: string
  period_to: string
  /** У успешного обновления — предупреждение (схема или реклама недоступна). */
  error: string
  schemes: string[]
  ads_denied: boolean
}

export interface Runs {
  ok: RunRecord | null
  any: RunRecord | null
}

export interface Snapshot {
  day: string
  at: string
  first: string | null
}

/** Снимок экрана: день (по Москве) и момент последнего успешного обновления; обновлений не было — сейчас. */
export function snapshot(moment: number | null, first: string | null, now: number = Date.now()): Snapshot {
  const at = moment ?? now
  return { day: dayIn(at, MSK), at: new Date(at).toISOString(), first }
}

export function checkPeriod(first: string, last: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first) || !/^\d{4}-\d{2}-\d{2}$/.test(last)) throw new Error('Период указан неверно: даты нужны в виде ГГГГ-ММ-ДД.')
  if (last < first) throw new Error('Конец периода раньше начала.')
  if (dayList(first, last).length > MAX_DAYS) throw new Error(`Период длиннее ${MAX_DAYS} дней: выберите короче.`)
}

/** Прошлый период для сравнения: даты и граница времени суток у последнего дня, если период кончается сегодня. */
export class Previous {
  first: string
  last: string
  partial: boolean
  until: string | null
  cutoff: number | null

  constructor(first: string, last: string, now: number) {
    ;[this.first, this.last] = previousPeriod(first, last)
    const { hour, minute } = mskHourMinute(now)
    this.partial = last === dayIn(now, MSK)
    this.until = this.partial ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` : null
    this.cutoff = this.partial ? mskMoment(this.last, hour, minute) : null
  }

  json() {
    return { from: this.first, to: this.last, until: this.until }
  }

  /** Итоги прошлого периода: целые дни и (если период кончается сегодня) неполный последний день. */
  totals(item: DayTotals, partialDay: Totals | null): Totals {
    const out = zero()
    for (const [day, row] of Object.entries(item.byDay)) {
      if (this.first <= day && day <= this.last && !(this.partial && day === this.last)) addTotals(out, row)
    }
    if (partialDay) addTotals(out, partialDay)
    return out
  }
}

export interface Compare {
  state: 'ok' | 'no_prev' | 'since' | 'partial'
  since: string | null
}

/** Есть ли непрочитанные дни в самом периоде и в прошлом таком же (выбранные дни дочитываются не подряд). */
export interface Gaps {
  period: boolean
  prev: boolean
}

/** Можно ли сравнивать с прошлым периодом: ok; no_prev — прошлого периода в данных нет (или он не весь); since — сам период
 * раньше данных; partial — в самом периоде прочитаны не все дни. */
export function compareState(dataSince: string | null, first: string, prevFirst: string, gaps?: Gaps): Compare {
  if (dataSince === null) return { state: 'ok', since: null }
  if (first < dataSince) return { state: 'since', since: dataSince }
  if (gaps?.period) return { state: 'partial', since: dataSince }
  if (prevFirst < dataSince || gaps?.prev) return { state: 'no_prev', since: dataSince }
  return { state: 'ok', since: dataSince }
}

/** Входные данные одного магазина: строки за период «прошлый + выбранный» (и 7 дней мини-графика), расход по дням, итоги. */
export interface ShopData {
  shop: ShopRecord
  rows: StoredPosting[]
  spendDays: Record<string, number>
  runs: Runs
  gaps?: Gaps
}

type Daily = Record<MetricKey, number[]>
type SpendOut = ReturnType<typeof spendJson> & { drr?: { spend_kop: number | null; totals: Totals; excluded: string[] } }

export interface ShopCard {
  id: string
  name: string
  schemes: string[]
  updated_at: string | null
  last_error: string
  refreshed: boolean
  data_since: string | null
  compare: Compare
  daily: Daily
  totals: Totals
  prev: Totals
  spend: SpendOut
  trend: { limit: number[]; limit_c: number[] }
}

export interface Overview {
  period: { from: string; to: string; days: string[] }
  previous: { from: string; to: string; until: string | null }
  trend_days: string[]
  snapshot: Snapshot
  shops: ShopCard[]
  total: { daily: Daily; totals: Totals; prev: Totals; spend: SpendOut; compare: Compare }
}

const schemeOrder = (schemes: Iterable<string>) => [...new Set(schemes)].sort((a, b) => (a === 'fbo' ? -1 : b === 'fbo' ? 1 : a < b ? -1 : 1))

/** Нужный диапазон строк для сводки: от начала прошлого периода (или 7 дней графика) до конца выбранного. */
export function overviewRange(first: string, last: string): [string, string] {
  const [prevFirst] = previousPeriod(first, last)
  const trendFirst = shiftDay(last, -(TREND_DAYS - 1))
  return [prevFirst < trendFirst ? prevFirst : trendFirst, last]
}

function totalSpend(items: [string, Spend, Totals][]): SpendOut {
  const known = items.filter(([, sp]) => sp.kop !== null).map(([, sp]) => sp.kop as number)
  const full = items.filter(([, sp]) => sp.kop !== null && sp.exact)
  const excluded = items.filter(([, sp]) => sp.kop === null || !sp.exact).map(([name]) => name)
  const drrTotals = zero()
  for (const [, , totals] of full) addTotals(drrTotals, totals)
  return {
    kop: known.length ? known.reduce((a, b) => a + b, 0) : null,
    exact: items.length > 0 && excluded.length === 0,
    source: [...new Set(items.map(([, sp]) => sp.source).filter(Boolean))].sort().join('+'),
    note: items.filter(([, sp]) => sp.note).map(([name, sp]) => `${name}: ${sp.note}`).join('; '),
    drr: { spend_kop: full.length ? full.reduce((a, [, sp]) => a + (sp.kop ?? 0), 0) : null, totals: drrTotals, excluded },
  }
}

/** «Все магазины»: карточки, итог и ряды мини-графиков. */
export function buildOverview(shops: ShopData[], first: string, last: string, snap: Snapshot, now: number): Overview {
  const prev = new Previous(first, last, now)
  const days = dayList(first, last)
  const trendDays = dayList(shiftDay(last, -(TREND_DAYS - 1)), last)
  const total = { daily: Object.fromEntries(METRICS.map((k) => [k, days.map(() => 0)])) as Daily, totals: zero(), prev: zero() }
  const cards: ShopCard[] = []
  const spendItems: [string, Spend, Totals][] = []
  const since: string[] = []
  for (const { shop, rows, spendDays, runs, gaps } of shops) {
    const item = totalsByDay(rows)
    const partial = prev.cutoff !== null ? totalsOfDayBefore(rows, prev.last, prev.cutoff) : null
    const before = prev.totals(item, partial)
    const daily = Object.fromEntries(METRICS.map((k) => [k, days.map((d) => item.byDay[d]?.[k] ?? 0)])) as Daily
    const own = zero()
    for (const key of METRICS) own[key] = daily[key].reduce((a, b) => a + b, 0)
    const spend = applyDenied(spendFor(spendDays, first, last), Boolean(runs.ok?.ads_denied))
    const schemes = new Set<string>([...item.schemes, ...(runs.ok?.schemes ?? [])])
    const lastAny = runs.any
    const card: ShopCard = {
      id: shop.company_id,
      name: shop.name,
      schemes: schemeOrder(schemes),
      updated_at: runs.ok?.finished_at ?? null,
      last_error: lastAny && (!lastAny.ok || lastAny.error) ? lastAny.error : '',
      refreshed: runs.ok !== null,
      data_since: shop.data_since,
      compare: compareState(shop.data_since, first, prev.first, gaps),
      daily,
      totals: own,
      prev: before,
      spend: spendJson(spend),
      trend: {
        limit: trendDays.map((d) => item.byDay[d]?.limit ?? 0),
        limit_c: trendDays.map((d) => item.byDay[d]?.limit_c ?? 0),
      },
    }
    cards.push(card)
    if (shop.data_since) since.push(shop.data_since)
    addTotals(total.totals, own)
    addTotals(total.prev, before)
    for (const key of METRICS) daily[key].forEach((v, i) => (total.daily[key][i] += v))
    spendItems.push([shop.name, spend, own])
  }
  return {
    period: { from: first, to: last, days },
    previous: prev.json(),
    trend_days: trendDays,
    snapshot: snap,
    shops: cards,
    // у итога данные есть с самого позднего начала данных магазинов
    total: { ...total, spend: totalSpend(spendItems), compare: compareState(since.length ? since.sort()[since.length - 1] : null, first, prev.first, { period: shops.some((s) => s.gaps?.period), prev: shops.some((s) => s.gaps?.prev) }) },
  }
}

export interface DayRow extends Totals {
  day: string
  spend_kop: number | null
}

export interface DaysResponse {
  rows: DayRow[]
  spend: SpendOut
  has_spend_by_day: boolean
  schemes: string[]
  prev: Totals
  previous: { from: string; to: string; until: string | null }
  compare: Compare
  data_since: string | null
}

/** «По дням» одного магазина: строка на каждый день периода (и пустой), расход по дням и изменение к прошлому периоду.
 * rows — строки за [начало прошлого периода, last]. */
export function buildDays(data: ShopData, first: string, last: string, now: number): DaysResponse {
  const prev = new Previous(first, last, now)
  const item = totalsByDay(data.rows)
  const partial = prev.cutoff !== null ? totalsOfDayBefore(data.rows, prev.last, prev.cutoff) : null
  const spend = applyDenied(spendFor(data.spendDays, first, last), Boolean(data.runs.ok?.ads_denied))
  const rows = dayList(first, last).map((day) => ({ ...(item.byDay[day] ?? zero()), day, spend_kop: spend.byDay === null ? null : spend.byDay[day] ?? null }))
  return {
    rows,
    spend: spendJson(spend),
    has_spend_by_day: spend.byDay !== null,
    schemes: [...item.schemes].sort(),
    prev: prev.totals(item, partial),
    previous: prev.json(),
    compare: compareState(data.shop.data_since, first, prev.first, data.gaps),
    data_since: data.shop.data_since,
  }
}
