// Загрузка разделов из кабинета в базу расширения: магазины, товары, начисления по месяцам, планирование поставок.
// Только чтение кабинета. Магазин выбирается по его id — в кабинете при этом ничего не переключается.
import { CabinetError, LoginRequired, type CabinetClient } from './cabinet'
import { mskToday, shiftDay } from './dates'
import * as store from './db'
import { FIN_PARSER, monthBounds } from './finance'
import { parseChargesReport } from './pnl'
import { parseProducts } from './goods'
import { packOrders, parseOrdersReport, parseStockReport, type OrderLine } from './supplyHub'

/** Магазины этого входа -> список магазинов расширения. Возвращает id магазина, открытого в кабинете. */
export async function syncShops(client: CabinetClient): Promise<{ current: string | null; count: number }> {
  const found = await client.companies()
  for (const company of found.companies) await store.ensureShop(company)
  return { current: found.current, count: found.companies.length }
}

export async function syncGoods(client: CabinetClient, companyId: string): Promise<number> {
  const products = parseProducts(await client.products(companyId))
  await store.putProducts(companyId, products)
  return products.length
}

/** Начисления по месяцам: за каждый месяц из кабинета берётся «Отчёт по начислениям» (до сегодняшнего дня, если месяц ещё
 *  идёт) — тот же файл, что загружается в MP Hub, — и заменяет прежнюю запись месяца. */
export async function syncFinance(client: CabinetClient, companyId: string, months: string[], progress: (text: string, fraction: number) => void, now: number = Date.now()): Promise<number> {
  const today = mskToday(now)
  let total = 0
  for (const [index, month] of months.entries()) {
    const { first, last } = monthBounds(month)
    if (first > today) continue
    const through = last < today ? last : today
    progress(`начисления за ${month}`, index / months.length)
    const parsed = await parseChargesReport(await client.accrualsReport(companyId, first, through))
    await store.putFinMonth({ company_id: companyId, month, loaded_at: new Date(now).toISOString(), through, rows: parsed.rows, items: parsed.items, v: FIN_PARSER })
    total += parsed.rows.length
  }
  return total
}

/** Сколько живут прочитанные для расчёта поставки заказы и остатки: свежее — «Рассчитать» кабинет не трогает. */
export const SUPPLY_FRESH_MS = 60 * 60_000

/** За какие дни и когда заказы читались для расчёта поставки. */
export interface OrdersCoverage {
  from: string
  to: string
  fbs: boolean
  loaded_at: string
  /** Что не удалось прочитать (нет доступа к FBS, у части заказов FBS нет кластера доставки). */
  note?: string
}

/** Отрезок дней кусками не длиннее size дней. */
export function dayChunks(from: string, to: string, size: number): [string, string][] {
  const out: [string, string][] = []
  for (let first = from; first <= to; first = shiftDay(first, size)) {
    const last = shiftDay(first, size - 1)
    out.push([first, last < to ? last : to])
  }
  return out
}

/** Отчёт «Заказы» Ozon принимает период не длиннее трёх месяцев: длиннее читается кусками. */
const REPORT_DAYS = 89

/**
 * Данные для расчёта поставки — те же отчёты Ozon, что загружаются в MP Hub: «Заказы» (FBO и, если просили, FBS) за дни
 * [from, to] по UTC, как в MP Hub, и «Управление остатками» (листы «Товары» и «Товар-склад»). Отчёты читаются в памяти, на диск ничего
 * не скачивается. Всё пишется в отдельную запись расчёта поставки: хранилище раздела «Заказы» не читается и не меняется.
 * Свежее (моложе часа и покрывает период) не перечитывается, если не указано force.
 */
export async function syncSupply(
  client: CabinetClient,
  companyId: string,
  opts: { from: string; to: string; fbs: boolean; force?: boolean },
  progress: (text: string) => void = () => {},
  now: number = Date.now(),
): Promise<string> {
  const fresh = (at: string | undefined): boolean => !!at && now - Date.parse(at) < SUPPLY_FRESH_MS
  const saved = await store.getPlan(companyId)
  // v 4: день заказа по UTC (в v 3 был по Москве) — прежние записи перечитываются
  let record: store.PlanRecord = saved?.v === 4 ? saved : { company_id: companyId, loaded_at: '', v: 4, items: [], wh: [] }
  const have = record.orders
  const covered = have !== undefined && have.from <= opts.from && have.to >= opts.to && (have.fbs || !opts.fbs) && fresh(have.loaded_at)
  let read = 0
  if (opts.force || !covered) {
    let note = ''
    const lines: OrderLine[] = []
    for (const scheme of opts.fbs ? (['fbo', 'fbs'] as const) : (['fbo'] as const)) {
      try {
        for (const [first, last] of dayChunks(opts.from, opts.to, REPORT_DAYS)) {
          progress(`отчёт «Заказы» ${scheme.toUpperCase()} за ${first.slice(8, 10)}.${first.slice(5, 7)}–${last.slice(8, 10)}.${last.slice(5, 7)}`)
          // сутки по UTC, как в MP Hub: с 00:00:00 первого дня по 23:59:59 последнего
          const text = await client.ordersReport(companyId, scheme, `${first}T00:00:00Z`, `${last}T23:59:59Z`)
          const part = parseOrdersReport(text, scheme === 'fbo' ? 'FBO' : 'FBS', true).filter((o) => o.day >= first && o.day <= last)
          lines.push(...part)
          read += part.length
        }
      } catch (exc) {
        if (scheme === 'fbs' && exc instanceof CabinetError && exc.status === 403 && !(exc instanceof LoginRequired)) {
          note = 'У магазина нет доступа к заказам FBS (HTTP 403): посчитано без них.'
          continue
        }
        throw exc
      }
    }
    record = { ...record, orders: { from: opts.from, to: opts.to, fbs: opts.fbs, loaded_at: new Date(now).toISOString(), ...(note ? { note } : {}), lines: packOrders(lines) } }
    await store.putPlan(record)
  }
  if (opts.force || !fresh(record.loaded_at)) {
    progress('отчёт «Управление остатками»')
    const { items, wh } = await parseStockReport(await client.stockReport(companyId))
    record = { ...record, loaded_at: new Date(now).toISOString(), items, wh }
    await store.putPlan(record)
  }
  return `Строк заказов прочитано: ${read}; строк остатков: ${record.items.length}`
}
