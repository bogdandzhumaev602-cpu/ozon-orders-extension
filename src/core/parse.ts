// Разбор ответов кабинета Ozon: отправления FBO и FBS, расход на рекламу. Чистые функции без браузера и базы.
// Перенос modules/orders_drr/backend/engine/parse.py из MP Hub — те же правила и те же проверки.
//
// Адреса кабинета внутренние и недокументированные, поэтому форма ответа проверяется строго: всё неожиданное —
// ParseError с понятным текстом (обновление остановится и покажет причину), а не «ноль заказов».
// Деньги — целые копейки; сумма строки (цена × количество) считается из точных десятичных чисел до округления до копеек.
// День заказа и даты расхода — по Москве (так считает Ozon). Персональных данных покупателя (имя, адрес, телефон)
// разбор не читает: из отправления берутся только номера, статус, время, кластеры и товары.
import DecimalBase from 'decimal.js-light'
import { MSK, dayIn } from './dates'

// Точность как у Decimal в Python (28 знаков), округление «половина вверх».
const Decimal = DecimalBase.clone({ precision: 28, rounding: DecimalBase.ROUND_HALF_UP })
type Dec = InstanceType<typeof Decimal>

// С 16.11.2026 (21:00 МСК) цена реализации заказов покупателей из Беларуси в ленте включает НДС 20 %, а главная Ozon
// («Заказано», рубли) считает её без НДС: цена / 1,2. До этого момента цена в ленте уже без НДС.
// Предельная цена у заказов из Беларуси такая же, как по России, её не трогаем.
export const BELARUS_VAT_FROM = Date.UTC(2026, 10, 16, 18, 0, 0) // 21:00 МСК
const BELARUS_VAT = new Decimal('1.2')
export const BELARUS_CLUSTER = 'Беларусь'
export const BELARUS_CURRENCY = 'BYN'
export const CANCELLED = 'cancelled'
/** Отменой считается любой статус, начинающийся с «cancel» (cancelled, cancelled_from_split_pending…). */
export const CANCEL_PREFIX = 'cancel'
export const AD_TOTAL_NAME = 'Итого'
/** Сумма по дням может отличаться от «Итого» на копейки округления; больше — ответ не сходится. */
export const AD_TOLERANCE_KOP = 100

export type Scheme = 'fbo' | 'fbs'
export type SkuLookup = (offer: string) => string

/** Строка отправления: одно отправление × один товар (SKU + артикул). Время — ISO UTC, день — ГГГГ-ММ-ДД по Москве. */
export interface PostingRow {
  scheme: Scheme
  posting_number: string
  order_number: string
  status: string
  order_created_at: string
  in_process_at: string | null
  order_day: string
  cluster_from: string
  cluster_to: string
  buyer_currency: string
  sku: string
  offer_id: string
  qty: number
  price_limit_kop: number
  price_sold_kop: number
  amount_limit_kop: number
  amount_sold_kop: number
}

/** Ответ кабинета не такой, как ждали: текст объясняет, что именно не так. */
export class ParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ParseError'
  }
}

type Obj = Record<string, unknown>
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string => (value === null || value === undefined ? '' : String(value))
const short = (value: unknown, n = 40): string => JSON.stringify(str(value).slice(0, n))

/** Отменённое отправление: статус начинается с «cancel». */
export function isCancelled(status: string): boolean {
  return str(status).startsWith(CANCEL_PREFIX)
}

/** «297.00», 297, 297.5 -> рубли точным десятичным числом (без двоичных хвостов). */
export function rubFromDecimal(value: unknown, what: string): Dec {
  if (typeof value === 'boolean' || value === null || value === undefined) throw new ParseError(`Нет значения «${what}» в ответе кабинета.`)
  const text = String(value).trim().replace(',', '.')
  if (typeof value === 'number' && !Number.isFinite(value)) throw new ParseError(`Значение «${what}» в ответе кабинета не число.`)
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) throw new ParseError(`Значение «${what}» в ответе кабинета не число: ${short(value)}.`)
  return new Decimal(text)
}

