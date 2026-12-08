// Ответы для экрана расширения: те же формы, что отдавал сервер MP Hub (routes.py), только читаются они прямо из
// IndexedDB на странице расширения. Только чтение базы; кабинет экран не трогает никогда.
import { activeShops, lastRuns, listShops, rowsInRange, spendDays } from './db'
import { previousPeriod } from './spend'
import { postingsPage, skusPage, statusOptions, filterPostings, statusLabel, type PageQuery, type PostingView, type SkuRow } from './summary'
import { buildDays, buildOverview, checkPeriod, overviewRange, snapshot, type DaysResponse, type Overview, type ShopRecord, type Snapshot } from './views'

/** Снимок: момент последнего успешного обновления магазинов и первый день их данных. По умолчанию — включённые
 * магазины («Все магазины»); для окна расширения — один магазин. */
export async function currentSnapshot(now: number = Date.now(), only?: ShopRecord[]): Promise<Snapshot> {
  const shops = only ?? (await activeShops())
  const runs = await lastRuns(shops.map((s) => s.company_id))
  const finished = Object.values(runs).map((r) => r.ok?.finished_at).filter((v): v is string => Boolean(v))
  const latest = finished.length ? Math.max(...finished.map((v) => Date.parse(v))) : null
  const since = shops.map((s) => s.data_since).filter((v): v is string => Boolean(v)).sort()
  return snapshot(latest, since[0] ?? null, now)
}

export interface ShopInfo extends ShopRecord {
  updated_at: string | null
  last_error: string
}

export interface ShopsResponse {
  items: ShopInfo[]
  snapshot: Snapshot
}

export async function getShops(now: number = Date.now()): Promise<ShopsResponse> {
  const shops = await listShops()
  const runs = await lastRuns(shops.map((s) => s.company_id))
  const items = shops.map((s) => {
    const r = runs[s.company_id]
    return { ...s, updated_at: r?.ok?.finished_at ?? null, last_error: r?.any && (!r.any.ok || r.any.error) ? r.any.error : '' }
  })
  return { items, snapshot: await currentSnapshot(now) }
}

/** «Все магазины»: без периода — «Сейчас» (день последнего сбора). */
export async function getOverview(period?: { from: string; to: string }, now: number = Date.now()): Promise<Overview & { any_shops: boolean }> {
  const snap = await currentSnapshot(now)
  const first = period?.from ?? snap.day
  const last = period?.to ?? snap.day
  checkPeriod(first, last)
  const [rangeFirst, rangeLast] = overviewRange(first, last)
  const shops = await activeShops()
  const runs = await lastRuns(shops.map((s) => s.company_id))
  // «сейчас» для сравнения до того же времени суток — момент снимка (данные собраны на него), а не часы компьютера
  const moment = Date.parse(snap.at)
  const data = await Promise.all(
    shops.map(async (shop) => ({
      shop,
      rows: await rowsInRange(shop.company_id, rangeFirst, rangeLast),
      spendDays: await spendDays(shop.company_id, first, last),
      runs: runs[shop.company_id] ?? { ok: null, any: null },
    })),
  )
  const all = await listShops()
  return { ...buildOverview(data, first, last, snap, moment), any_shops: all.length > 0 }
}

async function findShop(companyId: string): Promise<ShopRecord> {
  const shop = (await listShops()).find((s) => s.company_id === companyId)
  if (!shop) throw new Error('Магазин не найден: откройте его в кабинете Ozon и обновите данные в окне расширения.')
  return shop
}

async function shopData(companyId: string, first: string, last: string) {
  const shop = await findShop(companyId)
  const [prevFirst] = previousPeriod(first, last)
  const runs = (await lastRuns([companyId]))[companyId]
  return { shop, rows: await rowsInRange(companyId, prevFirst, last), spendDays: await spendDays(companyId, first, last), runs }
}

/** Окно расширения: один магазин (открытый в кабинете) за период; без периода — «Сейчас» (день его последнего сбора).
 * Магазина ещё нет в базе — null (окно предложит обновить). */
export async function getShopOverview(companyId: string, period?: { from: string; to: string }, now: number = Date.now()): Promise<Overview | null> {
  const shop = (await listShops()).find((s) => s.company_id === companyId)
  if (!shop) return null
  const snap = await currentSnapshot(now, [shop])
  const first = period?.from ?? snap.day
  const last = period?.to ?? snap.day
  checkPeriod(first, last)
  const [rangeFirst, rangeLast] = overviewRange(first, last)
  const runs = (await lastRuns([companyId]))[companyId] ?? { ok: null, any: null }
  const data = [{ shop, rows: await rowsInRange(companyId, rangeFirst, rangeLast), spendDays: await spendDays(companyId, first, last), runs }]
  return buildOverview(data, first, last, snap, Date.parse(snap.at))
}

export async function getDays(companyId: string, first: string, last: string, now: number = Date.now()): Promise<DaysResponse> {
  checkPeriod(first, last)
  const snap = await currentSnapshot(now, [await findShop(companyId)])
  return buildDays(await shopData(companyId, first, last), first, last, Date.parse(snap.at))
}

export interface Paged<T> {
  items: T[]
  total: number
  offset: number
  limit: number
}

export async function getSkus(companyId: string, first: string, last: string, query: PageQuery & { net?: boolean }): Promise<Paged<SkuRow>> {
  checkPeriod(first, last)
  const page = skusPage(await rowsInRange(companyId, first, last), query)
  return { ...page, offset: query.offset ?? 0, limit: query.limit ?? 50 }
}

export async function getPostings(companyId: string, first: string, last: string, query: PageQuery & { status?: string; scheme?: string }): Promise<Paged<PostingView> & { statuses: { value: string; label: string }[] }> {
  checkPeriod(first, last)
  const rows = await rowsInRange(companyId, first, last)
  return { ...postingsPage(rows, query), offset: query.offset ?? 0, limit: query.limit ?? 50, statuses: statusOptions(rows) }
}

/** Отправления периода таблицей CSV (точка с запятой, BOM — открывается в Excel). */
export async function postingsCsv(companyId: string, first: string, last: string): Promise<string> {
  checkPeriod(first, last)
  const rows = filterPostings(await rowsInRange(companyId, first, last)).sort((a, b) => a.order_day.localeCompare(b.order_day) || a.posting_number.localeCompare(b.posting_number))
  const money = (kop: number) => (kop / 100).toFixed(2).replace('.', ',')
  const cell = (v: string | number) => {
    const text = String(v)
    return /[;"\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const head = ['День', 'Отправление', 'Заказ', 'Схема', 'Статус', 'Артикул', 'SKU', 'Шт', 'Предельная за шт, ₽', 'Реализация за шт, ₽', 'Предельная сумма, ₽', 'Реализация сумма, ₽', 'Откуда', 'Куда']
  const lines = rows.map((r) =>
    [r.order_day, r.posting_number, r.order_number, r.scheme.toUpperCase(), statusLabel(r.status), r.offer_id, r.sku, r.qty, money(r.price_limit_kop), money(r.price_sold_kop), money(r.amount_limit_kop), money(r.amount_sold_kop), r.cluster_from, r.cluster_to].map(cell).join(';'),
  )
  return `﻿${[head.join(';'), ...lines].join('\r\n')}\r\n`
}
