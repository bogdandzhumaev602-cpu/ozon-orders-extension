// Перенос modules/orders_drr/tests/test_orders_parse.py из MP Hub на тех же цифрах: предельная цена и цена реализации
// (копейки), день по Москве на границе суток, FBS без SKU, расход на рекламу по дням, Беларусь и неожиданная форма ответа.
import { describe, expect, it } from 'vitest'
import * as parse from '../src/core/parse'

const MSK = 'Europe/Moscow'
type Obj = Record<string, any>

function money(units: number, nanos = 0, fbs = false): Obj {
  return fbs ? { currency_code: 'RUB', units, nanos } : { currencyCode: 'RUB', units: String(units), nanos }
}

function fboPosting(number: string, created: string, o: { sku?: number; offer?: string; qty?: number; price?: string; sold?: number; status?: string } = {}): Obj {
  const { sku = 111, offer = 'A-1', qty = 1, price = '297.00', sold = 220, status = 'delivered' } = o
  return {
    posting_number: number, order_number: number.split('-')[0], in_process_at: created, order_created_at: created, status_alias: status,
    cluster_from: 'Москва', cluster_to: 'Казань',
    products: [{ sku: String(sku), offer_id: offer, quantity: qty, price, selling_price: money(sold) }],
  }
}

function fbsPosting(number: string, created: string, o: { offer?: string; qty?: number; price?: string; sold?: number; nanos?: number; status?: string } = {}): Obj {
  const { offer = 'A-1', qty = 1, price = '291.0000', sold = 236, nanos = 190000000, status = 'delivering' } = o
  return {
    posting_number: number, order_number: number.split('-')[0], company_id: 100000, delivery_schema: 'fbs', in_process_at: created,
    order_created_at: created, status_alias: status, customer_name: 'Покупатель', address: 'Секретный адрес',
    products: [{ product_offer_id: offer, product_id: 5, quantity: qty, price, selling_price: money(sold, nanos, true) }],
  }
}

