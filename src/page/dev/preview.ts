// Стенд для разработчика (не входит в сборку расширения): окно и страница расширения в обычном браузере с подменой chrome.*
// и выдуманными данными двух магазинов. Запуск: npx vite; /dev/preview.html — страница расширения,
// /dev/preview.html?popup — окно расширения (как будто открыт кабинет магазина «Север»),
// /dev/preview.html?nocabinet — как будто кабинет Ozon не открыт. Настоящий Ozon здесь не используется.
import type { OrderLine, StockItem, WarehouseItem } from '../../core/supply'

type Listener = (changes: Record<string, { newValue: unknown }>, area: string) => void
type Message = { type: string; what?: string; companyId?: string; months?: string[]; from?: string; to?: string; fbs?: boolean }
const memory: Record<string, unknown> = {}
const listeners: Listener[] = []
const noCabinet = location.search.includes('nocabinet')
const SHOPS = [
  { id: '100', name: 'Север', scale: 1 },
  { id: '200', name: 'Юг', scale: 0.6 },
]
const NAMES = ['Полка настенная дуб', 'Органайзер для кухни', 'Крючки самоклеящиеся 10 шт', 'Коврик придверный', 'Вешалка напольная', 'Корзина для белья', 'Подставка под ноутбук', 'Набор контейнеров', 'Сушилка для посуды', 'Зеркало круглое 50 см', 'Лампа настольная', 'Ящик для хранения', 'Держатель для полотенец', 'Плед флисовый']
const CLUSTERS: [string, string, number][] = [
  ['4039', 'Москва, МО и Дальние регионы', 10],
  ['4007', 'Санкт-Петербург и СЗО', 5],
  ['4041', 'Казань', 3],
  ['4066', 'Екатеринбург', 3],
  ['4067', 'Новосибирск', 2],
  ['4065', 'Краснодар', 2],
  ['4001', 'Беларусь', 1],
  ['4002', 'Дальний Восток', 1],
]

const local = {
  get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in memory).map((k) => [k, memory[k]])),
  set: async (values: Record<string, unknown>) => {
    Object.assign(memory, values)
    listeners.forEach((l) => l(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { newValue: v }])), 'local'))
  },
}
const bump = () => local.set({ dataVersion: Number(memory.dataVersion ?? 0) + 1 })
const setJob = (key: string, patch: Record<string, unknown>) => local.set({ jobs: { ...((memory.jobs as Record<string, unknown>) ?? {}), [key]: { running: false, text: '', outcome: '', error: '', finishedAt: null, ...patch } } })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const product = (i: number) => ({ offer_id: `ART-${String(i + 1).padStart(2, '0')}`, sku: String(1000 + i), name: NAMES[i % NAMES.length], price: 60_000 + ((i * 37_130) % 240_000) })

async function seedGoods(company: string) {
  const db = await import('../../core/db')
  await db.putProducts(
    company,
    NAMES.map((_, i) => {
      const p = product(i)
      return { offer_id: p.offer_id, item_id: `i${p.sku}`, name: p.name, skus: [p.sku], price_kop: p.price, archived: i === 13, state: i === 13 ? 'В архиве' : 'Готов к продаже' }
    }),
  )
}

