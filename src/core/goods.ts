// Товары магазина из раздела «Товары» кабинета (артикул, SKU, название, цена) и ввод себестоимости: вставка из Excel
// и файл-шаблон. Себестоимость хранится по артикулу, в копейках.

export interface ProductInfo {
  offer_id: string
  item_id: string
  name: string
  skus: string[]
  /** Цена товара в кабинете, копейки. */
  price_kop: number
  archived: boolean
  /** «Готов к продаже», «Не продаётся»… */
  state: string
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())

/** Цена кабинета {units:'2000', nanos:0} -> копейки. */
function moneyKop(v: unknown): number {
  if (!isObj(v)) return 0
  const kop = Number(v.units ?? 0) * 100 + Math.round(Number(v.nanos ?? 0) / 1e7)
  return Number.isFinite(kop) ? kop : 0
}

/** Ответ списка товаров -> товары. Товар без артикула пропускается (себестоимость привязана к артикулу). */
export function parseProducts(products: unknown[]): ProductInfo[] {
  const out = new Map<string, ProductInfo>()
  for (const raw of products) {
    if (!isObj(raw)) continue
    const item = isObj(raw.part_item) ? raw.part_item : {}
    const offer = str(item.offer_id)
    if (!offer) continue
    const sources = isObj(raw.part_sources) && Array.isArray(raw.part_sources.sources) ? raw.part_sources.sources : []
    const skus = [...new Set(sources.map((s) => (isObj(s) ? str(s.sku) : '')).filter((s) => s && s !== '0'))]
    const price = isObj(raw.part_price) ? raw.part_price : {}
    const status = isObj(raw.part_status) && isObj(raw.part_status.texts) ? raw.part_status.texts : {}
    const archive = isObj(raw.part_archive) ? raw.part_archive : {}
    out.set(offer, {
      offer_id: offer,
      item_id: str(raw.item_id),
      name: str(item.name),
      skus,
      price_kop: moneyKop(price.price),
      archived: Boolean(archive.is_archived || item.is_archived),
      state: str(status.state_name),
    })
  }
  return [...out.values()]
}

/** «1 234,50», «1234.5 ₽» -> копейки; пусто или не число — null. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/[\s  ₽]|руб\.?/gi, '').replace(',', '.')
  if (!clean || !/^-?\d+(\.\d+)?$/.test(clean)) return null
  const kop = Math.round(Number(clean) * 100)
  return Number.isFinite(kop) && kop >= 0 ? kop : null
}

export interface CostImport {
  /** Что записать: артикул и себестоимость в копейках. */
  matched: { offer_id: string; cost_kop: number }[]
  /** Строки, где артикул или SKU не нашёлся среди товаров магазина. */
  unknown: string[]
  /** Строки, где себестоимость не число. */
  bad: string[]
}

/**
 * Таблица (строки из ячеек) -> себестоимость по артикулам. Товар ищется по первой ячейке (артикул, если нет — SKU),
 * себестоимость — колонка с заголовком «Себестоимость», а без заголовка — последняя непустая ячейка строки.
 * Пустая себестоимость пропускается молча (шаблон заполнен не до конца — это не ошибка).
 */
export function matchCosts(table: string[][], products: Pick<ProductInfo, 'offer_id' | 'skus'>[]): CostImport {
  const byOffer = new Map(products.map((p) => [p.offer_id, p.offer_id]))
  const bySku = new Map(products.flatMap((p) => p.skus.map((s) => [s, p.offer_id] as const)))
  const rows = table.map((r) => r.map((c) => str(c))).filter((r) => r.some(Boolean))
  let costColumn = -1
  let skuColumn = -1
  if (rows.length && rows[0].some((c) => /себестоим/i.test(c))) {
    const head = rows.shift()!
    costColumn = head.findIndex((c) => /себестоим/i.test(c))
    skuColumn = head.findIndex((c) => /^sku$/i.test(c))
  }
  const result: CostImport = { matched: [], unknown: [], bad: [] }
  const seen = new Map<string, number>()
  for (const row of rows) {
    const key = row[0]
    const filled = row.map((c, i) => [c, i] as const).filter(([c, i]) => c && i > 0)
    const cell = costColumn >= 0 ? (row[costColumn] ?? '') : filled.length ? filled[filled.length - 1][0] : ''
    if (!key || !cell) continue
    const offer = byOffer.get(key) ?? bySku.get(key) ?? (skuColumn > 0 ? bySku.get(row[skuColumn] ?? '') : undefined)
    if (!offer) {
      result.unknown.push(key)
      continue
    }
    const kop = parseMoney(cell)
    if (kop === null) {
      result.bad.push(`${key}: «${cell}»`)
      continue
    }
    seen.set(offer, kop)
  }
  result.matched = [...seen].map(([offer_id, cost_kop]) => ({ offer_id, cost_kop }))
  return result
}

/** Текст, вставленный из Excel (ячейки через табуляцию) или из CSV (через «;»), -> таблица. */
export function pasteToTable(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => (line.includes('\t') ? line.split('\t') : line.split(';')))
}
