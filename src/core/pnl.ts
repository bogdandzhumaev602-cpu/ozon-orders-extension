// Финотчёт Ozon — перенос движка финотчёта MP Hub без изменений в формулах (modules/pnl/backend/engine: service_list.py,
// service_recalc.py, calc.py, tables.py, completeness.py; разбор файла — core/datasets/kinds/charges.py).
// Вход — тот же «Отчёт по начислениям», что пользователь загружает в MP Hub: расширение получает его из кабинета запросом,
// без скачивания. Деньги — в рублях дробными числами, как в MP Hub; суммы складываются в том же порядке и так же, как
// sum() в Python 3.12 (с поправкой Ноймайера), поэтому итоги совпадают с MP Hub до последнего знака.
import { readXlsx } from './xlsx'

export const CABINET_KEY = '__cabinet__'

// ---------- словарь статей ----------

export interface PnlSub {
  label: string
  /** Штуки этой подстатьи считаются проданными или возвращёнными. */
  qty?: string
  /** points_deduct — баллы за скидки; revenue_return — возврат выручки (уменьшает базу «доходы»); exempt — не облагается. */
  tax_role?: string
  matches: string[][]
}
export interface PnlSectionCfg {
  title: string
  kind: string
  color?: string
  order?: number
  /** ads — рекламная статья (маркетинг). */
  source?: string
  subcategories: Record<string, PnlSub>
}
export interface PnlDictionary {
  sections: Record<string, PnlSectionCfg>
}

/** Налог в виде MP Hub: ставки долями (0,06 — это 6 %). */
export interface PnlTax {
  system: 'usn' | 'osno'
  base: 'income' | 'income_minus_expense'
  rate: number
  vat: number
  vat_deduction: boolean
}

export interface PnlConfig {
  sections: Record<string, PnlSectionCfg>
  /** Себестоимость единицы, рубли, по SKU и артикулу; нет — 0 (как lookup_cost в MP Hub). */
  cost: (sku: string, article: string) => number
  tax: PnlTax
}

// ---------- арифметика как в Python ----------

/** sum() Python 3.12 для дробных: сложение с поправкой Ноймайера. */
export function pySum(values: Iterable<number>): number {
  let sum = 0
  let fix = 0
  for (const x of values) {
    const t = sum + x
    fix += Math.abs(sum) >= Math.abs(x) ? sum - t + x : x - t + sum
    sum = t
  }
  return fix && Number.isFinite(fix) ? sum + fix : sum
}

/** round(x) Python: половины — к чётному. */
export function pyRound(value: number): number {
  const floor = Math.floor(value)
  const rest = value - floor
  if (rest !== 0.5) return rest < 0.5 ? floor : floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** round(x, 2) Python: десятичное округление точного двоичного значения, точные половины — к чётному. */
export function pyRound2(value: number): number {
  if (!Number.isFinite(value)) return value
  const fixed = Number(value.toFixed(2))
  // toFixed на точной половине берёт большее по модулю; Python — чётное
  const scaled = value * 100
  if (Math.abs(scaled - Math.trunc(scaled)) === 0.5 && Number.isInteger(scaled * 2)) {
    const even = pyRound(scaled)
    return even / 100
  }
  return fixed
}

/** Расход статьи положительным числом: минус сумма (не модуль). */
const expenseOf = (sectionTotal: number): number => 0.0 - sectionTotal

// ---------- разбор «Отчёта по начислениям» ----------

/** Строка отчёта в хранилище: [день, группа услуг, тип начисления, SKU, штук, сумма в копейках, предельная цена в копейках]. */
export type ChargeRow = [day: string, group: string, type: string, sku: string, qty: number, kop: number, limitKop: number]

export interface ParsedReport {
  rows: ChargeRow[]
  /** SKU -> [артикул, название] (первые непустые, как в MP Hub). */
  items: Record<string, [string, string]>
}

export class ReportParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReportParseError'
  }
}

const isBlank = (value: string): boolean => !value || !value.trim()