describe('разбор отправлений', () => {
  it('деньги в копейках, units строкой или числом', () => {
    expect(parse.kopFromDecimal('297.00', 'price')).toBe(29700)
    expect(parse.kopFromDecimal('291.0000', 'price')).toBe(29100)
    expect(parse.kopFromDecimal(0.1 + 0.2, 'x')).toBe(30) // без двоичных хвостов
    expect(parse.kopFromDecimal('10.005', 'x')).toBe(1001) // половина вверх, честно
    expect(parse.kopFromMoney({ units: '220', nanos: 0, currencyCode: 'RUB' }, 's')).toBe(22000)
    expect(parse.kopFromMoney({ units: 236, nanos: 190000000, currency_code: 'RUB' }, 's')).toBe(23619)
    expect(parse.kopFromMoney({ units: '0', nanos: 5000000 }, 's')).toBe(1) // 0,005 ₽ -> 1 коп.
    expect(() => parse.kopFromDecimal(null, 'price')).toThrow(parse.ParseError)
    expect(() => parse.kopFromDecimal('abc', 'price')).toThrow(parse.ParseError)
    expect(() => parse.kopFromMoney({ nanos: 0 }, 's')).toThrow(parse.ParseError)
  })

  it('день заказа — московский на границе суток UTC', () => {
    const before = parse.parseMoment('2026-11-19T20:59:59Z', 't') // 23:59:59 по Москве
    const after = parse.parseMoment('2026-11-19T21:00:00Z', 't') // 00:00:00 следующего дня по Москве
    expect(parse.orderDay(before, MSK)).toBe('2026-11-19')
    expect(parse.orderDay(after, MSK)).toBe('2026-11-20')
    expect(parse.orderDay(after, 'UTC')).toBe('2026-11-19')
  })

  it('день заказа — по in_process_at, как на главной Ozon', () => {
    const late = fboPosting('300-1', '2026-11-19T20:50:00Z')
    late.in_process_at = '2026-11-19T21:10:00Z'
    const noProcess = fboPosting('301-1', '2026-11-19T20:50:00Z')
    noProcess.in_process_at = null
    const [rows] = parse.parsePostings({ postings: [late, noProcess], cursor: '' }, { scheme: 'fbo', tz: MSK })
    expect(rows[0].order_day).toBe('2026-11-20')
    expect(rows[1].order_day).toBe('2026-11-19')
  })

  it('страница FBO: строки, курсор, дни', () => {
    const result = {
      postings: [
        fboPosting('100-1', '2026-11-19T21:00:00.000Z', { sku: 7, offer: 'K-7', qty: 2, price: '297.00', sold: 220, status: 'cancelled' }),
        fboPosting('101-1', '2026-11-19T20:59:00Z'),
      ],
      cursor: 'next',
    }
    const [rows, cursor] = parse.parsePostings(result, { scheme: 'fbo', tz: MSK })
    expect(cursor).toBe('next')
    expect(rows).toHaveLength(2)
    const first = rows[0]
    expect([first.sku, first.offer_id, first.qty, first.price_limit_kop, first.price_sold_kop]).toEqual(['7', 'K-7', 2, 29700, 22000])
    expect(first.status).toBe('cancelled')
    expect(first.order_day).toBe('2026-11-20')
    expect(rows[1].order_day).toBe('2026-11-19')
    expect(first.cluster_from).toBe('Москва')
    expect(first.scheme).toBe('fbo')
    const [, end] = parse.parsePostings({ postings: [], cursor: '' }, { scheme: 'fbo', tz: MSK })
    expect(end).toBe('')
  })

  it('один SKU дважды в отправлении складывается', () => {
    const posting = fboPosting('200-1', '2026-11-20T10:00:00Z', { qty: 1, price: '100.00', sold: 80 })
    posting.products.push({ sku: '111', offer_id: 'A-1', quantity: 3, price: '200.00', selling_price: money(160) })
    const [rows] = parse.parsePostings({ postings: [posting] }, { scheme: 'fbo', tz: MSK })
    expect(rows).toHaveLength(1)
    expect(rows[0].qty).toBe(4)
    expect(rows[0].price_limit_kop).toBe(17500)
    expect(rows[0].price_sold_kop).toBe(14000)
  })

  it('суммы строки — из точных цен, слияние складывает суммы', () => {
    const posting = fboPosting('210-1', '2026-11-20T10:00:00Z', { qty: 3, price: '100.0033', sold: 0 })
    posting.products[0].selling_price = { currencyCode: 'RUB', units: '80', nanos: 333333333 }
    posting.products.push({ sku: '111', offer_id: 'A-1', quantity: 1, price: '0.01', selling_price: money(0, 5000000) })
    const [rows] = parse.parsePostings({ postings: [posting] }, { scheme: 'fbo', tz: MSK })
    const line = rows[0]
    expect(line.qty).toBe(4)
    expect(line.amount_limit_kop).toBe(30001 + 1) // 3 × 100,0033 = 300,0099 -> 30001 коп., не 3 × 10000
    expect(line.amount_sold_kop).toBe(24100 + 1) // 3 × 80,333333… = 240,99999… -> 24100 коп.
    expect(line.price_limit_kop).toBe(7501) // цена за штуку — сумма / количество: 30002 / 4 = 7500,5 -> 7501
  })

  it('отмена по префиксу и номера отправлений страницы', () => {
    expect(parse.isCancelled('cancelled') && parse.isCancelled('cancelled_from_split_pending')).toBe(true)
    expect(parse.isCancelled('delivered') || parse.isCancelled('') || parse.isCancelled('not_cancel')).toBe(false)
    const result = { postings: [{ posting_number: '1-1', products: [] }, { posting_number: ' 2-1 ' }, { x: 1 }, 'мусор', { posting_number: '1-1' }] }
    expect(parse.pagePostingNumbers(result)).toEqual(['1-1', '2-1']) // и без товаров, без повторов
    expect(parse.pagePostingNumbers(null)).toEqual([])
  })

  it('у FBS нет SKU: справочник по артикулу; личные поля не читаются', () => {
    const result = {
      postings: [fbsPosting('300-1', '2026-11-20T10:00:00Z', { offer: 'OFFER-1' }), fbsPosting('301-1', '2026-11-20T10:00:00Z', { offer: 'NO-SUCH' })],
      has_next: true,
      cursor: 'abc',
    }
    const [rows, cursor] = parse.parsePostings(result, { scheme: 'fbs', tz: MSK, lookup: (o) => (o === 'OFFER-1' ? '999' : '') })
    expect(cursor).toBe('abc')
    expect(rows[0].sku).toBe('999')
    expect(rows[1].sku).toBe('')
    expect(rows[1].offer_id).toBe('NO-SUCH')
    expect(rows[0].price_limit_kop).toBe(29100)
    expect(rows[0].price_sold_kop).toBe(23619)
    expect(rows.every((row) => !('customer_name' in row) && !('address' in row))).toBe(true)
    const [, end] = parse.parsePostings({ postings: [], has_next: false, cursor: 'stale' }, { scheme: 'fbs', tz: MSK })
    expect(end).toBe('')
  })

  const broken: unknown[] = [
    null,
    [],
    { postings: null },
    { result: {} },
    { postings: [{ order_created_at: '2026-11-20T10:00:00Z', products: [] }] }, // нет номера
    { postings: [{ posting_number: '1', order_created_at: 'вчера', products: [] }] }, // плохое время
    { postings: [{ posting_number: '1', order_created_at: '2026-11-20T10:00:00Z', products: [{}] }] },
    { postings: [{ posting_number: '1', order_created_at: '2026-11-20T10:00:00Z', products: [{ sku: 1, quantity: 1, price: '1' }] }] }, // нет selling_price
  ]
  it.each(broken.map((b, i) => [i, b]))('неожиданная форма ответа — ошибка, а не ноль (%i)', (_i, value) => {
    expect(() => parse.parsePostings(value, { scheme: 'fbo', tz: MSK })).toThrow(parse.ParseError)
    try {
      parse.parsePostings(value, { scheme: 'fbo', tz: MSK })
    } catch (e) {
      expect(String((e as Error).message)).not.toBe('')
    }
  })
})

