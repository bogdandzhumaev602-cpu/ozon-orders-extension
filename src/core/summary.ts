// Сводки для экрана (перенос backend/summary.py из MP Hub): по дням, по артикулам, страница отправлений.
// В MP Hub это SQL GROUP BY; здесь те же суммы считаются по строкам из IndexedDB, выбранным по индексу «магазин + день».
//
// Деньги — копейки. Суммы строки (amount_*) посчитаны при записи из точных цен, поэтому сумма не копит ошибку округления
// цены за штуку. Каждая сумма отдаётся в двух видах: «всего» (с отменами) и «из них отменённые»; экран считает
// «без отмен» вычитанием, поэтому переключатель «с отменами / без» не требует нового расчёта.
import { CANCELLED, isCancelled, type PostingRow } from './parse'

export const METRICS = ['qty', 'qty_c', 'limit', 'limit_c', 'sold', 'sold_c'] as const
export type MetricKey = (typeof METRICS)[number]
export type Totals = Record<MetricKey, number>

/** Строка отправления в базе: строка разбора + магазин (id компании Ozon) и время записи. */
export interface StoredPosting extends PostingRow {
  company_id: string
  updated_at: string
}

export const STATUS_LABELS: Record<string, string> = {
  awaiting_registration: 'Ждёт регистрации',
  awaiting_approve: 'Ждёт подтверждения',
  awaiting_verification: 'Ждёт проверки',
  awaiting_packaging: 'Ждёт сборки',
  awaiting_deliver: 'Ждёт отгрузки',
  acceptance_in_progress: 'Идёт приёмка',
  sent_by_seller: 'Отправлено продавцом',
  driver_pickup: 'Забирает курьер',
  delivering: 'В пути',
  delivered: 'Доставлено',
  not_accepted: 'Не принято',
  arbitration: 'Арбитраж',
  client_arbitration: 'Спор с покупателем',
  [CANCELLED]: 'Отменено',
  cancelled_from_split_pending: 'Отменено при разделении',
}

/** Русская подпись статуса; неизвестный статус показывается как есть. */
export const statusLabel = (status: string): string => STATUS_LABELS[status] || status || '—'

export const zero = (): Totals => ({ qty: 0, qty_c: 0, limit: 0, limit_c: 0, sold: 0, sold_c: 0 })

export function addRow(into: Totals, row: Pick<PostingRow, 'qty' | 'amount_limit_kop' | 'amount_sold_kop' | 'status'>): void {
  const cancelled = isCancelled(row.status)
  into.qty += row.qty
  into.limit += row.amount_limit_kop
  into.sold += row.amount_sold_kop
  if (cancelled) {
    into.qty_c += row.qty
    into.limit_c += row.amount_limit_kop
    into.sold_c += row.amount_sold_kop
  }
}

export function addTotals(into: Totals, other: Totals): void {
  for (const key of METRICS) into[key] += other[key]
}

/** Итоги по магазину: по дням (все схемы вместе) и множество схем, по которым в периоде есть заказы. */
export interface DayTotals {
  byDay: Record<string, Totals>
  schemes: Set<string>
}

export function totalsByDay(rows: Iterable<StoredPosting>): DayTotals {
  const out: DayTotals = { byDay: {}, schemes: new Set() }
  for (const row of rows) {
    out.schemes.add(row.scheme)
    addRow((out.byDay[row.order_day] ??= zero()), row)
  }
  return out
}

/** Момент, по которому отправление попало в день: переход в обработку, иначе создание. */
const momentOf = (row: StoredPosting): number => Date.parse(row.in_process_at ?? row.order_created_at)

/** Итоги одного дня только по отправлениям, перешедшим в обработку раньше момента before (мс UTC): для сравнения
 * «до того же времени суток», когда выбранный период кончается сегодня. */
export function totalsOfDayBefore(rows: Iterable<StoredPosting>, day: string, before: number): Totals {
  const out = zero()
  for (const row of rows) if (row.order_day === day && momentOf(row) < before) addRow(out, row)
  return out
}

// ---------- поиск ----------

/** Подстрока в номерах и SKU (как есть) и в артикуле (без учёта регистра: там бывает кириллица). */
function matches(row: StoredPosting, needle: string, numbers: boolean): boolean {
  const text = needle.trim()
  if (!text) return true
  const lower = text.toLocaleLowerCase('ru')
  if (row.sku.includes(text) || row.offer_id.toLocaleLowerCase('ru').includes(lower)) return true
  return numbers && (row.posting_number.includes(text) || row.order_number.includes(text))
}

function compare(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
}

