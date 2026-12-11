// Ответы для «Финотчёта» (с окном себестоимости) и «Расчёта поставки»: чтение базы расширения и расчёт. Кабинет не трогается.
import { mskToday, shiftDay } from './dates'
import * as store from './db'
import type { FinMonthRecord, PlanRecord } from './db'
import type { OrdersCoverage } from './sync'
import { DEFAULT_TAX, FIN_PARSER, financeView, monthBounds, monthsOf, normalizeTax, pnlTax, type Pnl, type TaxProfile } from './finance'
import { calculatePnl, engineRows, type ChargeRow, type PnlReport } from './pnl'
import { getDictionary } from './pnlDict'
import { DEFAULT_SUPPLY, normalizeSupply, type OrderLine, type SupplySettings } from './supply'

const HOUR = 3_600_000
/** Сколько живут загруженные списки, прежде чем раздел сам попросит обновить их. */
export const GOODS_FRESH_MS = 12 * HOUR
export const FIN_FRESH_MS = 3 * HOUR
/** Самый длинный период раздела «Финансы», месяцев. */
export const FIN_MAX_MONTHS = 12

// ---------- товары ----------

export interface GoodsRow {
  offer_id: string
  skus: string[]
  name: string
  price_kop: number
  state: string
  archived: boolean
  /** Себестоимость единицы, копейки; null — не задана. */
  cost_kop: number | null
  /** Товара нет в списке кабинета: он встретился только в начислениях (удалён или переименован). */
  gone: boolean
}

export interface GoodsData {
  rows: GoodsRow[]
  /** Когда список товаров читался из кабинета. */
  loadedAt: string | null
  /** Товаров в продаже и сколько из них без себестоимости. */
  active: number
  missing: number
}

export async function getGoods(companyId: string): Promise<GoodsData> {
  const [products, costs, fin] = await Promise.all([store.listProducts(companyId), store.costMap(companyId), store.finItems(companyId)])
  const rows: GoodsRow[] = products.map((p) => ({ offer_id: p.offer_id, skus: p.skus, name: p.name, price_kop: p.price_kop, state: p.state, archived: p.archived, cost_kop: costs.get(p.offer_id) ?? null, gone: false }))
  const known = new Set(products.map((p) => p.offer_id))
  const knownSku = new Set(products.flatMap((p) => p.skus))
  const extra = new Map<string, GoodsRow>()
  for (const [sku, [offer, name]] of Object.entries(fin)) {
    if (!offer || known.has(offer) || knownSku.has(sku)) continue
    const row = extra.get(offer)
    if (row) row.skus.push(sku)
    else extra.set(offer, { offer_id: offer, skus: [sku], name, price_kop: 0, state: 'нет в списке товаров', archived: true, cost_kop: costs.get(offer) ?? null, gone: true })
  }
  rows.push(...extra.values())
  const active = rows.filter((r) => !r.archived)
  return {
    rows,
    loadedAt: products.reduce<string | null>((latest, p) => (latest === null || p.updated_at > latest ? p.updated_at : latest), null),
    active: active.length,
    missing: active.filter((r) => r.cost_kop === null).length,
  }
}

// ---------- финансы ----------

/** Нужно ли перечитать месяц начислений: его нет; месяц ещё шёл, когда его читали; закрытый месяц читали в первые дни
 * после конца (Ozon доначисляет задним числом) и с тех пор прошли сутки. */
export function monthNeedsSync(record: Pick<FinMonthRecord, 'through' | 'loaded_at' | 'v'> | undefined, month: string, now: number = Date.now()): boolean {
  if (!record) return true
  if ((record.v ?? 1) < FIN_PARSER) return true // записан до перехода на «Отчёт по начислениям» (без предельной цены)
  const today = mskToday(now)
  const { last } = monthBounds(month)
  const age = now - Date.parse(record.loaded_at)
  if (record.through < last) return record.through < today || age > FIN_FRESH_MS
  if (mskToday(Date.parse(record.loaded_at)) > shiftDay(last, 10)) return false
  return age > 24 * HOUR
}

export interface FinanceData {
  /** Что показывает экран (копейки). */
  pnl: Pnl
  /** Сам расчёт (рубли, как в MP Hub): из него строится Excel. */
  report: PnlReport
  tax: TaxProfile
  /** Месяцы периода: загружен ли и когда. */
  months: { month: string; loaded_at: string | null; through: string | null }[]
  /** Какие месяцы пора (пере)читать из кабинета. */
  stale: string[]
  /** Месяцы, которых нет совсем: по ним цифр на экране нет. */
  absent: string[]
  /** Когда читалось самое старое из показанного. */
  loadedAt: string | null
  /** Продажи (строки «Продажи → Сумма реализации», «Выручка»), копейки: по цене реализации и по предельной цене. */
  sales: { realization: number; limit: number }
}

export async function getTax(companyId: string): Promise<TaxProfile> {
  return normalizeTax(await store.getPref<Partial<TaxProfile>>(companyId, 'tax', DEFAULT_TAX))
}