function ads(total: number, days: [string, number][], name = 'Итого'): Obj {
  return {
    objects: [
      { name, metrics: { expenses: total, sales: 1, drr: 2 }, metricsByDay: days.map(([date, v]) => ({ date, metrics: { expenses: v } })) },
      { name: 'Оплата за заказ: все товары 1000000001', metrics: { expenses: 1.0 }, metricsByDay: [] },
    ],
    total: '15',
  }
}

const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0)

describe('расход на рекламу', () => {
  it('сверенные цифры двух магазинов', () => {
    const shopA: [string, number][] = [
      ['2026-11-27', 3526.87], ['2026-11-28', 2435.15], ['2026-11-29', 2980.26], ['2026-11-30', 3500.95],
      ['2026-12-01', 3145.4], ['2026-12-02', 3561.59], ['2026-12-03', 1250.43],
    ]
    const got = parse.parseAdStats(ads(20400.66, shopA))
    expect(got['2026-11-27']).toBe(352687)
    expect(got['2026-12-03']).toBe(125043)
    expect(Math.abs(sum(got) - 2040066)).toBeLessThanOrEqual(1) // расхождение с «Итого» — только округление ответа
    const shopB: [string, number][] = [
      ['2026-11-27', 7046.15], ['2026-11-28', 5479.76], ['2026-11-29', 5640.67], ['2026-11-30', 5996.06],
      ['2026-12-01', 5685.66], ['2026-12-02', 6310.05], ['2026-12-03', 1713.25],
    ]
    expect(Math.abs(sum(parse.parseAdStats(ads(37871.59, shopB))) - 3787159)).toBeLessThanOrEqual(1)
  })

  it('сегодня из двух кэшей Ozon — берётся большее', () => {
    const fresherTotal = parse.parseAdStats(ads(16989.41, [['2026-12-07', 12782.86], ['2026-12-08', 3541.82]]))
    expect(fresherTotal).toEqual({ '2026-12-07': 1278286, '2026-12-08': 420655 }) // свежее — в «Итого», как на экране
    const fresherDays = parse.parseAdStats(ads(7775.34, [['2026-12-07', 5873.5], ['2026-12-08', 2191.12]]))
    expect(fresherDays).toEqual({ '2026-12-07': 587350, '2026-12-08': 219112 }) // свежее — по дням
  })

  it('неожиданная форма ответа останавливает', () => {
    const day: [string, number][] = [['2026-11-27', 10.0]]
    const bad: unknown[] = [
      null, {}, { objects: 'x' }, ads(10, day, 'Что-то другое'),
      { objects: [{ name: 'Итого', metrics: { expenses: 1 } }] },
      { objects: [{ name: 'Итого', metricsByDay: [{ date: '2026-11-27', metrics: {} }] }] },
      { objects: [], total: '7' }, // список пуст, а строк по Ozon семь: не «ноль», а ошибка
      ads(5.0, [['2026-11-27', 10.0], ['2026-11-28', 1.0]]), // прошлые дни больше «Итого»
    ]
    for (const value of bad) expect(() => parse.parseAdStats(value)).toThrow(parse.ParseError)
    expect(parse.parseAdStats({ objects: [], total: '0' })).toEqual({}) // рекламы за период нет: законный пустой ответ
  })
})

