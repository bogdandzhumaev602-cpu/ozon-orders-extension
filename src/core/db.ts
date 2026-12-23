// Хранилище расширения: IndexedDB браузера (только на этом компьютере, в профиле браузера). Общее для фоновой части
// (записывает при обновлении) и страницы (читает). Перенос таблиц модуля MP Hub: магазины, отправления, расход, итоги.
// Куки, токены и личные данные покупателей сюда не попадают никогда.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { dayList } from './dates'
import type { ChargeRow } from './pnl'
import type { ProductInfo } from './goods'
import type { StoredPosting } from './summary'
import type { OrderLine, StockItem, WarehouseItem } from './supplyHub'
import type { RunRecord, ShopRecord } from './views'

export const DB_NAME = 'orders-drr'
const RUNS_KEEP = 40 // итогов обновлений на магазин

interface SpendRecord {
  company_id: string
  day: string
  spend_kop: number
  updated_at: string
}

/** Артикул -> SKU по заказам FBO магазина (у FBS в ответе нет SKU). */
interface CatalogRecord {
  company_id: string
  offer_id: string
  skus: string[]
}

/** Товар магазина из раздела «Товары» кабинета. */
export interface ProductRecord extends ProductInfo {
  company_id: string
  updated_at: string
}

/** Себестоимость единицы товара: вводит пользователь, хранится отдельно от списка товаров (не стирается при его обновлении). */
export interface CostRecord {
  company_id: string
  offer_id: string
  cost_kop: number
  updated_at: string
}

/** «Отчёт по начислениям» магазина за календарный месяц — строками, в порядке файла. */
export interface FinMonthRecord {
  company_id: string
  /** «ГГГГ-ММ». */
  month: string
  loaded_at: string
  /** По какой день месяца прочитано: конец месяца — месяц закрыт и больше не перечитывается сам. */
  through: string
  rows: ChargeRow[]
  /** SKU -> [артикул, название]. */
  items: Record<string, [string, string]>
  /** Версия разбора, которой записан месяц (нет — первая): записанное старой версией перечитывается. */
  v?: number
}

/** Данные расчёта поставки магазина: остатки по кластерам из «Управления остатками» и заказы за выбранный период.
 *  Заказы лежат здесь, отдельно от раздела «Заказы»: расчёт поставки его данные не читает и не меняет. */
export interface PlanRecord {
  company_id: string
  /** Когда прочитан отчёт «Управление остатками»; пусто — ещё не читался. */
  loaded_at: string
  /** Версия записи: 3 — отчёты Ozon, как в MP Hub. Прежние записи (ответы раздела по товарам) не читаются. */
  v?: number
  /** Лист «Товары» отчёта «Управление остатками». */
  items: StockItem[]
  /** Лист «Товар-склад»: остатки по кластерам и складам. */
  wh: WarehouseItem[]
  /** Заказы из отчёта «Заказы» за дни [from, to] (одинаковые строки сложены), когда прочитаны и что прочитать не удалось. */
  orders?: { from: string; to: string; fbs: boolean; loaded_at: string; note?: string; lines: OrderLine[] }
}

interface PrefRecord {
  company_id: string
  name: string
  value: unknown
}

interface Schema extends DBSchema {
  shops: { key: string; value: ShopRecord }
  postings: {
    key: [string, string, string, string]
    value: StoredPosting
    indexes: { by_day: [string, string]; by_number: [string, string] }
  }
  spend: { key: [string, string]; value: SpendRecord }
  runs: { key: number; value: RunRecord; indexes: { by_company: string } }
  catalog: { key: [string, string]; value: CatalogRecord }
  products: { key: [string, string]; value: ProductRecord }
  costs: { key: [string, string]; value: CostRecord }
  fin: { key: [string, string]; value: FinMonthRecord }
  plan: { key: string; value: PlanRecord }
  prefs: { key: [string, string]; value: PrefRecord }
}

export type Db = IDBPDatabase<Schema>

const SHOP_STORES = ['postings', 'spend', 'catalog', 'products', 'costs', 'fin', 'prefs'] as const

let opened: Promise<Db> | null = null