async function seedFinance(company: string, scale: number, months: string[]) {
  const db = await import('../../core/db')
  const { mskToday } = await import('../../core/dates')
  const { FIN_PARSER, monthBounds } = await import('../../core/finance')
  type Row = [string, string, string, string, number, number, number]
  const today = mskToday()
  const SM = 'Услуги маркетплейса и штрафы'
  for (const month of months) {
    const { first, last } = monthBounds(month)
    if (first > today) continue
    const through = last < today ? last : today
    // строки как в «Отчёте по начислениям»: день, группа услуг, тип начисления, SKU, штук, копейки, предельная цена в копейках
    const rows: Row[] = []
    const items: Record<string, [string, string]> = {}
    const kop = (rub: number) => Math.round(rub * 100)
    const december = month >= '2026-12'
    for (let d = 1; d <= Number(through.slice(8, 10)); d++) {
      const day = `${month}-${String(d).padStart(2, '0')}`
      for (let i = 0; i < 13; i++) {
        const p = product(i)
        const qty = Math.round((((i * 7 + d * 3) % 5) + (i < 4 ? 2 : 0)) * scale)
        if (!qty) continue
        items[p.sku] = [p.offer_id, p.name]
        const limit = p.price / 100
        // с декабря 2026 Ozon не начисляет баллы за скидки: выручка в начислениях меньше предельной цены
        const paid = limit * (december ? 0.74 : 0.78)
        rows.push([day, 'Продажи', 'Сумма реализации', p.sku, qty, kop(paid * qty), kop(limit)])
        if (!december) rows.push([day, 'Продажи', 'Баллы за скидки', p.sku, 0, kop(limit * 0.2 * qty), kop(limit)])
        rows.push([day, 'Продажи', 'Программы партнёров', p.sku, 0, kop(limit * 0.01 * qty), kop(limit)])
        rows.push([day, SM, 'Вознаграждение за продажу', p.sku, qty, kop(-limit * qty * 0.21), kop(limit)])
        rows.push([day, SM, 'Логистика', p.sku, qty, kop(-92 * qty), kop(limit)])
        rows.push([day, 'Услуги партнёров', 'Эквайринг', p.sku, qty, kop(-paid * qty * 0.012), kop(limit)])
        rows.push([day, 'Услуги партнёров', 'Доставка до места выдачи', p.sku, qty, kop(-31 * qty), kop(limit)])
        if (december) rows.push([day, SM, 'Пересчёт стоимости услуг', p.sku, qty, kop(limit * qty * 0.04), kop(limit)])
        if ((i + d) % 9 === 0) {
          rows.push([day, 'Возвраты', 'Возврат суммы реализации', p.sku, 1, kop(-paid), kop(limit)])
          rows.push([day, SM, 'Возврат вознаграждения', p.sku, 1, kop(limit * 0.21), kop(limit)])
          rows.push([day, 'Возвраты', 'Обратная логистика', p.sku, 1, kop(-75), kop(limit)])
        }
        if (i < 5) rows.push([day, SM, 'Продвижение с оплатой за заказ', p.sku, qty, kop(-paid * qty * 0.06), kop(limit)])
      }
      rows.push([day, SM, 'Оплата за клик', '', 0, kop(-2600 * scale), 0])
      rows.push([day, SM, 'Размещение на складе', '', 0, kop(-410 * scale), 0])
      if (d % 10 === 0) rows.push([day, SM, 'Кросс-докинг', '', 0, kop(-1800 * scale), 0])
      if (d === 12) rows.push([day, 'Компенсации и декомпенсации', 'Потеря по вине Ozon на складе', product(2).sku, 1, kop(product(2).price / 100), 0])
      if (d === 7) rows.push([day, SM, 'Экологический сбор 2027', '', 0, kop(-350), 0])
    }
    await db.putFinMonth({ company_id: company, month, loaded_at: new Date().toISOString(), through, rows, items, v: FIN_PARSER })
  }
}

/** Кластер доставки выдуманного заказа: чаще — крупные кластеры. */
const CLUSTER_PICK = CLUSTERS.flatMap(([, name, weight]) => Array.from({ length: weight }, () => name))

/** Выдуманные заказы одного дня; ago — сколько дней назад. Номера зависят только от дня: повторная запись ничего не двоит. */
function fakeOrders(day: string, ago: number, scale: number, moment: (day: string, hour?: number, minute?: number) => number) {
  const rows = []
  const count = Math.round((20 + ((ago * 7) % 9)) * scale)
  for (let i = 0; i < count; i++) {
    const price = 90000 + ((i * 3713) % 120000)
    const qty = 1 + (i % 3 === 0 ? 1 : 0)
    const at = new Date(moment(day, 8 + (i % 14), (i * 7) % 60)).toISOString()
    const number = `${day.slice(2).replaceAll('-', '')}${String(i).padStart(3, '0')}`
    rows.push({
      scheme: (i % 5 === 0 ? 'fbs' : 'fbo') as 'fbo' | 'fbs',
      posting_number: `${number}-${i % 9}`,
      order_number: number,
      status: i % 11 === 0 ? 'cancelled' : ago > 3 ? 'delivered' : 'delivering',
      order_created_at: at,
      in_process_at: at,
      order_day: day,
      cluster_from: CLUSTERS[i % 6 === 0 ? 2 : 0][1],
      cluster_to: CLUSTER_PICK[(i * 7 + ago * 3) % CLUSTER_PICK.length],
      sku: String(1000 + (i % 7)),
      offer_id: product(i % 7).offer_id,
      qty,
      price_limit_kop: price,
      price_sold_kop: Math.round(price * 0.78),
      amount_limit_kop: price * qty,
      amount_sold_kop: Math.round(price * 0.78) * qty,
    })
  }
  return { rows, count }
}