describe('Беларусь', () => {
  it('заказ после переключения считается как на главной Ozon', () => {
    const after = fboPosting('400-1', '2026-11-18T10:00:00Z', { price: '300.00' })
    after.cluster_to = 'Беларусь'
    after.products[0].selling_price = money(232, 740000000)
    const before = fboPosting('401-1', '2026-11-16T10:00:00Z', { price: '300.00' })
    before.cluster_to = 'Беларусь'
    before.products[0].selling_price = money(193, 580000000)
    const russia = fboPosting('402-1', '2026-11-18T10:00:00Z', { price: '300.00' })
    russia.products[0].selling_price = money(232, 740000000)
    const [rows] = parse.parsePostings({ postings: [after, before, russia], cursor: '' }, { scheme: 'fbo', tz: MSK })
    const by = Object.fromEntries(rows.map((r) => [r.posting_number, r]))
    expect(by['400-1'].buyer_currency).toBe('BYN')
    expect(by['400-1'].amount_sold_kop).toBe(19395) // 232,74 / 1,2 = 193,95
    expect(by['400-1'].amount_limit_kop).toBe(30000) // предельная не трогается
    expect(by['401-1'].amount_sold_kop).toBe(19358) // до переключения — как в ленте
    expect(by['402-1'].amount_sold_kop).toBe(23274)
    expect(by['402-1'].buyer_currency).toBe('')
  })

  it('FBS: страна покупателя из подробностей отправления', () => {
    const posting = fbsPosting('500-1', '2026-11-25T11:52:42Z', { price: '27500.0000', sold: 18649, nanos: 450000000 })
    const page = { postings: [posting], has_next: false, cursor: '' }
    expect(parse.fbsNumbersNeedingCurrency(page)).toEqual(['500-1'])
    const currency = parse.buyerCurrencyOf({ products: [{ customer_currency_code: 'BYN' }] })
    const [rows] = parse.parsePostings(page, { scheme: 'fbs', tz: MSK, currencies: { '500-1': currency } })
    expect(rows[0].buyer_currency).toBe('BYN')
    expect(rows[0].amount_sold_kop).toBe(1554121) // 18 649,45 / 1,2 — как на главной Ozon
    expect(rows[0].amount_limit_kop).toBe(2750000)
    const old = fbsPosting('501-1', '2026-11-10T10:00:00Z')
    expect(parse.fbsNumbersNeedingCurrency({ postings: [old], has_next: false })).toEqual([])
    expect(() => parse.buyerCurrencyOf({ products: [{}] })).toThrow(parse.ParseError)
  })
})
