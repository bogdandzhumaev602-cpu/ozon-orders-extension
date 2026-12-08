// Хранилище расширения: IndexedDB браузера (только на этом компьютере, в профиле браузера). Общее для фоновой части
// (записывает при обновлении) и страницы (читает). Перенос таблиц модуля MP Hub: магазины, отправления, расход, итоги.
// Куки, токены и личные данные покупателей сюда не попадают никогда.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { StoredPosting } from './summary'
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
}

export type Db = IDBPDatabase<Schema>

let opened: Promise<Db> | null = null

export function db(): Promise<Db> {
  opened ??= openDB<Schema>(DB_NAME, 1, {
    upgrade(base) {
      base.createObjectStore('shops', { keyPath: 'company_id' })
      const postings = base.createObjectStore('postings', { keyPath: ['company_id', 'posting_number', 'sku', 'offer_id'] })
      postings.createIndex('by_day', ['company_id', 'order_day'])
      postings.createIndex('by_number', ['company_id', 'posting_number'])
      base.createObjectStore('spend', { keyPath: ['company_id', 'day'] })
      const runs = base.createObjectStore('runs', { keyPath: 'id', autoIncrement: true })
      runs.createIndex('by_company', 'company_id')
      base.createObjectStore('catalog', { keyPath: ['company_id', 'offer_id'] })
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
  const tx = base.transaction(['shops', 'postings', 'spend', 'runs', 'catalog'], 'readwrite')
  const range = <T extends string>(...parts: T[]) => IDBKeyRange.bound([companyId, ...parts], [companyId, ...parts, []])
  await tx.objectStore('postings').delete(range())
  await tx.objectStore('spend').delete(range())
  await tx.objectStore('catalog').delete(range())
  const runs = tx.objectStore('runs').index('by_company')
  for (let cursor = await runs.openCursor(companyId); cursor; cursor = await cursor.continue()) await cursor.delete()
  await tx.objectStore('shops').delete(companyId)
  await tx.done
}

/** Удалить все данные расширения. */
export async function clearAll(): Promise<void> {
  const base = await db()
  const tx = base.transaction(['shops', 'postings', 'spend', 'runs', 'catalog'], 'readwrite')
  await Promise.all([tx.objectStore('shops').clear(), tx.objectStore('postings').clear(), tx.objectStore('spend').clear(), tx.objectStore('runs').clear(), tx.objectStore('catalog').clear()])
  await tx.done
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

/** Уже известная валюта покупателя отправлений (чтобы не спрашивать кабинет повторно при каждом обновлении). */
export async function knownCurrencies(companyId: string, numbers: string[]): Promise<Record<string, string>> {
  const index = (await db()).transaction('postings').store.index('by_number')
  const out: Record<string, string> = {}
  for (const number of numbers) {
    const row = await index.get(IDBKeyRange.only([companyId, number]))
    if (row?.buyer_currency) out[number] = row.buyer_currency
  }
  return out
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