export function db(): Promise<Db> {
  opened ??= openDB<Schema>(DB_NAME, 2, {
    upgrade(base, oldVersion) {
      if (oldVersion < 1) {
        base.createObjectStore('shops', { keyPath: 'company_id' })
        const postings = base.createObjectStore('postings', { keyPath: ['company_id', 'posting_number', 'sku', 'offer_id'] })
        postings.createIndex('by_day', ['company_id', 'order_day'])
        postings.createIndex('by_number', ['company_id', 'posting_number'])
        base.createObjectStore('spend', { keyPath: ['company_id', 'day'] })
        const runs = base.createObjectStore('runs', { keyPath: 'id', autoIncrement: true })
        runs.createIndex('by_company', 'company_id')
        base.createObjectStore('catalog', { keyPath: ['company_id', 'offer_id'] })
      }
      if (oldVersion < 2) {
        base.createObjectStore('products', { keyPath: ['company_id', 'offer_id'] })
        base.createObjectStore('costs', { keyPath: ['company_id', 'offer_id'] })
        base.createObjectStore('fin', { keyPath: ['company_id', 'month'] })
        base.createObjectStore('plan', { keyPath: 'company_id' })
        base.createObjectStore('prefs', { keyPath: ['company_id', 'name'] })
      }
    },
  })
  return opened
}

/** Для проверок: забыть открытую базу (новая fake-indexeddb на каждый тест). */
export function resetDbForTests(): void {
  opened = null
}

const nowIso = () => new Date().toISOString()

// ---------- магазины ----------

export async function listShops(): Promise<ShopRecord[]> {
  const shops = await (await db()).getAll('shops')
  return shops.sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at))
}

/** Включённые магазины: только они обновляются и показываются. */
export async function activeShops(): Promise<ShopRecord[]> {
  return (await listShops()).filter((s) => s.enabled)
}

/** Магазин, открытый в кабинете, -> запись магазина: новый добавляется в конец (включённым), у прежнего обновляется
 * название. Магазины появляются только те, которые пользователь сам открывал в кабинете. */
export async function ensureShop(company: { id: string; name: string }): Promise<ShopRecord> {
  const tx = (await db()).transaction('shops', 'readwrite')
  const all = await tx.store.getAll()
  const have = all.find((s) => s.company_id === company.id)
  const shop: ShopRecord = have
    ? { ...have, name: company.name || have.name, reachable: true }
    : { company_id: company.id, name: company.name, enabled: true, reachable: true, data_since: null, position: Math.max(-1, ...all.map((s) => s.position)) + 1, created_at: nowIso() }
  await tx.store.put(shop)
  await tx.done
  return shop
}

export async function setShopEnabled(companyId: string, enabled: boolean): Promise<void> {
  const base = await db()
  const shop = await base.get('shops', companyId)
  if (shop) await base.put('shops', { ...shop, enabled })
}

export async function reorderShops(ids: string[]): Promise<void> {
  const tx = (await db()).transaction('shops', 'readwrite')
  for (const [position, id] of ids.entries()) {
    const shop = await tx.store.get(id)
    if (shop) await tx.store.put({ ...shop, position })
  }
  await tx.done
}

/** Удалить магазин вместе со всеми его данными (отправления, расход, итоги, справочник). */
export async function deleteShop(companyId: string): Promise<void> {
  const base = await db()
  const tx = base.transaction(['shops', 'runs', 'plan', ...SHOP_STORES], 'readwrite')
  for (const name of SHOP_STORES) await tx.objectStore(name).delete(shopRange(companyId))
  const runs = tx.objectStore('runs').index('by_company')
  for (let cursor = await runs.openCursor(companyId); cursor; cursor = await cursor.continue()) await cursor.delete()
  await tx.objectStore('plan').delete(companyId)
  await tx.objectStore('shops').delete(companyId)
  await tx.done
}

/** Удалить все данные расширения. */
export async function clearAll(): Promise<void> {
  const base = await db()
  const names = ['shops', 'runs', 'plan', ...SHOP_STORES] as const
  const tx = base.transaction(names, 'readwrite')
  await Promise.all(names.map((name) => tx.objectStore(name).clear()))
  await tx.done
}

// ---------- копия данных: перенос в другое расширение, браузер или на другой компьютер ----------

