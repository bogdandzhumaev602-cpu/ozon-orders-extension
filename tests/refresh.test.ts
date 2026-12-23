// Обновление открытого магазина на имитации вкладки кабинета (настоящий Ozon в проверках не используется никогда): запись в
// IndexedDB (fake-indexeddb), итоги «Сейчас» и «Вчера», сравнение до того же времени суток, вход, мягкие пропуски HTTP 403,
// переключение магазина в кабинете.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { ADS_PATH, CABINET_URL, FBO_PATH, FBS_PATH, LoginRequired, type CabinetPage, type PageState, type RawReply } from '../src/core/cabinet'
import { listShops, resetDbForTests } from '../src/core/db'
import { daySpans, dayList, unreadDays } from '../src/core/dates'
import { getDays, getOverview, getPostings, getShopOverview, getSkus, getUnread } from '../src/core/queries'
import { Cancelled, Refresher, dailyFirst } from '../src/core/refresh'
import { DEFAULT_SETTINGS } from '../src/core/settings'

type Obj = Record<string, any>

const money = (units: number, nanos = 0) => ({ currencyCode: 'RUB', units: String(units), nanos })

function fbo(number: string, at: string, o: { sku?: string; offer?: string; qty?: number; price?: string; sold?: number; status?: string; to?: string } = {}): Obj {
  return {
    posting_number: number, order_number: number.split('-')[0], in_process_at: at, order_created_at: at, status_alias: o.status ?? 'delivered',
    cluster_from: 'Москва', cluster_to: o.to ?? 'Казань',
    products: [{ sku: o.sku ?? '111', offer_id: o.offer ?? 'A-1', quantity: o.qty ?? 1, price: o.price ?? '1000.00', selling_price: money(o.sold ?? 800) }],
  }
}

function fbs(number: string, at: string, offer = 'A-1'): Obj {
  return {
    posting_number: number, order_number: number.split('-')[0], in_process_at: at, order_created_at: at, status_alias: 'delivering',
    customer_name: 'Покупатель', address: 'Секретный адрес',
    products: [{ product_offer_id: offer, quantity: 1, price: '500.0000', selling_price: { currency_code: 'RUB', units: 400, nanos: 0 } }],
  }
}

class FakeCabinet implements CabinetPage {
  url = CABINET_URL
  title = 'Кабинет'
  captcha = false
  company: { id: string; name: string } | null = { id: '100', name: 'Север' }
  fbo: Record<string, Obj[][]> = {}
  fbs: Record<string, Obj[][]> = {}
  ads: Record<string, Obj> = {}
  status: Record<string, number> = {}
  calls: { path: string; body: Obj; headers: Record<string, string> }[] = []

  async state(): Promise<PageState> {
    return { url: this.url, title: this.title, captcha: this.captcha }
  }
  async currentCompany() {
    return this.company
  }
  async post(path: string, body: Obj, headers: Record<string, string>): Promise<RawReply> {
    this.calls.push({ path, body, headers })
    const forced = this.status[path]
    if (forced) return { status: forced, head: '{"error":"forbidden"}', text: '' }
    const reply = (json: unknown): RawReply => ({ status: 200, text: JSON.stringify(json) })
    if (path === FBO_PATH) {
      const pages = this.fbo[body.filter.company_id] ?? [[]]
      const index = body.cursor ? Number(body.cursor) : 0
      return reply({ result: { postings: pages[index] ?? [], cursor: index + 1 < pages.length ? String(index + 1) : '' } })
    }
    if (path === FBS_PATH) {
      const pages = this.fbs[String(body.filter.company_id)] ?? [[]]
      const index = body.cursor ? Number(body.cursor) : 0
      return reply({ result: { postings: pages[index] ?? [], has_next: index + 1 < pages.length, cursor: String(index + 1) } })
    }
    if (path === ADS_PATH) return reply(this.ads[headers['x-o3-company-id']] ?? { objects: [], total: '0' })
    return { status: 404, head: 'not found' }
  }
}

function refresher(page: CabinetPage, now: number) {
  return new Refresher({ page, settings: { ...DEFAULT_SETTINGS, pauseMin: 0, pauseMax: 0 }, sleep: async () => {}, progress: () => {}, cancelled: () => false, now: () => now })
}