/** {units, nanos, currencyCode} -> рубли: 220 ₽ = units 220, nanos 0. units: строка (FBO) или число (FBS). */
export function rubFromMoney(value: unknown, what: string): Dec {
  if (!isObj(value) || !('units' in value)) throw new ParseError(`Нет суммы «${what}» (units) в ответе кабинета.`)
  const unitsText = str(value.units).trim() || '0'
  const nanosText = str(value.nanos ?? 0).trim() || '0'
  if (!/^[+-]?\d+$/.test(unitsText) || !/^[+-]?\d+$/.test(nanosText)) throw new ParseError(`Сумма «${what}» в ответе кабинета записана непонятно.`)
  return new Decimal(unitsText).plus(new Decimal(nanosText).div(1_000_000_000))
}

/** Рубли -> целые копейки, половина вверх. */
export function toKop(rub: Dec): number {
  return rub.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
}

export const kopFromDecimal = (value: unknown, what: string): number => toKop(rubFromDecimal(value, what))
export const kopFromMoney = (value: unknown, what: string): number => toKop(rubFromMoney(value, what))

const ISO_RE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i

/** ISO-время из ответа (UTC, «…Z»), всегда с поясом; без пояса считается UTC. Возвращает миллисекунды UTC. */
export function parseMoment(value: unknown, what: string): number {
  if (typeof value !== 'string' || !value.trim()) throw new ParseError(`Нет времени «${what}» у отправления.`)
  const match = ISO_RE.exec(value.trim())
  const bad = () => new ParseError(`Время «${what}» у отправления записано непонятно: ${short(value)}.`)
  if (!match) throw bad()
  const [, day, hm = '00:00', sec = '00', frac = '', zone = 'Z'] = match
  const ms = frac ? `.${frac.slice(0, 3).padEnd(3, '0')}` : ''
  const offset = zone.toUpperCase() === 'Z' ? 'Z' : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone
  const moment = Date.parse(`${day}T${hm}:${sec}${ms}${offset}`)
  if (Number.isNaN(moment)) throw bad()
  return moment
}

/** День заказа по часовому поясу (по умолчанию Москва): 21:00 UTC — уже следующий день по Москве. */
export function orderDay(moment: number, tz: string = MSK): string {
  return dayIn(moment, tz)
}

function quantity(raw: unknown, number: string): number {
  const text = str(raw).trim()
  if (!/^[+-]?\d+$/.test(text)) throw new ParseError(`У отправления ${number} количество товара записано непонятно.`)
  const qty = Number.parseInt(text, 10)
  if (qty < 0) throw new ParseError(`У отправления ${number} количество товара отрицательное.`)
  return qty
}

type Line = Pick<PostingRow, 'sku' | 'offer_id' | 'qty' | 'price_limit_kop' | 'price_sold_kop' | 'amount_limit_kop' | 'amount_sold_kop'>

function productLine(product: unknown, number: string, scheme: Scheme, lookup: SkuLookup | undefined, withoutVat: boolean): Line {
  if (!isObj(product)) throw new ParseError(`У отправления ${number} товар записан не так, как ждали.`)
  for (const key of ['price', 'selling_price', 'quantity']) {
    if (!(key in product)) throw new ParseError(`У товара в отправлении ${number} нет поля «${key}»: Ozon изменил ответ кабинета.`)
  }
  const offer = str(product.offer_id || product.product_offer_id || '').trim()
  let sku: string
  if (scheme === 'fbo') {
    const raw = 'sku' in product ? str(product.sku).trim() : ''
    if (raw === '' || raw === 'None' || raw === 'null') throw new ParseError(`У товара в отправлении ${number} нет поля «sku»: Ozon изменил ответ кабинета.`)
    sku = raw
  } else {
    // у FBS в ответе нет sku: ищем по артикулу (справочник из заказов FBO); не нашли — пусто, группируем по артикулу
    if (!offer) throw new ParseError(`У товара в отправлении ${number} нет артикула продавца: Ozon изменил ответ кабинета.`)
    sku = (lookup ? lookup(offer) : '') || ''
  }
  const qty = quantity(product.quantity, number)
  const limit = rubFromDecimal(product.price, `price у ${number}`)
  let sold = rubFromMoney(product.selling_price, `selling_price у ${number}`)
  if (withoutVat) sold = sold.div(BELARUS_VAT) // заказ из Беларуси после 16.11: как на главной Ozon, без НДС 20 %
  return {
    sku,
    offer_id: offer,
    qty,
    price_limit_kop: toKop(limit),
    price_sold_kop: toKop(sold),
    // суммы строки — из точных цен до округления: сводки складывают их, а не цену за штуку × количество
    amount_limit_kop: toKop(limit.times(qty)),
    amount_sold_kop: toKop(sold.times(qty)),
  }
}