const ALL_STORES = ['shops', 'postings', 'spend', 'runs', 'catalog', 'products', 'costs', 'fin', 'plan', 'prefs'] as const
type StoreName = (typeof ALL_STORES)[number]

/** Файл копии: все таблицы расширения как есть и настройки обновления. */
export interface Backup {
  format: 'ozon-hub-backup'
  v: 1
  exported_at: string
  stores: Partial<Record<StoreName, unknown[]>>
  settings?: unknown
}

export async function exportData(settings?: unknown): Promise<Backup> {
  const base = await db()
  const stores: Partial<Record<StoreName, unknown[]>> = {}
  for (const name of ALL_STORES) stores[name] = await base.getAll(name)
  return { format: 'ozon-hub-backup', v: 1, exported_at: nowIso(), stores, ...(settings === undefined ? {} : { settings }) }
}

/** Текст файла -> копия; не тот файл — понятная ошибка. */
export function parseBackup(text: string): Backup {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('Это не файл копии данных: выберите файл, сохранённый кнопкой «Сохранить копию».')
  }
  const b = raw as Partial<Backup>
  if (!b || b.format !== 'ozon-hub-backup' || typeof b.stores !== 'object' || b.stores === null) throw new Error('Это не файл копии данных: выберите файл, сохранённый кнопкой «Сохранить копию».')
  for (const [name, rows] of Object.entries(b.stores)) if (!(ALL_STORES as readonly string[]).includes(name) || !Array.isArray(rows)) throw new Error(`Файл копии повреждён: непонятная таблица «${name}».`)
  return b as Backup
}

/** Заменить все данные расширения данными из копии (одной транзакцией: или всё, или ничего). Сколько записей в таблицах. */
export async function importData(backup: Backup): Promise<Record<StoreName, number>> {
  const base = await db()
  const tx = base.transaction(ALL_STORES, 'readwrite')
  const ops: Promise<unknown>[] = []
  const counts = {} as Record<StoreName, number>
  for (const name of ALL_STORES) {
    const store = tx.objectStore(name)
    const rows = backup.stores[name] ?? []
    ops.push(store.clear())
    for (const row of rows) ops.push(store.put(row as never))
    counts[name] = rows.length
  }
  await Promise.all([...ops, tx.done])
  return counts
}

/** Все записи магазина в хранилище с ключом [магазин, …]. */
const shopRange = (companyId: string) => IDBKeyRange.bound([companyId], [companyId, []])

// ---------- товары и себестоимость ----------

/** Список товаров магазина заменяется целиком (товар, которого больше нет в кабинете, уходит). Себестоимость не трогается. */
export async function putProducts(companyId: string, products: ProductInfo[]): Promise<void> {
  const tx = (await db()).transaction('products', 'readwrite')
  await tx.store.delete(shopRange(companyId))
  const updated = nowIso()
  for (const p of products) await tx.store.put({ ...p, company_id: companyId, updated_at: updated })
  await tx.done
}

export async function listProducts(companyId: string): Promise<ProductRecord[]> {
  return (await db()).getAll('products', shopRange(companyId))
}

/** Себестоимость по артикулам магазина, копейки. */
export async function costMap(companyId: string): Promise<Map<string, number>> {
  const items = await (await db()).getAll('costs', shopRange(companyId))
  return new Map(items.map((c) => [c.offer_id, c.cost_kop]))
}

/** Записать себестоимость по артикулам; null — убрать. */
export async function putCosts(companyId: string, entries: { offer_id: string; cost_kop: number | null }[]): Promise<void> {
  const tx = (await db()).transaction('costs', 'readwrite')
  const updated = nowIso()
  for (const e of entries) {
    if (e.cost_kop === null) await tx.store.delete([companyId, e.offer_id])
    else await tx.store.put({ company_id: companyId, offer_id: e.offer_id, cost_kop: e.cost_kop, updated_at: updated })
  }
  await tx.done
}

// ---------- финансы ----------

export async function putFinMonth(record: FinMonthRecord): Promise<void> {
  await (await db()).put('fin', record)
}

export async function finMonths(companyId: string, months: string[]): Promise<FinMonthRecord[]> {
  const base = await db()
  const found = await Promise.all(months.map((m) => base.get('fin', [companyId, m])))
  return found.filter((r): r is FinMonthRecord => Boolean(r))
}