// ---------- по артикулам ----------

export interface SkuRow extends Totals {
  offer_id: string
  sku: string
}

export interface PageQuery {
  q?: string
  sort?: string
  descending?: boolean
  offset?: number
  limit?: number
}

/** Артикулы магазина за период: группировка по артикулу продавца (у FBS нет SKU, а артикул есть всегда).
 * net — сортировка по сумме без отмен (так же, как показывает экран при «Без отмен»). */
export function skusPage(rows: Iterable<StoredPosting>, query: PageQuery & { net?: boolean } = {}): { items: SkuRow[]; total: number } {
  const { q = '', net = false, descending = true, offset = 0, limit = 50 } = query
  const sort = ['qty', 'limit', 'sold', 'offer_id', 'sku'].includes(query.sort ?? '') ? (query.sort as string) : 'limit'
  const groups = new Map<string, SkuRow>()
  for (const row of rows) {
    if (!matches(row, q, false)) continue
    let group = groups.get(row.offer_id)
    if (!group) {
      group = { offer_id: row.offer_id, sku: '', ...zero() }
      groups.set(row.offer_id, group)
    }
    if (row.sku > group.sku) group.sku = row.sku // как max(sku) в MP Hub
    addRow(group, row)
  }
  const value = (r: SkuRow): string | number => {
    if (sort === 'offer_id') return r.offer_id
    if (sort === 'sku') return r.sku
    const key = sort as 'qty' | 'limit' | 'sold'
    return net ? r[key] - r[`${key}_c`] : r[key]
  }
  const items = [...groups.values()].sort((a, b) => compare(value(a), value(b)) * (descending ? -1 : 1) || compare(a.offer_id, b.offer_id))
  return { items: items.slice(offset, offset + limit), total: items.length }
}

// ---------- отправления ----------

export interface PostingView {
  posting_number: string
  order_number: string
  scheme: string
  sku: string
  offer_id: string
  qty: number
  price_limit_kop: number
  price_sold_kop: number
  status: string
  order_day: string
  order_created_at: string | null
  cluster_from: string
  cluster_to: string
}

const POSTING_SORTS: Record<string, (r: StoredPosting) => string | number> = {
  order_day: (r) => r.order_day,
  posting_number: (r) => r.posting_number,
  qty: (r) => r.qty,
  status: (r) => r.status,
  price_limit: (r) => r.price_limit_kop,
  price_sold: (r) => r.price_sold_kop,
  offer_id: (r) => r.offer_id,
}

export function filterPostings(rows: Iterable<StoredPosting>, q = '', status = '', scheme = ''): StoredPosting[] {
  const out: StoredPosting[] = []
  for (const row of rows) {
    if (status && row.status !== status) continue
    if (scheme && row.scheme !== scheme) continue
    if (!matches(row, q, true)) continue
    out.push(row)
  }
  return out
}

export function postingsPage(rows: Iterable<StoredPosting>, query: PageQuery & { status?: string; scheme?: string } = {}): { items: PostingView[]; total: number } {
  const { q = '', status = '', scheme = '', descending = true, offset = 0, limit = 50 } = query
  const key = POSTING_SORTS[query.sort ?? ''] ?? POSTING_SORTS.order_day
  const found = filterPostings(rows, q, status, scheme)
  // второй ключ — время перехода в обработку и номер: порядок устойчив между страницами
  found.sort((a, b) => (compare(key(a), key(b)) || compare(momentOf(a), momentOf(b)) || compare(a.posting_number, b.posting_number)) * (descending ? -1 : 1))
  return { items: found.slice(offset, offset + limit).map(toView), total: found.length }
}

export function toView(r: StoredPosting): PostingView {
  return {
    posting_number: r.posting_number,
    order_number: r.order_number,
    scheme: r.scheme,
    sku: r.sku,
    offer_id: r.offer_id,
    qty: r.qty,
    price_limit_kop: r.price_limit_kop,
    price_sold_kop: r.price_sold_kop,
    status: r.status,
    order_day: r.order_day,
    order_created_at: r.order_created_at,
    cluster_from: r.cluster_from,
    cluster_to: r.cluster_to,
  }
}

/** Фильтр статусов: известные русские подписи плюс статусы, встретившиеся у магазина за период. */
export function statusOptions(rows: Iterable<StoredPosting>): { value: string; label: string }[] {
  const present = new Set<string>()
  for (const row of rows) if (row.status && !(row.status in STATUS_LABELS)) present.add(row.status)
  return [...Object.keys(STATUS_LABELS), ...[...present].sort()].map((value) => ({ value, label: statusLabel(value) }))
}