/** Один SKU дважды в отправлении: количество и суммы складываются, цена за штуку — сумма / количество. */
function merge(lines: Line[]): Line[] {
  const merged = new Map<string, Line>()
  for (const line of lines) {
    const key = `${line.sku}\u0000${line.offer_id}`
    const have = merged.get(key)
    if (!have) {
      merged.set(key, { ...line })
      continue
    }
    have.qty += line.qty
    have.amount_limit_kop += line.amount_limit_kop
    have.amount_sold_kop += line.amount_sold_kop
    if (have.qty) {
      have.price_limit_kop = new Decimal(have.amount_limit_kop).div(have.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
      have.price_sold_kop = new Decimal(have.amount_sold_kop).div(have.qty).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber()
    }
  }
  return [...merged.values()]
}

/** Номера ВСЕХ отправлений страницы (и тех, у которых не осталось товаров): запись заменяет строки по этим номерам. */
export function pagePostingNumbers(result: unknown): string[] {
  if (!isObj(result) || !Array.isArray(result.postings)) return []
  const out = new Set<string>()
  for (const p of result.postings) {
    if (!isObj(p)) continue
    const n = str(p.posting_number).trim()
    if (n) out.add(n)
  }
  return [...out]
}

/** С этого момента цена реализации заказов из Беларуси в ленте с НДС: нужна страна покупателя. */
export function needsCurrency(moment: number): boolean {
  return moment >= BELARUS_VAT_FROM
}

/** Номера отправлений FBS страницы, у которых нужна валюта покупателя (в обработке после переключения). */
export function fbsNumbersNeedingCurrency(result: unknown): string[] {
  if (!isObj(result) || !Array.isArray(result.postings)) return []
  const out: string[] = []
  for (const posting of result.postings) {
    if (!isObj(posting)) continue
    const number = str(posting.posting_number).trim()
    const raw = posting.in_process_at || posting.order_created_at
    let moment: number | null = null
    if (raw) {
      try {
        moment = parseMoment(raw, 'in_process_at')
      } catch {
        moment = null
      }
    }
    if (number && moment !== null && needsCurrency(moment)) out.push(number)
  }
  return out
}

/** Подробности отправления FBS (result ответа v2/fbs/posting/get) -> валюта покупателя товаров («BYN», «RUB»…). */
export function buyerCurrencyOf(detail: unknown): string {
  if (!isObj(detail) || !Array.isArray(detail.products) || detail.products.length === 0) {
    throw new ParseError('В подробностях отправления FBS нет списка товаров: Ozon изменил ответ кабинета.')
  }
  const codes = new Set<string>()
  for (const p of detail.products) if (isObj(p)) codes.add(str(p.customer_currency_code).trim().toUpperCase())
  codes.delete('')
  if (codes.size !== 1) {
    throw new ParseError('В подробностях отправления FBS не указана валюта покупателя (customer_currency_code): Ozon изменил ответ кабинета.')
  }
  return [...codes][0].slice(0, 3)
}

export interface ParseOptions {
  scheme: Scheme
  tz?: string
  lookup?: SkuLookup
  /** Валюта покупателя FBS по номеру отправления (у FBS в ленте страны нет); у FBO страна — кластер. */
  currencies?: Record<string, string>
}

/**
 * Страница ответа списка отправлений (содержимое поля result) -> [строки, курсор следующей страницы].
 * Пустой курсор — конец списка. FBO: курсор пустой/отсутствует; FBS: есть ещё и has_next.
 */
export function parsePostings(result: unknown, { scheme, tz = MSK, lookup, currencies }: ParseOptions): [PostingRow[], string] {
  if (!isObj(result) || !Array.isArray(result.postings)) {
    throw new ParseError('В ответе кабинета нет списка отправлений (result.postings): Ozon изменил ответ или показал не ту страницу.')
  }
  let cursor = str(result.cursor || '')
  if (scheme === 'fbs' && result.has_next === false) cursor = ''
  const rows: PostingRow[] = []
  const seen = new Set<string>()
  for (const posting of result.postings) {
    if (!isObj(posting)) throw new ParseError('Отправление в ответе кабинета записано не так, как ждали.')
    const number = str(posting.posting_number).trim()
    if (!number) throw new ParseError('У отправления в ответе кабинета нет номера (posting_number).')
    const products = posting.products
    if (!Array.isArray(products)) throw new ParseError(`У отправления ${number} нет списка товаров (products).`)
    const created = parseMoment(posting.order_created_at, 'order_created_at')
    const inProcess = posting.in_process_at ? parseMoment(posting.in_process_at, 'in_process_at') : null
    const clusterTo = str(posting.cluster_to || '')
    const buyerCurrency = scheme === 'fbo' ? (clusterTo === BELARUS_CLUSTER ? BELARUS_CURRENCY : '') : (currencies ?? {})[number] ?? ''
    const base = {
      scheme,
      posting_number: number,
      order_number: str(posting.order_number || ''),
      status: str(posting.status_alias || ''),
      order_created_at: new Date(created).toISOString(),
      in_process_at: inProcess === null ? null : new Date(inProcess).toISOString(),
      // День заказа — как на главной Ozon: по переходу в обработку (in_process_at), по Москве. Нет — по созданию.
      order_day: orderDay(inProcess ?? created, tz),
      cluster_from: str(posting.cluster_from || ''),
      cluster_to: clusterTo,
      buyer_currency: buyerCurrency,
    }
    const withoutVat = buyerCurrency === BELARUS_CURRENCY && needsCurrency(inProcess ?? created)
    const lines = merge(products.map((p) => productLine(p, number, scheme, lookup, withoutVat)))
    for (const line of lines) {
      const key = `${number}\u0000${line.sku}\u0000${line.offer_id}`
      if (seen.has(key)) continue // то же отправление на другой странице курсора: остаётся первая запись
      seen.add(key)
      rows.push({ ...base, ...line })
    }
  }
  return [rows, cursor]
}

/**
 * Ответ «Аналитика продвижения» -> общий расход магазина по дням, копейки. Берётся строка «Итого» (её metricsByDay —
 * расход по дням, включая «Оплату за заказ»); сумма по дням сверяется с её итогом.
 *
 * Расход последнего дня периода (сегодня) Ozon днём отдаёт из двух кэшей, обновляемых в разное время: по дням и в «Итого»
 * он может отличаться. Расход за день только растёт, поэтому за последний день берётся большее из двух; прошлые дни
 * обязаны сходиться с «Итого», иначе ответ прочитан неверно.
 */
export function parseAdStats(data: unknown): Record<string, number> {
  if (!isObj(data) || !Array.isArray(data.objects)) throw new ParseError('В ответе «Продвижения» нет списка objects: Ozon изменил ответ кабинета.')
  const objects = data.objects
  const totalRow = objects.find((o): o is Obj => isObj(o) && str(o.name ?? '').trim() === AD_TOTAL_NAME)
  if (!totalRow) {
    if (objects.length === 0 && ['0', ''].includes(str(data.total ?? '').trim())) return {} // рекламы за период нет
    throw new ParseError('В ответе «Продвижения» нет строки «Итого»: Ozon изменил ответ кабинета.')
  }
  const byDay = totalRow.metricsByDay
  if (!Array.isArray(byDay)) throw new ParseError('В строке «Итого» «Продвижения» нет расхода по дням (metricsByDay).')
  const out: Record<string, number> = {}
  for (const item of byDay) {
    if (!isObj(item) || !isObj(item.metrics) || !('expenses' in item.metrics)) {
      throw new ParseError('В расходе по дням «Продвижения» нет поля expenses: Ozon изменил ответ кабинета.')
    }
    const day = str(item.date ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) {
      throw new ParseError('В расходе по дням «Продвижения» дата записана непонятно.')
    }
    out[day] = (out[day] ?? 0) + kopFromDecimal(item.metrics.expenses, 'expenses')
  }
  const metrics = totalRow.metrics
  if (isObj(metrics) && 'expenses' in metrics) {
    const total = kopFromDecimal(metrics.expenses, 'expenses (Итого)')
    const sum = Object.values(out).reduce((a, b) => a + b, 0)
    if (Math.abs(sum - total) > AD_TOLERANCE_KOP) {
      const days = Object.keys(out).sort()
      const last = days.length ? days[days.length - 1] : null
      const before = sum - (last ? out[last] : 0) // прошлые дни периода
      if (last === null || total - before < -AD_TOLERANCE_KOP) {
        throw new ParseError('Расход по дням «Продвижения» не сходится с «Итого»: ответ кабинета прочитан неверно.')
      }
      out[last] = Math.max(out[last], total - before) // свежее из двух чисел за последний день — большее
    }
  }
  return out
}