/** Все товары, встречавшиеся в загруженных начислениях магазина: SKU -> [артикул, название]. */
export async function finItems(companyId: string): Promise<Record<string, [string, string]>> {
  const months = await (await db()).getAll('fin', shopRange(companyId))
  return Object.assign({}, ...months.map((m) => m.items)) as Record<string, [string, string]>
}

// ---------- поставки ----------

export async function putPlan(record: PlanRecord): Promise<void> {
  await (await db()).put('plan', record)
}

export async function getPlan(companyId: string): Promise<PlanRecord | null> {
  return (await (await db()).get('plan', companyId)) ?? null
}

// ---------- настройки магазина (налог, кластеры поставки) ----------

export async function getPref<T>(companyId: string, name: string, fallback: T): Promise<T> {
  const found = await (await db()).get('prefs', [companyId, name])
  return found ? (found.value as T) : fallback
}

export async function setPref(companyId: string, name: string, value: unknown): Promise<void> {
  await (await db()).put('prefs', { company_id: companyId, name, value })
}

// ---------- отправления ----------

/** Строки магазина за дни [first, last] по индексу «магазин + день». */
export async function rowsInRange(companyId: string, first: string, last: string): Promise<StoredPosting[]> {
  return (await db()).getAllFromIndex('postings', 'by_day', IDBKeyRange.bound([companyId, first], [companyId, last]))
}

/** Страница ответа -> база, одной транзакцией: сначала удаляются строки отправлений этой страницы (по номерам), затем
 * записываются новые. Так уходят дубли при смене SKU у FBS и товары, ушедшие из отправления; статусы и цены обновляются. */
export async function replacePostings(companyId: string, rows: Omit<StoredPosting, 'company_id' | 'updated_at'>[], numbers: string[]): Promise<void> {
  const tx = (await db()).transaction(['postings', 'catalog'], 'readwrite')
  const postings = tx.objectStore('postings')
  const byNumber = postings.index('by_number')
  for (const number of new Set([...numbers, ...rows.map((r) => r.posting_number)])) {
    for (let cursor = await byNumber.openCursor(IDBKeyRange.only([companyId, number])); cursor; cursor = await cursor.continue()) await cursor.delete()
  }
  const updated = nowIso()
  const catalog = tx.objectStore('catalog')
  const learned = new Map<string, Set<string>>()
  for (const row of rows) {
    await postings.put({ ...row, company_id: companyId, updated_at: updated })
    if (row.scheme === 'fbo' && row.offer_id && row.sku) {
      if (!learned.has(row.offer_id)) learned.set(row.offer_id, new Set())
      learned.get(row.offer_id)!.add(row.sku)
    }
  }
  for (const [offer, skus] of learned) {
    const have = await catalog.get([companyId, offer])
    const merged = new Set([...(have?.skus ?? []), ...skus])
    if (!have || merged.size !== have.skus.length) await catalog.put({ company_id: companyId, offer_id: offer, skus: [...merged] })
  }
  await tx.done
}

/** Справочник артикул -> SKU магазина (из заказов FBO). Неоднозначно или не найден — пусто. */
export async function skuLookup(companyId: string): Promise<(offer: string) => string> {
  const items = await (await db()).getAll('catalog', IDBKeyRange.bound([companyId], [companyId, []]))
  const map = new Map(items.map((i) => [i.offer_id, i.skus]))
  return (offer) => {
    const skus = map.get(offer) ?? []
    return skus.length === 1 ? skus[0] : ''
  }
}

// ---------- расход ----------

export async function putSpend(companyId: string, days: Record<string, number>): Promise<void> {
  const tx = (await db()).transaction('spend', 'readwrite')
  const updated = nowIso()
  for (const [day, kop] of Object.entries(days)) await tx.store.put({ company_id: companyId, day, spend_kop: kop, updated_at: updated })
  await tx.done
}

export async function spendDays(companyId: string, first: string, last: string): Promise<Record<string, number>> {
  const items = await (await db()).getAll('spend', IDBKeyRange.bound([companyId, first], [companyId, last]))
  return Object.fromEntries(items.map((i) => [i.day, i.spend_kop]))
}

// ---------- итоги обновлений ----------