/** clean_str MP Hub: без краевых пробелов, неразрывных пробелов и ведущего апострофа Excel. */
function cleanStr(value: string): string {
  let text = (value ?? '').trim()
  if (text && (text.includes(' ') || text[0] === "'")) text = text.replace(/ /g, ' ').trim().replace(/^'+/, '').trim()
  return text
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i

/** Число из ячейки: «199,00», «199.00», «1 234,56 ₽». Не число — null. */
function toFloat(value: string): number | null {
  if (isBlank(value)) return null
  const quick = value.trim().replace(',', '.')
  if (NUMBER.test(quick)) return Number(quick)
  let text = value.replace(/[\s   ​﻿]+/g, '').replace(/(₽|руб\.?|р\.)$/i, '')
  if (text.includes(',') && text.includes('.')) text = text.lastIndexOf(',') > text.lastIndexOf('.') ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '')
  else text = text.replace(',', '.')
  if (!NUMBER.test(text)) return null
  const number = Number(text)
  return Number.isFinite(number) ? number : null
}

/** to_kop MP Hub: рубли -> целые копейки, округление один раз. */
function toKop(value: string): number | null {
  const number = toFloat(value)
  return number === null ? null : pyRound(number * 100)
}

function toInt(value: string): number {
  const number = toFloat(value)
  return number === null ? 0 : Math.trunc(number)
}

/** SKU как текст без «.0». */
function normSku(value: string): string {
  const text = cleanStr(value)
  const match = /^(-?\d+)\.0+$/.exec(text)
  return match ? match[1] : text
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Дата ячейки -> «ГГГГ-ММ-ДД»: номер дня Excel, «дд.мм.гггг [чч:мм]», ISO. Не дата — ''. */
function toDay(value: string): string {
  const text = (value ?? '').trim()
  if (!text) return ''
  if (/^\d+(\.\d+)?$/.test(text)) {
    const serial = Number(text)
    if (!(serial > 20000 && serial < 80000)) return ''
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial * 86_400_000 + 0.5))
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(text)
  if (dmy) return `${dmy[3]}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`
  return ''
}

const headerText = (value: string): string => cleanStr(value).toLowerCase().replace(/\s+/g, ' ')

/** «Отчёт по начислениям» Ozon (xlsx) -> строки. Колонки ищутся по названиям, как в MP Hub. */
export async function parseChargesReport(data: ArrayBuffer | Uint8Array): Promise<ParsedReport> {
  const table = await readXlsx(data)
  const need = ['id начисления', 'группа услуг', 'тип начисления']
  const headerAt = table.slice(0, 8).findIndex((row) => need.every((n) => row.some((cell) => headerText(cell).includes(n))))
  if (headerAt < 0) throw new ReportParseError('Кабинет Ozon отдал «Отчёт по начислениям» в незнакомом виде: нет колонок «ID начисления», «Группа услуг», «Тип начисления». Ozon изменил отчёт — ничего не посчитано.')
  const header = table[headerAt].map(headerText)
  const pick = (names: string[], contains: string): number => {
    for (const name of names) {
      const at = header.indexOf(name.toLowerCase())
      if (at >= 0) return at
    }
    return header.findIndex((h) => h.includes(contains))
  }
  const col = {
    date: pick(['Дата начисления'], 'дата начисления'),
    group: pick(['Группа услуг'], 'группа услуг'),
    type: pick(['Тип начисления'], 'тип начисления'),
    offer: pick(['Артикул'], 'артикул'),
    sku: pick(['SKU'], 'sku'),
    name: pick(['Название товара'], 'название товара'),
    qty: pick(['Количество'], 'количество'),
    amount: pick(['Сумма итого, руб.'], 'сумма итого'),
    limit: pick(['Предельная цена', 'Цена продавца'], 'предельная цена'),
  }
  if (col.amount < 0) throw new ReportParseError('В «Отчёте по начислениям» нет колонки «Сумма итого, руб.»: Ozon изменил отчёт — ничего не посчитано.')
  const rows: ChargeRow[] = []
  const items: Record<string, [string, string]> = {}
  for (const raw of table.slice(headerAt + 1)) {
    const get = (at: number): string => (at >= 0 ? (raw[at] ?? '') : '')
    const group = cleanStr(get(col.group))
    const kind = cleanStr(get(col.type))
    const amount = toKop(get(col.amount)) ?? 0
    if (!group && !kind && amount === 0) continue // пустые строки отчёта
    const skuCell = get(col.sku)
    const sku = isBlank(skuCell) || (toFloat(skuCell) ?? 1) === 0 ? '' : normSku(skuCell)
    const offer = cleanStr(get(col.offer))
    const name = cleanStr(get(col.name))
    rows.push([toDay(get(col.date)), group, kind, sku, toInt(get(col.qty)), amount, col.limit >= 0 ? (toKop(get(col.limit)) ?? 0) : 0])
    if (sku) {
      const have = items[sku]
      if (!have) items[sku] = [offer, name]
      else {
        if (!have[0] && offer) have[0] = offer
        if (!have[1] && name) have[1] = name
      }
    }
  }
  return { rows, items }
}

// ---------- строки для расчёта ----------

/** Строка в виде, который ждёт расчёт MP Hub (рубли). */
export interface EngineRow {
  group: string
  type: string
  sku: string
  article: string
  name: string
  qty: number
  amount: number
  limit_price: number
}

export function engineRows(rows: ChargeRow[], items: Record<string, [string, string]>): EngineRow[] {
  return rows.map(([, group, type, sku, qty, kop, limitKop]) => {
    const item = sku ? items[sku] : undefined
    return { group, type, sku, article: item?.[0] ?? '', name: item?.[1] ?? '', qty, amount: kop / 100, limit_price: limitKop / 100 }
  })
}

// ---------- «Пересчёт стоимости услуг» (service_list.py, service_recalc.py) ----------

const RECALC_TYPE = 'Пересчёт стоимости услуг'
const EXCLUDED_GROUP = 'Услуги партнёров'
const LIST_TYPES = [
  'Логистика',
  'Логистика - отмена начисления',
  'Обратная логистика',
  'Кросс-докинг',
  'Доставка до места выдачи силами Ozon',
  'Размещение на складе',
  'Обработка опознанных излишков в составе грузоместа',
  'Бронирование места и персонала для поставки с неполным составом в составе грузоместа',
  'Бронирование места и персонала для поставки с неполным составом',
  'Обработка нестандартного товара',
  'Обработка брака',
  'Обработка срока годности товаров',
  'Временное размещение товара в СЦ/ПВЗ',
  'Обработка отправления Drop-off (СЦ)',
  'Обработка отправления Drop-off (СЦ) - отмена начисления',
  'Обработка отправления Drop-off (ПВЗ)',
  'Обработка отправления Drop-off (ПВЗ) - отмена начисления',
  'Обработка отправления Drop-off (ППЗ)',
  'Обработка отправления Drop-off (ППЗ) - отмена начисления',
  'Оплата за клик',
  'Продвижение с оплатой за заказ',
  'Продвижение бренда',
  'Досрочная выплата',
  'Гибкий график выплат',
  'Подписка Premium Plus',
  'Подписка Premium Pro',
  'Подписка Premium Pro (процент)',
  'Ускоренный сбор отзывов',
  'Сбор первых отзывов',
  'Подписка Управление отзывами',
  'Бейдж "Бренд проверен"',
  'Перенос карточек товаров',
  'Обеспечение материалами для упаковки товара',
  'Перемещение товаров между складами Ozon',
  'Сервисный сбор за интеграцию с логистической платформой',
]
const LIST_TYPES_WITH_SUBTYPES = ['Обработка товара в составе грузоместа', 'Вывоз товара со склада силами Ozon', 'Подготовка товара к вывозу', 'Утилизация товара']

/** Название к виду для сравнения: без регистра, «ё» как «е», единые кавычки и тире, один пробел между словами. */
function normalizeName(text: string): string {
  return (text ?? '')
    .replace(/[«»“”„‟‹›`']/g, '"')
    .replace(/[–—−‒]/g, '-')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim()
}
const EXACT = new Set(LIST_TYPES.map(normalizeName))
const WITH_SUBTYPES = LIST_TYPES_WITH_SUBTYPES.map(normalizeName)
const EXCLUDED = normalizeName(EXCLUDED_GROUP)
const RECALC = normalizeName(RECALC_TYPE)

const isRecalcType = (type: string): boolean => normalizeName(type) === RECALC
function inServiceList(group: string, type: string): boolean {
  if (normalizeName(group) === EXCLUDED) return false
  const typ = normalizeName(type)
  return EXACT.has(typ) || WITH_SUBTYPES.some((base) => typ === base || typ.startsWith(`${base}:`))
}

export type RecalcStatus = 'none' | 'applied' | 'capped' | 'no_base' | 'negative'
export interface RecalcInfo {
  status: RecalcStatus
  recalc_total: number
  base: number
  k: number
  k_raw: number
  distributed: number
  remainder: number
  rows_reduced: number
  rows_recalc: number
}
const NO_RECALC: RecalcInfo = { status: 'none', recalc_total: 0, base: 0, k: 0, k_raw: 0, distributed: 0, remainder: 0, rows_reduced: 0, rows_recalc: 0 }

const kopOf = (value: number): number => pyRound((value || 0) * 100)
const floorDiv = (n: bigint, d: bigint): bigint => {
  const q = n / d
  return n % d !== 0n && n < 0n !== d < 0n ? q - 1n : q
}

/**
 * Раскладка «Пересчёта стоимости услуг» по услугам из списка Ozon (как в закрывающих документах): k = P / B (не больше 0,99),
 * каждая строка услуги из списка × (1 − k) в целых копейках методом наибольших остатков; строки пересчёта убираются,
 * остаток (только при упоре в 0,99) остаётся одной строкой на уровне кабинета.
 */
export function spreadServiceRecalc(src: EngineRow[]): { rows: EngineRow[]; info: RecalcInfo } {
  const recalcIdx = src.flatMap((r, i) => (isRecalcType(r.type) ? [i] : []))
  if (recalcIdx.length === 0) return { rows: src, info: NO_RECALC }
  const pKop = recalcIdx.reduce((n, i) => n + kopOf(src[i].amount), 0)
  if (pKop === 0) return { rows: src, info: { ...NO_RECALC, rows_recalc: recalcIdx.length } }
  const p = pKop / 100
  const listIdx = src.flatMap((r, i) => (inServiceList(r.group, r.type) ? [i] : []))
  const baseKop = -listIdx.reduce((n, i) => n + kopOf(src[i].amount), 0)
  if (pKop < 0) return { rows: src, info: { ...NO_RECALC, status: 'negative', recalc_total: p, base: Math.max(baseKop, 0) / 100, rows_recalc: recalcIdx.length } }
  const doneKop = baseKop > 0 ? Math.min(pKop, Number(floorDiv(BigInt(baseKop) * 99n, 100n))) : 0
  if (doneKop <= 0) return { rows: src, info: { ...NO_RECALC, status: 'no_base', recalc_total: p, base: Math.max(baseKop, 0) / 100, rows_recalc: recalcIdx.length } }

  const keep = BigInt(baseKop - doneKop)
  const base = BigInt(baseKop)
  const amounts = listIdx.map((i) => kopOf(src[i].amount))
  const floors: number[] = []
  const fracs: bigint[] = []
  for (const a of amounts) {
    const num = BigInt(a) * keep
    const q = floorDiv(num, base)
    floors.push(Number(q))
    fracs.push(num - q * base)
  }
  let extra = -(baseKop - doneKop) - floors.reduce((n, v) => n + v, 0)
  if (!(extra >= 0 && extra <= listIdx.length)) {
    floors[floors.length - 1] += extra
    extra = 0
  }
  const order = listIdx.map((_, j) => j).sort((x, y) => (fracs[x] > fracs[y] ? -1 : fracs[x] < fracs[y] ? 1 : x - y))
  for (const j of order.slice(0, extra)) floors[j] += 1

  const out = [...src]
  let reduced = 0
  listIdx.forEach((i, j) => {
    if (floors[j] !== amounts[j]) {
      out[i] = { ...src[i], amount: floors[j] / 100 }
      reduced++
    }
  })
  const remainderKop = pKop - doneKop
  const first = recalcIdx[0]
  const drop = new Set(recalcIdx)
  if (remainderKop) {
    const head = src[first]
    out[first] = { group: head.group, type: head.type || RECALC_TYPE, sku: '', article: '', name: '', qty: 0, amount: remainderKop / 100, limit_price: 0 }
    drop.delete(first)
  }
  return {
    rows: out.filter((_, i) => !drop.has(i)),
    info: {
      status: remainderKop ? 'capped' : 'applied',
      recalc_total: p,
      base: baseKop / 100,
      k: doneKop / baseKop,
      k_raw: pKop / baseKop,
      distributed: doneKop / 100,
      remainder: remainderKop / 100,
      rows_reduced: reduced,
      rows_recalc: recalcIdx.length,
    },
  }
}

/** Справка о раскладке пересчёта (views.service_recalc_text MP Hub). */
export function recalcNote(info: RecalcInfo | null): string | null {
  if (!info || info.status === 'none') return null
  const rub = (v: number) => v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ').replace('.', ',')
  const pct = (v: number) => `${(v * 100).toFixed(2).replace('.', ',')}%`
  const total = rub(info.recalc_total)
  if (info.status === 'applied') return `Пересчёт стоимости услуг Ozon ${total} ₽ разложен на услуги из списка Ozon: −${pct(info.k)} к их стоимости (как в закрывающих документах).`
  if (info.status === 'capped')
    return `Пересчёт стоимости услуг Ozon ${total} ₽: на услуги из списка Ozon разложено ${rub(info.distributed)} ₽ (−${pct(info.k)} к их стоимости, ниже 1% от предельной она быть не может). Остаток ${rub(info.remainder)} ₽ Ozon выплачивает отдельно по «Акту о выплате»: он остался в отчёте строкой «Пересчёт стоимости услуг» (в неопознанных, пока её не привяжут в словаре).`
  if (info.status === 'no_base') return `Пересчёт стоимости услуг Ozon ${total} ₽ не разложен: в отчёте нет услуг из списка Ozon, которые можно уменьшить. Строки пересчёта оставлены как есть.`
  return `Пересчёт стоимости услуг Ozon за период отрицательный (${total} ₽), поэтому он не разложен на услуги. Строки пересчёта оставлены как есть.`
}

// ---------- разнесение по статьям (calc.aggregate_rows) ----------

const LIMIT_SALE: [string, Set<string>] = ['Продажи', new Set(['Сумма реализации', 'Выручка'])]
const LIMIT_RETURN: [string, Set<string>] = ['Возвраты', new Set(['Возврат суммы реализации', 'Возврат выручки'])]

export interface Charge {
  article: string | null
  name: string | null
  qty_sold: number
  qty_returned: number
  subs: Map<string, number>
  unrec_income: number
  unrec_expense: number
  /** Выручка по предельной цене (0 — в отчёте её нет). */
  limit_rev: number
}

export interface UnknownCharge {
  group: string
  type: string
  count: number
  amount: number
  skus_count: number
}

const pairKey = (group: string, type: string): string => `${group}\u0000${type}`

export function matchIndex(sections: Record<string, PnlSectionCfg>): Map<string, [string, string]> {
  const idx = new Map<string, [string, string]>()
  for (const [secId, sec] of Object.entries(sections)) {
    for (const [subId, sub] of Object.entries(sec.subcategories ?? {})) {
      for (const m of sub.matches ?? []) if (Array.isArray(m) && m.length >= 2) idx.set(pairKey(String(m[0]), String(m[1])), [secId, subId])
    }
  }
  return idx
}

/** Одна пара «группа услуг + тип начисления» за период: куда разнесена, сколько строк и денег (для вкладки «Начисления»). */
export interface ChargePair {
  group: string
  type: string
  section: string | null
  sub: string | null
  count: number
  amount: number
}

export function aggregateRows(rows: EngineRow[], sections: Record<string, PnlSectionCfg>): { charges: Map<string, Charge>; unknown: UnknownCharge[]; totalCheck: number; pairs: ChargePair[] } {
  const idx = matchIndex(sections)
  const charges = new Map<string, Charge>()
  const unknown = new Map<string, { group: string; type: string; count: number; amount: number; skus: Set<string> }>()
  const pairs = new Map<string, ChargePair>()
  let totalCheck = 0.0
  for (const r of rows) {
    const grp = r.group || ''
    const typ = r.type || ''
    const amount = r.amount || 0
    if (!grp && !typ && amount === 0) continue
    const skuKey = r.sku ? r.sku : CABINET_KEY
    let d = charges.get(skuKey)
    if (!d) {
      d = { article: null, name: null, qty_sold: 0, qty_returned: 0, subs: new Map(), unrec_income: 0.0, unrec_expense: 0.0, limit_rev: 0.0 }
      charges.set(skuKey, d)
    }
    if (d.article === null && r.article) d.article = r.article
    if (d.name === null && r.name) d.name = r.name
    totalCheck += amount
    const qty = Math.trunc(r.qty || 0)
    const limit = r.limit_price || 0
    if (limit && [LIMIT_SALE, LIMIT_RETURN].some(([g, types]) => grp === g && types.has(typ))) d.limit_rev += limit * qty

    const hit = idx.get(pairKey(grp, typ))
    const pk = pairKey(grp, typ)
    let pair = pairs.get(pk)
    if (!pair) {
      pair = { group: grp, type: typ, section: hit ? hit[0] : null, sub: hit ? hit[1] : null, count: 0, amount: 0 }
      pairs.set(pk, pair)
    }
    pair.count += 1
    pair.amount += amount
    if (hit) {
      const [secId, subId] = hit
      const sec = sections[secId]
      if (sec.kind === 'ignore') continue
      d.subs.set(subId, (d.subs.get(subId) ?? 0.0) + amount)
      const flag = sec.subcategories[subId]?.qty
      // сторно продажи — та же «Выручка» с минусом в сумме, но количество Ozon пишет с плюсом: такая строка штуку отнимает
      // (МП Хаб её прибавляет — здесь осознанное отличие)
      if (flag === 'sold') d.qty_sold += amount < 0 ? -Math.abs(qty) : qty
      else if (flag === 'returned') d.qty_returned += qty
    } else {
      if (amount >= 0) d.unrec_income += amount
      else d.unrec_expense += amount
      let u = unknown.get(pk)
      if (!u) {
        u = { group: grp, type: typ, count: 0, amount: 0.0, skus: new Set() }
        unknown.set(pk, u)
      }
      u.count += 1
      u.amount += amount
      if (skuKey !== CABINET_KEY) u.skus.add(skuKey)
    }
  }
  const unknownList = [...unknown.values()]
    .map((u) => ({ group: u.group, type: u.type, count: u.count, amount: pyRound2(u.amount), skus_count: u.skus.size }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
  for (const d of charges.values()) d.limit_rev = d.limit_rev ? pyRound2(d.limit_rev) : 0
  return { charges, unknown: unknownList, totalCheck: pyRound2(totalCheck), pairs: [...pairs.values()] }
}

// ---------- итоги (calc.compute_totals) ----------

const subsOf = (sections: Record<string, PnlSectionCfg>, sectionId: string): string[] => Object.keys(sections[sectionId]?.subcategories ?? {})

/** Штуки для себестоимости: проданные минус возвращённые — возврат приходит на склад, его себестоимость не расход (так же
 *  выручка берётся за вычетом возвратов). Без ограничения нулём: возврат продажи прошлого периода уменьшает себестоимость
 *  так же, как его сумма уменьшает выручку. */
export const cogsQty = (d: Charge): number => d.qty_sold - d.qty_returned

/** Сумма подстатей по всем SKU — в порядке «SKU, потом подстатья», как в MP Hub. */
export function subsSum(charges: Map<string, Charge>, subIds: string[]): number {
  return pySum(
    (function* () {
      for (const d of charges.values()) for (const s of subIds) yield d.subs.get(s) ?? 0.0
    })(),
  )
}
export const subSum = (charges: Map<string, Charge>, subId: string): number => pySum([...charges.values()].map((d) => d.subs.get(subId) ?? 0.0))

export interface PnlTotals {
  section_sums: Record<string, number>
  revenue_total: number
  returns_abs: number
  commission_abs: number
  acquiring_abs: number
  logistics_abs: number
  other_abs: number
  marketing_total: number
  custom_expenses_abs: number
  cogs_total: number
  unrec_income: number
  unrec_expense: number
  other_income: number
  exempt_amount: number
  revenue_return: number
  points_amount: number
  vat_in_price: number
  tax: number
  min_tax_applied: boolean
  vat: number
  tax_base: number
  net_rev: number
  limit_revenue: number
  pct_base: number
  margin: number
  margin_pct: number
  drr: number
  qty_sold: number
  qty_returned: number
  /** Штуки в себестоимости: проданные минус возвращённые по товарам с SKU. */
  qty_cogs: number
  /** «Все расходы маркетплейса» (возвраты, комиссия, логистика, эквайринг, маркетинг, прочее, свои статьи, неопознанные
   *  удержания) за вычетом пересчёта стоимости услуг. */
  all_mp_expenses: number
  /** «Пересчёт стоимости услуг» отдельной строкой (плюс — Ozon вернул часть стоимости услуг): уменьшает расходы
   *  маркетплейса, а не статьи. 0 — пересчёт разложен по статьям или его нет. */
  service_recalc: number
}

const KNOWN_EXPENSE = new Set(['returns', 'commission', 'acquiring', 'logistics', 'other'])

/** opts.recalc — пересчёт стоимости услуг отдельной строкой (уменьшает расходы маркетплейса, в налоге — как уменьшение
 *  расходов, не доход); opts.pctBase — своя база процентов (сумма реализации для закрывающих документов). */
export function computeTotals(charges: Map<string, Charge>, cfg: PnlConfig, opts: { recalc?: number; pctBase?: number } = {}): PnlTotals {
  const recalc = opts.recalc ?? 0
  const sections = cfg.sections
  const sectionSums: Record<string, number> = {}
  for (const [secId, sec] of Object.entries(sections)) {
    if (sec.kind === 'ignore') continue
    sectionSums[secId] = subsSum(charges, subsOf(sections, secId))
  }
  const get = (id: string): number => sectionSums[id] ?? 0.0
  const revenueTotal = get('revenue')
  const returnsAbs = expenseOf(get('returns'))
  const commissionAbs = expenseOf(get('commission'))
  const acquiringAbs = expenseOf(get('acquiring'))
  const logisticsAbs = expenseOf(get('logistics'))
  const otherAbs = expenseOf(get('other'))
  const entries = Object.entries(sections)
  const marketingTotal = pySum(entries.filter(([, s]) => s.source === 'ads' && s.kind !== 'ignore').map(([id]) => expenseOf(get(id))))
  let customExpensesAbs = 0.0
  for (const [id, s] of entries) {
    if (s.kind !== 'expense') continue
    if (KNOWN_EXPENSE.has(id) || s.source === 'ads') continue
    customExpensesAbs += expenseOf(get(id))
  }
  const otherIncome = pySum(entries.filter(([id, s]) => s.kind === 'income' && id !== 'revenue' && !KNOWN_EXPENSE.has(id) && s.source !== 'ads').map(([id]) => get(id)))
  const all = [...charges.values()]
  const unrecIncome = pySum(all.map((d) => d.unrec_income))
  const unrecExpense = expenseOf(pySum(all.map((d) => d.unrec_expense)))
  const goods = [...charges.entries()].filter(([sku]) => sku !== CABINET_KEY)
  const cogsTotal = pySum(goods.map(([sku, d]) => cfg.cost(sku, d.article ?? '') * cogsQty(d)))

  const isOsno = cfg.tax.system === 'osno'
  const baseKind = isOsno ? 'income_minus_expense' : cfg.tax.base
  const taxRate = Number(cfg.tax.rate) || 0.0
  const vatRate = Number(cfg.tax.vat) || 0.0
  const vatDeduction = Boolean(cfg.tax.vat_deduction)

  const revenueSubs = sections.revenue?.subcategories ?? {}
  const pointsId = Object.keys(revenueSubs).find((id) => revenueSubs[id].tax_role === 'points_deduct') ?? null
  const pointsAmount = pointsId ? subSum(charges, pointsId) : 0.0
  const exemptIds: string[] = []
  for (const s of Object.values(sections)) if (s.kind === 'income') for (const [id, sub] of Object.entries(s.subcategories ?? {})) if (sub.tax_role === 'exempt') exemptIds.push(id)
  const exemptAmount = subsSum(charges, exemptIds)
  const returnSubs = sections.returns?.subcategories ?? {}
  const revenueReturn = expenseOf(subsSum(charges, Object.keys(returnSubs).filter((id) => returnSubs[id].tax_role === 'revenue_return')))

  const allMpExpenses = returnsAbs + commissionAbs + logisticsAbs + acquiringAbs + marketingTotal + otherAbs + customExpensesAbs + unrecExpense - recalc
  const incomeGross = revenueTotal - pointsAmount - revenueReturn
  const otherTaxable = unrecIncome + otherIncome - exemptAmount
  const vatInPrice = vatRate > 0 ? incomeGross * (vatRate / (1.0 + vatRate)) : 0.0
  let vat = 0.0
  if (vatRate > 0) {
    if (vatDeduction) {
      const k = vatRate / (1.0 + vatRate)
      vat = Math.max(0.0, (revenueTotal - pointsAmount) * k - (allMpExpenses - pointsAmount) * k - cogsTotal * k)
    } else vat = Math.max(0.0, vatInPrice)
  }
  let taxBase: number
  if (baseKind === 'income_minus_expense') {
    taxBase = revenueTotal - allMpExpenses - cogsTotal + unrecIncome + otherIncome - exemptAmount
    if (vatRate > 0) taxBase -= vat
  } else {
    taxBase = revenueTotal - pointsAmount - revenueReturn + unrecIncome + otherIncome - exemptAmount
    if (vatRate > 0) taxBase -= vatInPrice
  }
  let tax = Math.max(0.0, taxBase * taxRate)
  let minTaxApplied = false
  if (baseKind === 'income_minus_expense' && !isOsno) {
    const minTax = 0.01 * (incomeGross - vatInPrice + otherTaxable)
    if (minTax > 0 && minTax > tax) {
      tax = minTax
      minTaxApplied = true
    }
  }
  const netRev = revenueTotal - returnsAbs
  const totalExp = cogsTotal + marketingTotal + commissionAbs + acquiringAbs + logisticsAbs + otherAbs + customExpensesAbs + unrecExpense - recalc
  const margin = netRev - totalExp - tax - vat + unrecIncome + otherIncome
  const limitRevenue = pySum(all.map((d) => d.limit_rev || 0.0))
  const pctBase = opts.pctBase !== undefined && opts.pctBase > 0 ? opts.pctBase : limitRevenue > 0 ? limitRevenue : netRev
  return {
    section_sums: sectionSums,
    revenue_total: revenueTotal,
    returns_abs: returnsAbs,
    commission_abs: commissionAbs,
    acquiring_abs: acquiringAbs,
    logistics_abs: logisticsAbs,
    other_abs: otherAbs,
    marketing_total: marketingTotal,
    custom_expenses_abs: customExpensesAbs,
    cogs_total: cogsTotal,
    unrec_income: unrecIncome,
    unrec_expense: unrecExpense,
    other_income: otherIncome,
    exempt_amount: exemptAmount,
    revenue_return: revenueReturn,
    points_amount: pointsAmount,
    vat_in_price: vatInPrice,
    tax,
    min_tax_applied: minTaxApplied,
    vat,
    tax_base: taxBase,
    net_rev: netRev,
    limit_revenue: limitRevenue,
    pct_base: pctBase,
    margin,
    margin_pct: pctBase ? margin / pctBase : 0.0,
    drr: pctBase ? marketingTotal / pctBase : 0.0,
    qty_sold: all.reduce((n, d) => n + d.qty_sold, 0),
    qty_returned: all.reduce((n, d) => n + d.qty_returned, 0),
    qty_cogs: goods.reduce((n, [, d]) => n + cogsQty(d), 0),
    all_mp_expenses: allMpExpenses,
    service_recalc: recalc,
  }
}

// ---------- «Итоги по SKU» (tables.sku_table) ----------

/** Статьи по полю order (при равенстве — в порядке словаря); статьи kind=ignore не показываются. */
export function orderedSections(sections: Record<string, PnlSectionCfg>): [string, PnlSectionCfg][] {
  return Object.entries(sections)
    .filter(([, s]) => s.kind !== 'ignore')
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e[1].order ?? 999) - (b.e[1].order ?? 999) || a.i - b.i)
    .map((x) => x.e)
}

/** Расходные статьи — колонки «Итогов по SKU» (без возвратов и маркетинга). */
export const expenseSections = (sections: Record<string, PnlSectionCfg>): [string, PnlSectionCfg][] => orderedSections(sections).filter(([id, s]) => s.kind === 'expense' && id !== 'returns' && s.source !== 'ads')

const marketingSubIds = (sections: Record<string, PnlSectionCfg>): string[] => Object.values(sections).flatMap((s) => (s.source === 'ads' && s.kind !== 'ignore' ? Object.keys(s.subcategories ?? {}) : []))

export interface SkuRow {
  sku: string
  article: string
  name: string
  cost_unit: number
  qty: number
  ret_qty: number
  rev: number
  ret: number
  net: number
  cogs: number
  mkt: number
  sec: Record<string, number>
  margin: number
  limit_rev: number
  /** Доля пересчёта стоимости услуг у товара (плюс — уменьшила расходы); маржа уже с ней. */
  recalc?: number
}

export interface SkuTable {
  sections: [string, PnlSectionCfg][]
  rows: SkuRow[]
  cab_ret: number
  cab_mkt: number
  cab_extra: Record<string, number>
  has_cabinet: boolean
  tot_rev: number
  tot_ret: number
  tot_net: number
  tot_cogs: number
  tot_mkt: number
  tot_sec: Record<string, number>
  tot_margin: number
  tot_limit: number
  /** Пересчёт стоимости услуг: на товары без SKU (кабинет) и всего. */
  cab_recalc?: number
  tot_recalc?: number
}

export function skuTable(charges: Map<string, Charge>, cfg: PnlConfig, totals: PnlTotals): SkuTable {
  const sections = expenseSections(cfg.sections)
  const returnsIds = subsOf(cfg.sections, 'returns')
  const revenueIds = subsOf(cfg.sections, 'revenue')
  const mktIds = marketingSubIds(cfg.sections)
  const sumOf = (d: Charge, ids: string[]) => pySum(ids.map((k) => d.subs.get(k) ?? 0.0))
  const rows: SkuRow[] = []
  for (const [sku, d] of charges) {
    if (sku === CABINET_KEY) continue
    const qty = d.qty_sold
    const rev = sumOf(d, revenueIds)
    const ret = expenseOf(sumOf(d, returnsIds))
    const mktDict = expenseOf(sumOf(d, mktIds))
    const mkt = Math.abs(mktDict) > 0.01 ? mktDict : 0.0 // файла продвижения у расширения нет
    const costUnit = cfg.cost(sku, d.article ?? '')
    const cogs = costUnit * cogsQty(d)
    const sec: Record<string, number> = {}
    for (const [sid] of sections) sec[sid] = expenseOf(sumOf(d, subsOf(cfg.sections, sid)))
    const net = rev - ret
    const margin = net - cogs - mkt - pySum(Object.values(sec))
    rows.push({ sku, article: d.article ?? '', name: d.name ?? '', cost_unit: costUnit, qty, ret_qty: d.qty_returned, rev, ret, net, cogs, mkt, sec, margin, limit_rev: d.limit_rev || 0.0 })
  }
  rows.sort((a, b) => b.net - a.net)
  const cab = charges.get(CABINET_KEY)
  const cabExtra: Record<string, number> = Object.fromEntries(sections.map(([sid]) => [sid, 0.0]))
  let cabRet = 0.0
  let cabMkt = 0.0
  if (cab) {
    cabRet = expenseOf(sumOf(cab, returnsIds))
    cabMkt = expenseOf(sumOf(cab, mktIds))
    for (const [sid] of sections) cabExtra[sid] = expenseOf(sumOf(cab, subsOf(cfg.sections, sid)))
  }
  const totRev = pySum(rows.map((r) => r.rev))
  const totRet = pySum(rows.map((r) => r.ret)) + cabRet
  const totNet = totRev - totRet
  const totCogs = pySum(rows.map((r) => r.cogs))
  const totMkt = totals.marketing_total
  const totSec: Record<string, number> = Object.fromEntries(sections.map(([sid]) => [sid, pySum(rows.map((r) => r.sec[sid])) + cabExtra[sid]]))
  return {
    sections,
    rows,
    cab_ret: cabRet,
    cab_mkt: cabMkt,
    cab_extra: cabExtra,
    has_cabinet: Boolean(cab),
    tot_rev: totRev,
    tot_ret: totRet,
    tot_net: totNet,
    tot_cogs: totCogs,
    tot_mkt: totMkt,
    tot_sec: totSec,
    tot_margin: totNet - totCogs - totMkt - pySum(Object.values(totSec)),
    tot_limit: pySum(rows.map((r) => r.limit_rev)),
  }
}

// ---------- полнота (completeness.py) ----------

const UNRECOGNIZED_SHARE_LIMIT = 0.02
const money0 = (value: number): string => `${Math.round(value).toLocaleString('ru-RU').replace(/ /g, ' ')} ₽`

/** Расчёт неполный: часть начислений не попала в статьи. null — всё в порядке. */
export function incompleteText(totals: PnlTotals): string | null {
  const revenue = totals.revenue_total || 0.0
  const unrec = totals.unrec_income || 0.0
  const share = revenue > 0 ? unrec / revenue : null
  const parts: string[] = []
  if (unrec > 0 && (revenue <= 0 || unrec / revenue > UNRECOGNIZED_SHARE_LIMIT)) {
    const size = share === null ? `при выручке ${money0(revenue)}` : `это ${(share * 100).toFixed(1)}% выручки (${money0(revenue)}), допустимо не больше ${(UNRECOGNIZED_SHARE_LIMIT * 100).toFixed(0)}%`
    parts.push(`Не опознано доходов на ${money0(unrec)}: ${size}. Эти суммы не попали ни в одну статью, поэтому выручка, маржа и налог посчитаны не полностью.`)
  }
  if ((totals.qty_sold || 0) === 0 && (revenue > 0 || unrec > 0))
    parts.push('В отчёте есть выручка или неопознанный доход, а проданных штук 0: вероятно, статья выручки не привязана к словарю. Себестоимость посчитана как 0 ₽, маржа завышена.')
  return parts.length ? `Итог неверный: расчёт неполный. ${parts.join(' ')}` : null
}

// ---------- расчёт целиком ----------

/** Отчёт «по закрывающим документам» (как MP Hub): пересчёт стоимости услуг разложен по статьям, проценты — от суммы
 *  реализации (в закрывающих документах предельной цены нет). */
export interface PnlClosing {
  charges: Map<string, Charge>
  unknown: UnknownCharge[]
  totals: PnlTotals
  table: SkuTable
  /** Сумма реализации: «Продажи» → «Сумма реализации» / «Выручка». */
  realization: number
}

export interface PnlReport {
  charges: Map<string, Charge>
  unknown: UnknownCharge[]
  pairs: ChargePair[]
  totalCheck: number
  recalc: RecalcInfo
  totals: PnlTotals
  table: SkuTable
  cfg: PnlConfig
  incomplete: string | null
  closing: PnlClosing
}

/** Пара начислений пересчёта во вкладке «Начисления»: своя статья, не из словаря. */
export const RECALC_SECTION = '__service_recalc__'

/** Пересчёт стоимости услуг у каждого товара = разница маржи «по закрывающим документам» и «как в кабинете». */
function withRecalc(table: SkuTable, closing: SkuTable, recalc: number): SkuTable {
  const closingMargin = new Map(closing.rows.map((r) => [r.sku, r.margin]))
  const rows = table.rows.map((r) => {
    const m = closingMargin.get(r.sku)
    const share = m === undefined ? 0 : m - r.margin
    return { ...r, recalc: share, margin: r.margin + share }
  })
  return { ...table, rows, cab_recalc: recalc - pySum(rows.map((r) => r.recalc)), tot_recalc: recalc, tot_margin: table.tot_margin + recalc }
}

/**
 * Финотчёт. Основной — статьи как в кабинете Ozon («Экономика магазина»), «Пересчёт стоимости услуг» отдельной строкой:
 * уменьшает расходы маркетплейса, маржа та же, что при раскладке. closing — как MP Hub и закрывающие документы:
 * пересчёт разложен по услугам, проценты от суммы реализации.
 */
export function calculatePnl(rows: EngineRow[], cfg: PnlConfig): PnlReport {
  const spread = spreadServiceRecalc(rows)
  const realization = pyRound2(pySum(rows.filter((r) => r.group === LIMIT_SALE[0] && LIMIT_SALE[1].has(r.type)).map((r) => r.amount || 0)))
  const c = aggregateRows(spread.rows, cfg.sections)
  const closingTotals = computeTotals(c.charges, cfg, { pctBase: realization })
  const closing: PnlClosing = { charges: c.charges, unknown: c.unknown, totals: closingTotals, table: skuTable(c.charges, cfg, closingTotals), realization }

  const recalcRows = rows.filter((r) => isRecalcType(r.type))
  const recalc = pyRound2(pySum(recalcRows.map((r) => r.amount || 0)))
  const { charges, unknown, totalCheck, pairs } = aggregateRows(rows.filter((r) => !isRecalcType(r.type)), cfg.sections)
  const groups = new Map<string, ChargePair>()
  for (const r of recalcRows) {
    const pair = groups.get(r.group) ?? { group: r.group, type: r.type || RECALC_TYPE, section: RECALC_SECTION, sub: null, count: 0, amount: 0 }
    pair.count += 1
    pair.amount += r.amount || 0
    groups.set(r.group, pair)
  }
  pairs.push(...groups.values())
  const totals = computeTotals(charges, cfg, { recalc })
  const table = withRecalc(skuTable(charges, cfg, totals), closing.table, recalc)
  return { charges, unknown, pairs, totalCheck: pyRound2(totalCheck + recalc), recalc: spread.info, totals, table, cfg, incomplete: incompleteText(totals), closing }
}