function adsReply(days: [string, number][]): Obj {
  const total = days.reduce((a, [, v]) => a + v, 0)
  return { objects: [{ name: 'Итого', metrics: { expenses: total }, metricsByDay: days.map(([date, v]) => ({ date, metrics: { expenses: v } })) }], total: '1' }
}

// «Сейчас» — 08.12.2026 15:30 по Москве
const NOW = Date.UTC(2026, 11, 8, 12, 30)

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  resetDbForTests()
})

describe('обновление из кабинета', () => {
  it('первое обновление дня читает неделю, пишет заказы и расход; «Сейчас» и «Вчера» считаются как на главной', async () => {
    const cab = new FakeCabinet()
    cab.fbo['100'] = [
      [
        fbo('1-1', '2026-12-08T06:00:00Z', { qty: 2, price: '1000.00', sold: 800 }), // сегодня 09:00 МСК, до 15:30
        fbo('2-1', '2026-12-08T11:00:00Z', { status: 'cancelled' }), // сегодня 14:00, отменён
        fbo('3-1', '2026-12-07T05:00:00Z', { price: '2000.00', sold: 1500 }), // вчера 08:00 — до 15:30
      ],
      [fbo('4-1', '2026-12-07T14:00:00Z', { price: '3000.00', sold: 2000 })], // вчера 17:00 — после 15:30
    ]
    cab.fbs['100'] = [[fbs('5-1', '2026-12-08T07:00:00Z')]]
    cab.ads['100'] = adsReply([['2026-12-07', 700], ['2026-12-08', 300]])
    const result = await refresher(cab, NOW).run()
    expect(result.updated).toBe(1)
    // окно: первое обновление — 7 дней (02.12–08.12 по Москве)
    const first = cab.calls.find((c) => c.path === FBO_PATH)!
    expect(first.body.filter.processed_at_from).toBe('2026-12-01T21:00:00.000Z')
    expect(first.body.filter.processed_at_to).toBe('2026-12-08T20:59:59.999Z')
    expect(cab.calls.find((c) => c.path === FBS_PATH)!.body.filter.processed_at_from).toBe('2026-12-01T21:00:00Z')
    expect(cab.calls.find((c) => c.path === ADS_PATH)!.headers['x-o3-company-id']).toBe('100')

    const now = await getOverview(undefined, NOW)
    expect(now.period).toMatchObject({ from: '2026-12-08', to: '2026-12-08' })
    const card = now.shops[0]
    // сегодня: 2×1000 + 1000 (отменён) по предельной + FBS 500
    expect(card.totals).toEqual({ qty: 4, qty_c: 1, limit: 350000, limit_c: 100000, sold: 280000, sold_c: 80000 })
    expect(card.schemes).toEqual(['fbo', 'fbs'])
    expect(card.spend).toMatchObject({ kop: 30000, exact: true })
    // прошлый период — вчера только до времени снимка (а снимок — момент обновления, NOW по Москве 15:30)
    expect(now.previous.until).toBe("15:30")
    expect(card.prev.limit).toBe(200000)

    const yesterday = await getOverview({ from: '2026-12-07', to: '2026-12-07' }, NOW)
    expect(yesterday.shops[0].totals.limit).toBe(500000)
    expect(yesterday.previous.until).toBeNull()
    expect(yesterday.shops[0].spend.kop).toBe(70000)

    const days = await getDays('100', '2026-12-02', '2026-12-08', NOW)
    expect(days.rows).toHaveLength(7)
    expect(days.rows.at(-1)).toMatchObject({ day: '2026-12-08', spend_kop: 30000 })
    expect(days.rows[0].spend_kop).toBe(0) // дни без расхода Ozon не перечисляет: ноль, а не «нет данных»

    const skus = await getSkus('100', '2026-12-08', '2026-12-08', {})
    expect(skus.items[0]).toMatchObject({ offer_id: 'A-1', sku: '111', qty: 4 }) // FBS получил SKU из заказов FBO
    const postings = await getPostings('100', '2026-12-07', '2026-12-08', { status: 'cancelled' })
    expect(postings.total).toBe(1)
  })

  it('повторное обновление в тот же день — только окно из настроек; статус отправления обновляется без дублей', async () => {
    const cab = new FakeCabinet()
    cab.fbo['100'] = [[fbo('1-1', '2026-12-08T06:00:00Z')]]
    await refresher(cab, NOW).run()
    cab.calls = []
    cab.fbo['100'] = [[fbo('1-1', '2026-12-08T06:00:00Z', { status: 'cancelled' })]]
    await refresher(cab, NOW + 3600_000).run()
    expect(cab.calls.find((c) => c.path === FBO_PATH)!.body.filter.processed_at_from).toBe('2026-12-06T21:00:00.000Z') // 2 дня
    const now = await getOverview(undefined, NOW + 3600_000)
    expect(now.shops[0].totals).toMatchObject({ qty: 1, qty_c: 1 })
  })

  it('страница входа — остановка LoginRequired, ничего не записано', async () => {
    const cab = new FakeCabinet()
    cab.url = 'https://id.ozon.ru/auth?return=seller'
    await expect(refresher(cab, NOW).run()).rejects.toBeInstanceOf(LoginRequired)
    const cap = new FakeCabinet()
    cap.captcha = true
    await expect(refresher(cap, NOW).run()).rejects.toBeInstanceOf(LoginRequired)
    const unauthorized = new FakeCabinet()
    unauthorized.status[FBO_PATH] = 401
    await expect(refresher(unauthorized, NOW).run()).rejects.toBeInstanceOf(LoginRequired)
    const lost = new FakeCabinet()
    lost.company = null // магазин на странице не нашёлся — вход потерян
    await expect(refresher(lost, NOW).run()).rejects.toBeInstanceOf(LoginRequired)
    // магазин найден (401 пришёл уже на запросе заказов), но заказов и успешного итога нет
    expect((await getShopOverview('100', undefined, NOW))!.shops[0].refreshed).toBe(false)
  })

  it('HTTP 403 у FBS и рекламы — мягкий пропуск: ДРР «—» с подписью', async () => {
    const cab = new FakeCabinet()
    cab.fbo['100'] = [[fbo('1-1', '2026-12-08T06:00:00Z')]]
    cab.status[FBS_PATH] = 403
    cab.status[ADS_PATH] = 403
    const result = await refresher(cab, NOW).run()
    expect(result.warnings).toHaveLength(2)
    const card = (await getOverview(undefined, NOW)).shops[0]
    expect(card.spend).toMatchObject({ kop: null, note: 'нет доступа к рекламе' })
    expect(card.schemes).toEqual(['fbo'])
    expect(card.last_error).toContain('FBS')
  })

  it('читается только магазин, открытый в кабинете; переключили магазин — у каждого свои цифры', async () => {
    const cab = new FakeCabinet()
    cab.fbo['100'] = [[fbo('1-1', '2026-12-08T06:00:00Z', { price: '1000.00' })]]
    cab.fbo['200'] = [[fbo('9-1', '2026-12-08T06:00:00Z', { price: '5000.00' })]]
    await refresher(cab, NOW).run()
    expect(cab.calls.every((c) => String(c.body?.filter?.company_id ?? c.headers['x-o3-company-id']) === '100')).toBe(true)
    cab.company = { id: '200', name: 'Юг' }
    await refresher(cab, NOW).run()
    expect((await listShops()).map((s) => s.name)).toEqual(['Север', 'Юг'])
    expect((await getShopOverview('100', undefined, NOW))!.shops[0].totals.limit).toBe(100000)
    expect((await getShopOverview('200', undefined, NOW))!.shops[0].totals.limit).toBe(500000)
  })

  it('ошибка разбора — итог с ошибкой, нули не записаны', async () => {
    const cab = new FakeCabinet()
    cab.fbo['100'] = [[{ posting_number: '1', order_created_at: 'вчера', products: [] }]]
    await expect(refresher(cab, NOW).run()).rejects.toThrow('непонятно')
    const card = (await getShopOverview('100', undefined, NOW))!.shops[0]
    expect(card.refreshed).toBe(false)
    expect(card.last_error).toContain('непонятно')
  })

  it('выбранный период раньше установки: дочитываются только недостающие дни, «Сейчас» не сдвигается', async () => {
    const cab = new FakeCabinet()
    cab.fbo['100'] = [[fbo('1-1', '2026-12-08T06:00:00Z', { price: '1000.00' })]]
    await refresher(cab, NOW).run()
    expect(await getUnread('k', ['100'], '2026-11-10', '2026-12-08', NOW)).toMatchObject({ ids: ['100'], days: dayList('2026-11-10', '2026-12-01') })
    expect((await getShopOverview('100', { from: '2026-11-10', to: '2026-12-08' }, NOW))!.shops[0].compare.state).toBe('since')

    cab.calls = []
    cab.fbo['100'] = [[fbo('0-1', '2026-11-12T06:00:00Z', { price: '700.00' })]]
    cab.ads['100'] = adsReply([['2026-11-12', 50]])
    const later = NOW + 3600_000
    const result = await refresher(cab, later).fill(['100'], '2026-11-10', '2026-12-08')
    expect(result.updated).toBe(1)
    // два куска от поздних к ранним: 18.11–01.12 и 10.11–17.11 по Москве; уже прочитанные дни не запрашиваются
    const asked = cab.calls.filter((c) => c.path === FBO_PATH).map((c) => [c.body.filter.processed_at_from, c.body.filter.processed_at_to])
    expect(asked).toEqual([
      ['2026-11-17T21:00:00.000Z', '2026-12-01T20:59:59.999Z'],
      ['2026-11-09T21:00:00.000Z', '2026-11-17T20:59:59.999Z'],
    ])
    expect((await getUnread('k', ['100'], '2026-11-10', '2026-12-08', later)).days).toEqual([])
    const card = (await getShopOverview('100', { from: '2026-11-10', to: '2026-12-08' }, later))!.shops[0]
    expect(card.totals.limit).toBe(170000)
    expect(card.spend).toMatchObject({ kop: 5000, exact: true })
    expect(card.compare.state).toBe('no_prev')
    // момент последнего сбора — прежний
    expect((await getOverview(undefined, later)).snapshot.at).toBe(new Date(NOW).toISOString())
    // второй раз читать нечего
    cab.calls = []
    await refresher(cab, later).fill(['100'], '2026-11-10', '2026-12-08')
    expect(cab.calls).toEqual([])
  })

  it('дочитывание прервано: прочитанный кусок остался, продолжается с оставшихся дней; пропуск внутри периода виден', async () => {
    const cab = new FakeCabinet()
    await refresher(cab, NOW).run()
    const stop = new Refresher({ page: cab, settings: { ...DEFAULT_SETTINGS, pauseMin: 0, pauseMax: 0 }, sleep: async () => {}, progress: () => {}, cancelled: () => cab.calls.filter((c) => c.path === FBO_PATH).length > 2, now: () => NOW })
    await expect(stop.fill(['100'], '2026-11-10', '2026-12-08')).rejects.toBeInstanceOf(Cancelled)
    expect((await getUnread('k', ['100'], '2026-11-10', '2026-12-08', NOW)).days).toEqual(dayList('2026-11-10', '2026-11-17'))
    // выбрали один далёкий день: между ним и остальными данными остались непрочитанные дни
    await refresher(cab, NOW).fill(['100'], '2026-10-01', '2026-10-01')
    expect((await getShopOverview('100', { from: '2026-11-10', to: '2026-12-08' }, NOW))!.shops[0].compare.state).toBe('partial')
    expect((await getShopOverview('100', { from: '2026-11-18', to: '2026-12-08' }, NOW))!.shops[0].compare.state).toBe('no_prev')
  })

  it('вчерашний день, прочитанный до его окончания, считается недочитанным', () => {
    const loaded = { '2026-12-06': '2026-12-07T09:00:00.000Z', '2026-12-07': '2026-12-07T18:00:00.000Z' }
    expect(unreadDays(loaded, '2026-12-05', '2026-12-07')).toEqual(['2026-12-05', '2026-12-07'])
    expect(daySpans(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-05'], 2)).toEqual([['2026-12-05', '2026-12-05'], ['2026-12-02', '2026-12-03'], ['2026-12-01', '2026-12-01']])
  })

  it('окно первого обновления дня', () => {
    expect(dailyFirst('2026-12-07', '2026-12-08', null)).toBe('2026-12-02')
    expect(dailyFirst('2026-12-07', '2026-12-08', '2026-12-07')).toBe('2026-12-02')
    expect(dailyFirst('2026-12-07', '2026-12-08', '2026-12-08')).toBe('2026-12-07')
  })
})