/** «Расчёт поставки»: как будто из кабинета прочитаны отчёты «Заказы» и «Управление остатками». */
async function seedSupply(company: string, scale: number, from: string, to: string, fbs: boolean) {
  const db = await import('../../core/db')
  const { mskToday, shiftDay, mskMoment } = await import('../../core/dates')
  const { packOrders } = await import('../../core/supplyHub')
  const today = mskToday()
  const STATUS: Record<string, string> = { cancelled: 'Отменён', delivered: 'Доставлен', delivering: 'Доставляется' }
  // заказы расчёта поставки — своя копия за весь период; хранилище раздела «Заказы» не трогается
  const lines: OrderLine[] = []
  for (let ago = 0; ago < 400; ago++) {
    const day = shiftDay(today, -ago)
    if (day < from) break
    if (day > to) continue
    for (const r of fakeOrders(day, ago, scale, mskMoment).rows) {
      const fbsRow = r.scheme === 'fbs'
      lines.push({ article: r.offer_id, sku: r.sku, qty: r.qty, day: r.order_day, status: STATUS[r.status] ?? r.status, scheme: fbsRow ? 'FBS' : 'FBO', ship_cluster: fbsRow ? 'Склад продавца' : r.cluster_from || null, warehouse: fbsRow ? 'Склад продавца' : r.cluster_from ? `${r.cluster_from.split(',')[0].toUpperCase()}_РФЦ` : null, dst_cluster: r.cluster_to || null })
    }
  }
  const items: StockItem[] = []
  const wh: WarehouseItem[] = []
  NAMES.slice(0, 13).forEach((_, i) => {
    const p = product(i)
    const sum = { available: 0, preparing: 0, in_requests: 0, in_transit: 0, returning: 0 }
    CLUSTERS.forEach(([, name, weight], c) => {
      const base = Math.round((((i * 5 + c * 3) % 7) + (i < 7 ? 6 : 0)) * weight * scale)
      const row = { available: (i + c) % 4 === 0 ? 0 : base * (1 + ((i + c) % 3)), preparing: (i + c) % 9 === 0 ? 2 : 0, in_requests: (i + c) % 8 === 0 ? base : 0, in_transit: (i + c) % 6 === 0 ? Math.round(base * 1.5) : 0, returning: (i + c) % 7 === 0 ? 1 : 0 }
      for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += row[k]
      wh.push({ offer: p.offer_id, sku: p.sku, cluster: name, warehouse: `${name.split(',')[0].toUpperCase()}_РФЦ`, sign: '', ...row })
    })
    items.push({ offer: p.offer_id, sku: p.sku, name: p.name, status: i < 4 ? 'Дефицитный' : i < 9 ? 'Популярный' : 'Избыточный', days_to_end: 30 + i, avg_daily_sales: 1 + i / 2, sign: '', ...sum })
  })
  const at = new Date().toISOString()
  await db.putPlan({ company_id: company, loaded_at: at, v: 4, items, wh, orders: { from, to, fbs, loaded_at: at, lines: packOrders(lines) } })
}

/** Подмена фоновой части: «читает кабинет» полсекунды и кладёт выдуманные данные. */
async function fakeSync(m: Message) {
  const key = `${m.what}:${m.companyId ?? ''}`
  await setJob(key, { running: true, text: 'Считаем…' })
  await wait(700)
  if (noCabinet) {
    await setJob(key, { outcome: 'no-cabinet', error: 'Кабинет Ozon не открыт. Откройте seller.ozon.ru в соседней вкладке этого браузера и повторите.', finishedAt: new Date().toISOString() })
    return
  }
  const shop = SHOPS.find((s) => s.id === m.companyId)
  if (m.what === 'shops') await local.set({ cabinet: { current: '100', checkedAt: new Date().toISOString() } })
  if (m.what === 'goods' && shop) await seedGoods(shop.id)
  if (m.what === 'finance' && shop) await seedFinance(shop.id, shop.scale, m.months ?? [])
  if (m.what === 'supply' && shop && m.from && m.to) await seedSupply(shop.id, shop.scale, m.from, m.to, m.fbs === true)
  await setJob(key, { outcome: 'ok', text: 'Готово', finishedAt: new Date().toISOString() })
  await bump()
}