export async function startRun(companyId: string, periodFrom: string, periodTo: string, at: string = nowIso()): Promise<number> {
  const run: RunRecord = { company_id: companyId, started_at: at, finished_at: null, ok: false, rows: 0, pages: 0, period_from: periodFrom, period_to: periodTo, error: '', schemes: [], ads_denied: false }
  return (await db()).add('runs', run)
}

/** Закрывает итог. У успешного обновления начало его периода входит в data_since магазина (самое раннее). Хранится не
 * больше RUNS_KEEP итогов на магазин, последний успешный не вытесняется серией ошибок. */
export async function finishRun(id: number, result: { ok: boolean; rows: number; pages: number; error: string; schemes: string[]; ads_denied?: boolean }, at: string = nowIso()): Promise<void> {
  const tx = (await db()).transaction(['runs', 'shops'], 'readwrite')
  const runs = tx.objectStore('runs')
  const run = await runs.get(id)
  if (!run) {
    await tx.done
    return
  }
  Object.assign(run, { ...result, error: result.error.slice(0, 2000), ads_denied: Boolean(result.ads_denied), finished_at: at })
  await runs.put(run)
  if (run.ok) {
    const shop = await tx.objectStore('shops').get(run.company_id)
    if (shop && (shop.data_since === null || shop.data_since > run.period_from)) await tx.objectStore('shops').put({ ...shop, data_since: run.period_from })
  }
  const all = (await runs.index('by_company').getAll(run.company_id)).sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
  const keepOk = all.find((r) => r.ok)?.id
  for (const old of all.slice(RUNS_KEEP)) if (old.id !== keepOk && old.id !== undefined) await runs.delete(old.id)
  await tx.done
}

// ---------- какие дни заказов прочитаны ----------

const LOADED = 'orders_days'

/** Когда последний раз прочитан каждый день заказов магазина: день -> момент начала чтения. Дни, прочитанные до появления
 * этой записи, видны по расходу (он пишется на каждый прочитанный день) и по итогам успешных обновлений. */
export async function loadedDays(companyId: string): Promise<Record<string, string>> {
  const base = await db()
  const [marks, spend, runs] = await Promise.all([
    getPref<Record<string, string>>(companyId, LOADED, {}),
    base.getAll('spend', shopRange(companyId)),
    base.getAllFromIndex('runs', 'by_company', companyId),
  ])
  const out: Record<string, string> = {}
  const add = (day: string, at: string) => {
    if (!out[day] || out[day] < at) out[day] = at
  }
  for (const s of spend) add(s.day, s.updated_at)
  for (const r of runs) if (r.ok && r.finished_at) for (const day of dayList(r.period_from, r.period_to)) add(day, r.started_at)
  return { ...out, ...marks }
}

/** Дни [first, last] прочитаны целиком (заказы и расход): отметить их; начало данных магазина сдвигается к самому раннему. */
export async function markDaysLoaded(companyId: string, first: string, last: string, at: string): Promise<void> {
  const tx = (await db()).transaction(['prefs', 'shops'], 'readwrite')
  const prefs = tx.objectStore('prefs')
  const have = ((await prefs.get([companyId, LOADED]))?.value ?? {}) as Record<string, string>
  await prefs.put({ company_id: companyId, name: LOADED, value: { ...have, ...Object.fromEntries(dayList(first, last).map((day) => [day, at])) } })
  const shop = await tx.objectStore('shops').get(companyId)
  if (shop && (shop.data_since === null || shop.data_since > first)) await tx.objectStore('shops').put({ ...shop, data_since: first })
  await tx.done
}

/** Последний успешный и последний любой законченный итог по каждому магазину. */
export async function lastRuns(companyIds: string[]): Promise<Record<string, { ok: RunRecord | null; any: RunRecord | null }>> {
  const index = (await db()).transaction('runs').store.index('by_company')
  const out: Record<string, { ok: RunRecord | null; any: RunRecord | null }> = {}
  for (const id of companyIds) {
    const runs = (await index.getAll(id)).filter((r) => r.finished_at).sort((a, b) => (b.finished_at ?? '').localeCompare(a.finished_at ?? '') || (b.id ?? 0) - (a.id ?? 0))
    out[id] = { ok: runs.find((r) => r.ok) ?? null, any: runs[0] ?? null }
  }
  return out
}