export async function getFinance(companyId: string, from: string, to: string, now: number = Date.now()): Promise<FinanceData> {
  const today = mskToday(now)
  const months = monthsOf(from, to).filter((m) => `${m}-01` <= today)
  if (months.length > FIN_MAX_MONTHS) throw new Error(`Период длиннее ${FIN_MAX_MONTHS} месяцев: выберите короче.`)
  const [records, costs, products, tax, dictionary] = await Promise.all([store.finMonths(companyId, months), store.costMap(companyId), store.listProducts(companyId), getTax(companyId), getDictionary(companyId)])
  const byMonth = new Map(records.map((r) => [r.month, r]))
  const skuToOffer = new Map(products.flatMap((p) => p.skus.map((sku) => [sku, p.offer_id] as const)))
  const costKop = (offer: string, sku: string): number | null => costs.get(offer) ?? costs.get(skuToOffer.get(sku) ?? '') ?? null
  // строки месяцев за дни периода, в порядке файла; строки без даты — только если месяц взят целиком (как в MP Hub)
  const rows: ChargeRow[] = []
  const items: Record<string, [string, string]> = {}
  // месяцы, записанные старым разбором (до «Отчёта по начислениям»), в расчёт не идут: они перечитываются
  const fresh = records.filter((r) => (r.v ?? 1) >= FIN_PARSER)
  for (const record of fresh) {
    Object.assign(items, record.items)
    const whole = from <= monthBounds(record.month).first && to >= record.through
    for (const row of record.rows) if (row[0] ? row[0] >= from && row[0] <= to : whole) rows.push(row)
  }
  // у начисления может не быть артикула — берём его из списка товаров
  for (const [sku, pair] of Object.entries(items)) if (!pair[0] && skuToOffer.has(sku)) items[sku] = [skuToOffer.get(sku)!, pair[1]]
  const report = calculatePnl(engineRows(rows, items), {
    sections: dictionary.sections,
    cost: (sku, article) => (costKop(article, sku) ?? 0) / 100,
    tax: pnlTax(tax),
  })
  const loaded = fresh.map((r) => r.loaded_at).sort()
  // СПП: насколько цена реализации ниже предельной — по тем же строкам продаж, по которым MP Hub считает предельную выручку
  const sales = { realization: 0, limit: 0 }
  for (const r of rows) {
    if (r[1] !== 'Продажи' || (r[2] !== 'Сумма реализации' && r[2] !== 'Выручка')) continue
    sales.realization += r[5]
    if (r[6]) sales.limit += r[6] * r[4]
  }
  return {
    pnl: financeView(report, costKop),
    report,
    tax,
    months: months.map((month) => ({ month, loaded_at: byMonth.get(month)?.loaded_at ?? null, through: byMonth.get(month)?.through ?? null })),
    stale: months.filter((month) => monthNeedsSync(byMonth.get(month), month, now)),
    absent: months.filter((month) => !byMonth.has(month) || (byMonth.get(month)!.v ?? 1) < FIN_PARSER),
    loadedAt: loaded[0] ?? null,
    sales,
  }
}

export function taxLabel(tax: TaxProfile): string {
  const rate = `${String(tax.rate).replace('.', ',')} %`
  const main = tax.system === 'osno' ? `ОСНО, налог на прибыль ${rate}` : tax.base === 'income' ? `УСН «доходы» ${rate}` : `УСН «доходы минус расходы» ${rate}`
  return tax.vat > 0 ? `${main}, НДС ${String(tax.vat).replace('.', ',')} % ${tax.vatDeduction ? 'с вычетом' : 'без вычета'}` : main
}

// ---------- расчёт поставки ----------

/** С чем посчитан расчёт на экране: настройки на момент нажатия «Рассчитать» и дни заказов. */
export interface SupplyApplied {
  settings: SupplySettings
  from: string
  to: string
  /** Когда нажали «Рассчитать». */
  at: string
}

export interface SupplyData {
  /** Настройки формы (могут быть ещё не посчитаны). */
  settings: SupplySettings
  applied: SupplyApplied | null
  /** Отчёт «Управление остатками» (листы «Товары» и «Товар-склад»); null — ещё не читался. */
  stock: PlanRecord | null
  /** Заказы из отчёта «Заказы» за дни посчитанного периода (все схемы и статусы — отбор делает расчёт).
   *  Это своя копия: хранилище раздела «Заказы» здесь не используется. */
  orders: OrderLine[]
  /** За какие дни и когда заказы читались для расчёта поставки. */
  coverage: OrdersCoverage | null
}

export async function getSupplySettings(companyId: string): Promise<SupplySettings> {
  return normalizeSupply(await store.getPref<Partial<SupplySettings>>(companyId, 'supply', DEFAULT_SUPPLY))
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

export async function getSupply(companyId: string): Promise<SupplyData> {
  const [plan, settings, rawApplied] = await Promise.all([store.getPlan(companyId), getSupplySettings(companyId), store.getPref<Partial<SupplyApplied> | null>(companyId, 'supply_applied', null)])
  const ok = rawApplied && typeof rawApplied.from === 'string' && typeof rawApplied.to === 'string' && DAY.test(rawApplied.from) && DAY.test(rawApplied.to) && rawApplied.from <= rawApplied.to
  const applied: SupplyApplied | null = ok ? { settings: normalizeSupply(rawApplied.settings), from: rawApplied.from!, to: rawApplied.to!, at: String(rawApplied.at ?? '') } : null
  const record = plan?.v === 4 ? plan : null
  const orders = record?.orders
  return {
    settings,
    applied,
    stock: record && record.loaded_at ? record : null,
    orders: applied && orders ? orders.lines.filter((r) => r.day >= applied.from && r.day <= applied.to) : [],
    coverage: orders ? { from: orders.from, to: orders.to, fbs: orders.fbs, loaded_at: orders.loaded_at, ...(orders.note ? { note: orders.note } : {}) } : null,
  }
}