/** Дочитывание периода: дни отмечаются прочитанными (?no-cabinet — ошибка «кабинет не открыт»). */
async function fakeFill(m: { companyIds: string[]; from: string; to: string }) {
  const base = { kind: 'fill', companyId: m.companyIds[0], startedAt: new Date().toISOString(), text: '', outcome: '', error: '' }
  await local.set({ status: { ...base, running: true, fraction: 0.4 } })
  await wait(2500)
  if (noCabinet) {
    await local.set({ status: { ...base, running: false, outcome: 'login', error: 'Кабинет Ozon не открыт. Откройте seller.ozon.ru в соседней вкладке этого браузера и повторите.' } })
    return
  }
  const { markDaysLoaded } = await import('../../core/db')
  const { mskToday, shiftDay } = await import('../../core/dates')
  const yesterday = shiftDay(mskToday(), -1)
  for (const id of m.companyIds) await markDaysLoaded(id, m.from, m.to < yesterday ? m.to : yesterday, new Date().toISOString())
  await bump()
  await local.set({ status: { ...base, running: false, fraction: 1, outcome: 'ok' } })
}

const fakeChrome = {
  storage: { local, onChanged: { addListener: (l: Listener) => listeners.push(l) } },
  runtime: {
    sendMessage: async (m: Message) => {
      if (m.type === 'refresh') {
        await local.set({ status: { running: true, companyId: m.companyId ?? '100', fraction: 0.4, text: 'Север: FBO, страница 1', outcome: '' } })
        setTimeout(() => void local.set({ status: { running: false, companyId: m.companyId ?? '100', fraction: 1, text: 'Обновлено', outcome: 'ok', result: { shops: [], failed: [], warnings: [], updated: 1, total: 1 } } }), 1500)
      }
      if (m.type === 'fill') void fakeFill(m as unknown as { companyIds: string[]; from: string; to: string })
      if (m.type === 'sync') void fakeSync(m)
      return { ok: true }
    },
  },
  tabs: {
    create: async () => undefined,
    query: async () => (noCabinet ? [] : [{ id: 1, url: 'https://seller.ozon.ru/app/dashboard/main' }]),
  },
  scripting: { executeScript: async () => [{ result: { id: '100', name: 'Север' } }] },
}
;(globalThis as unknown as { chrome: unknown }).chrome = fakeChrome

async function seed() {
  const db = await import('../../core/db')
  const { mskToday, shiftDay, mskMoment } = await import('../../core/dates')
  const { shiftMonth } = await import('../../core/finance')
  if (location.search.includes('reset')) await db.clearAll()
  if ((await db.listShops()).length) return
  const today = mskToday()
  for (const { id: company, name, scale } of SHOPS) {
    await db.ensureShop({ id: company, name })
    const spend: Record<string, number> = {}
    for (let d = 13; d >= 0; d--) {
      const day = shiftDay(today, -d)
      const { rows, count } = fakeOrders(day, d, scale, mskMoment)
      await db.replacePostings(company, rows, [])
      spend[day] = Math.round(count * 15000 * (1 + (d % 3) / 10))
    }
    await db.putSpend(company, spend)
    const run = await db.startRun(company, shiftDay(today, -13), today)
    await db.finishRun(run, { ok: true, rows: 100, pages: 1, error: '', schemes: ['fbo', 'fbs'] })
    await seedGoods(company)
    // себестоимость заполнена не у всех: три товара без неё — чтобы были видны подсказки
    await db.putCosts(
      company,
      NAMES.slice(0, 10).map((_, i) => ({ offer_id: product(i).offer_id, cost_kop: Math.round(product(i).price * 0.31) })),
    )
    const month = today.slice(0, 7)
    await seedFinance(company, scale, [shiftMonth(month, -2), shiftMonth(month, -1), month])
  }
}

void seed().then(() => (location.search.includes('popup') ? import('../popup/main') : import('../main')))
