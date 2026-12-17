// Расчёт поставки: резерв — как движок MP Hub (ожидаемые числа получены кодом MP Hub на тех же данных, supplyData.ts);
// деление по кластерам — своё: каждый заказ ровно одному кластеру; разбор отчётов Ozon; чтение из кабинета; экран, Excel.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { ORDERS_REPORT_PATH, REPORT_DOWNLOAD_PATH, REPORT_STATUS_PATH, STOCK_DOWNLOAD_PATH, STOCK_REPORT_PATH, STOCK_STATUS_PATH, CabinetClient, type BytesReply, type CabinetPage, type PageState, type RawReply } from '../src/core/cabinet'
import { getPlan, resetDbForTests, rowsInRange, setPref } from '../src/core/db'
import { supplyTemplates, supplyWorkbook } from '../src/core/exports'
import { getSupply } from '../src/core/hub'
import { DEFAULT_SUPPLY, clusterList, normalizeSupply, supplyByCluster, supplyCalc, supplyWindow } from '../src/core/supply'
import { CLUSTER_ROADS, DEFAULT_CLUSTERS, SupplyError, buildClusterDemand, buildDistribution, calculate, clusterRouter, collapseCards, collapseWarehouses, packOrders, parseOrdersReport, parseStockReport, readCsv, roadDistances, validOrders, type ClusterRef, type OrderLine, type Params, type ReserveRow } from '../src/core/supplyHub'
import { stockPivot } from '../src/core/supplyReport'
import { dayChunks, syncSupply } from '../src/core/sync'
import { buildXlsx, readXlsx, readXlsxSheets, type Cell } from '../src/core/xlsx'
import { SCENARIOS, supplyFixture } from './supplyData'

const MSK = 'Москва, МО и Дальние регионы'
const KZN = 'Казань'

// Ответы MP Hub (modules/supply/backend/engine/pipeline.calculate) на supplyFixture() и SCENARIOS:
// окно, выкуп, строк заказов всего и без отмен; резерв [артикул, SKU, доступно, продано, базовая, расчётная, потребность,
// едет, резерв, дефицит, дней покрытия, выкуп].
const MPHUB = [{"w":["2026-11-13","2026-12-10",28],"b":84.285714,"t":283,"v":250,"r":[["=формула","103",105,75,2.68,2.68,161,8,105,48,39,84.615385],["Б-2","200",94,40,1.43,1.43,86,11,75,0,65,83.018868],["Б-2","201",94,32,1.14,1.14,69,8,61,0,82,83.018868],["В-1","102",173,75,2.68,2.68,161,18,143,0,64,86.27451],["А-1","100",85,71,2.54,2.54,153,14,85,54,33,83.018868],["Мало","105",43,2,0.14,0.14,9,10,0,0,307,0],["Без продаж","104",16,0,0,0,0,8,5,0,null,0]]},{"w":["2026-11-27","2026-12-10",14],"b":84.285714,"t":283,"v":250,"r":[["=формула","103",105,37,2.64,3.96,119,4,105,10,26,84.615385],["Б-2","200",94,21,1.5,2.25,68,7,61,0,41,83.018868],["Б-2","201",94,16,1.14,1.71,52,4,48,0,54,83.018868],["В-1","102",173,36,2.57,3.85,116,10,106,0,44,86.27451],["А-1","100",85,37,2.64,3.96,119,10,85,24,21,83.018868],["Мало","105",43,2,0.14,0.21,7,6,1,0,204,0],["Без продаж","104",16,0,0,0,0,4,5,0,null,0]]},{"w":["2026-11-13","2026-12-10",28],"b":84.285714,"t":283,"v":250,"r":[["=формула","103",105,75,2.68,2.68,161,8,105,48,39,84.615385],["Б-2","200",94,40,1.43,1.43,86,11,75,0,65,83.018868],["Б-2","201",94,32,1.14,1.14,69,8,61,0,82,83.018868],["В-1","102",173,75,2.68,2.68,161,18,143,0,64,86.27451],["А-1","100",85,71,2.54,2.54,153,14,85,54,33,83.018868],["Мало","105",43,2,0.14,0.14,9,10,0,0,307,0],["Без продаж","104",16,0,0,0,0,8,5,0,null,0]]},{"w":["2026-12-09","2026-12-10",2],"b":84.285714,"t":283,"v":250,"r":[["=формула","103",105,5,2.64,3.43,155,4,105,46,30,84.615385],["Б-2","200",94,4,2,2.6,117,7,94,16,36,83.018868],["Б-2","201",94,2,1.14,1.48,67,4,63,0,63,83.018868],["В-1","102",173,4,2.57,3.34,151,10,141,0,51,86.27451],["А-1","100",85,4,2.64,3.43,155,10,85,60,24,83.018868],["Мало","105",43,2,1,1.3,59,6,43,10,33,0],["Без продаж","104",16,0,0,0,0,4,5,0,null,0]]}] as const

const fixture = supplyFixture()
const run = (i: number, orders = fixture.orders) => calculate(collapseCards(fixture.items), collapseWarehouses(fixture.wh), orders, DEFAULT_CLUSTERS, SCENARIOS[i] as unknown as Params)
const r6 = (v: number | null) => (v === null ? null : Math.round(v * 1e6) / 1e6)

describe('резерв — как MP Hub', () => {
  SCENARIOS.forEach((p, i) => {
    it(`${p.by_cluster ? 'по каждому кластеру' : 'общим дефицитом'}, горизонт ${p.horizon_days}, рост ${p.growth}, заявки «${p.include_requests}»`, () => {
      const r = run(i)
      const want = MPHUB[i]
      expect([r.window.start, r.window.end, r.window.days]).toEqual(want.w)
      expect(r6(r.total_buyout_pct)).toBe(want.b)
      expect([r.orders_total, r.orders_valid]).toEqual([want.t, want.v])
      expect(r.reserve.map((x) => [x.article, x.sku, x.available, x.sales_window, x.base_speed, x.calc_speed, x.need, x.in_channel, x.reserve, x.deficit, x.days_cover, r6(x.buyout_pct)])).toEqual(want.r)
      // поставка по кластерам складывается в дефицит (общим дефицитом — ровно в него) и идёт только в выбранные кластеры
      const on = new Set(DEFAULT_CLUSTERS.filter((c) => c.include).map((c) => c.name))
      for (const d of r.distributions) {
        expect([...d.alloc.values()].reduce((n, q) => n + q, 0)).toBe(d.deficit)
        for (const c of d.alloc.keys()) expect(on.has(c)).toBe(true)
      }
      if (!p.by_cluster) expect(r.distributions.map((d) => [d.article, d.deficit])).toEqual(r.reserve.filter((x) => x.deficit > 0).map((x) => [x.article, x.deficit]))
    })
  })

  it('одинаковые строки заказов можно хранить сложенными: расчёт тот же', () => {
    const doubled = [...fixture.orders, ...fixture.orders]
    const packed = packOrders(doubled)
    expect(packed).toHaveLength(packOrders(fixture.orders).length)
    expect(packed.length).toBeLessThan(doubled.length)
    const a = run(0, doubled)
    const b = run(0, packed)
    expect([b.orders_total, b.orders_valid, b.total_buyout_pct]).toEqual([a.orders_total, a.orders_valid, a.total_buyout_pct])
    expect(b.distributions).toEqual(a.distributions)
    expect(b.reserve).toEqual(a.reserve)
  })

  it('нет остатков или все заказы отменены — понятная ошибка, а не ноль', () => {
    expect(() => calculate([], [], fixture.orders, DEFAULT_CLUSTERS, SCENARIOS[0] as unknown as Params)).toThrow(SupplyError)
    expect(() => run(0, fixture.orders.map((o) => ({ ...o, status: 'Отменён' })))).toThrow(/Валидных заказов не найдено/)
  })
})

// ---------- каждый заказ — ровно одному кластеру ----------

describe('кластеры: каждый заказ — ровно одному, цепочка до выбранного', () => {
  const DAY = '2026-12-01'
  const order = (dst: string | null, ship: string | null, qty = 1, article = 'А-1'): OrderLine => ({ article, sku: '1', qty, day: DAY, status: 'Доставлен', scheme: 'FBO', ship_cluster: ship, warehouse: null, dst_cluster: dst })
  const only = (...on: string[]): ClusterRef[] => DEFAULT_CLUSTERS.map((c) => ({ name: c.name, include: on.includes(c.name) }))
  const without = (...off: string[]): ClusterRef[] => DEFAULT_CLUSTERS.map((c) => ({ name: c.name, include: c.include && !off.includes(c.name) }))
  const demand = (orders: OrderLine[], refs: ClusterRef[]) => {
    const reserve = [...new Set(orders.map((o) => o.article))].map((article) => ({ article }) as ReserveRow)
    const rows = buildClusterDemand(reserve, orders, null, refs, { start: DAY, end: DAY, days: 1 }, 1, 1, false)
    return Object.fromEntries(rows.filter((r) => r.demand).map((r) => [r.cluster, r.demand]))
  }

  it('кластер доставки выбран — заказ только ему, кластеру отгрузки не дублируется', () => {
    expect(demand([order('Самара', KZN, 2), order(KZN, MSK, 1)], DEFAULT_CLUSTERS)).toEqual({ Самара: 2, [KZN]: 1 })
  })

  it('доставка не выбрана — каждый заказ своему кластеру отгрузки; отгрузка тоже не выбрана — ближайшему к доставке', () => {
    const orders = [order('Самара', KZN), order('Самара', 'Воронеж'), order('Самара', MSK), order('Самара', 'Ярославль'), order('Самара', 'Свой склад'), order('Махачкала', null)]
    expect(demand(orders, without('Самара', 'Махачкала'))).toEqual({ [KZN]: 3, Воронеж: 1, [MSK]: 1, Невинномысск: 1 })
  })

  it('цепочка: выключены соседи — ищется дальше по дорогам', () => {
    const r = clusterRouter(without('Самара', KZN))
    expect([r.nearest('Самара'), r.distance('Самара')]).toEqual(['Оренбург', 420])
    expect(clusterRouter(without('Самара', KZN, 'Оренбург', 'Саратов', 'Уфа')).nearest('Самара')).toBe('Пермь')
  })

  it('выбраны только Москва и Питер — все заказы уходят в них, Калининград — в Питер', () => {
    const r = clusterRouter(only(MSK, 'Санкт-Петербург и СЗО'))
    for (const c of DEFAULT_CLUSTERS) expect([MSK, 'Санкт-Петербург и СЗО']).toContain(r.nearest(c.name))
    expect(r.nearest('Калининград')).toBe('Санкт-Петербург и СЗО')
    expect(r.nearest('Новосибирск')).toBe(MSK)
    const orders = DEFAULT_CLUSTERS.map((c, i) => order(c.name, i % 2 ? c.name : null, 1 + (i % 3)))
    const got = demand(orders, only(MSK, 'Санкт-Петербург и СЗО'))
    expect(Object.keys(got).sort()).toEqual([MSK, 'Санкт-Петербург и СЗО'])
    expect(Object.values(got).reduce((n, v) => n + v, 0)).toBe(orders.reduce((n, o) => n + o.qty, 0))
  })

  it('карта дорог связная: из любого кластера есть путь в любой', () => {
    const names = DEFAULT_CLUSTERS.map((c) => c.name)
    for (const [a, b] of CLUSTER_ROADS) expect(names).toEqual(expect.arrayContaining([a, b]))
    for (const name of names) expect([...roadDistances(name).keys()].sort()).toEqual([...names].sort())
  })

  it('ничего не выбрано — всё в Москву; выключена Москва — то, что некуда деть, идёт в ближайший к ней выбранный', () => {
    expect(demand([order('Самара', KZN), order(null, null)], only())).toEqual({ [MSK]: 2 })
    expect(clusterRouter(without(MSK)).home).toBe('Тверь')
    expect(clusterRouter(only(KZN)).nearest('Новый кластер Ozon')).toBe(KZN)
  })

  it('заказы без кластера доставки и отгрузки не теряются: делятся по кластерам товара пропорционально', () => {
    expect(demand([order(KZN, null, 3), order(MSK, null, 1), order(null, null, 4)], DEFAULT_CLUSTERS)).toEqual({ [KZN]: 6, [MSK]: 2 })
    expect(demand([order(null, null, 2)], DEFAULT_CLUSTERS)).toEqual({ [MSK]: 2 })
  })

  it('общим дефицитом — доли по тем же правилам, дефицит делится без остатка и только в выбранные', () => {
    const orders = [order('Самара', KZN, 3), order('Ярославль', 'Ярославль', 1), order(MSK, null, 4)]
    const [d] = buildDistribution([{ article: 'А-1', deficit: 10 } as ReserveRow], orders, without('Самара'))
    expect(Object.fromEntries(d.alloc)).toEqual({ [KZN]: 4, [MSK]: 6 })
    expect(Object.fromEntries(d.shares)).toEqual({ [KZN]: 37.5, [MSK]: 62.5 })
  })

  it('быстро: 200 тысяч заказов раскладываются за доли секунды', () => {
    const names = DEFAULT_CLUSTERS.map((c) => c.name)
    const orders = Array.from({ length: 200_000 }, (_, i) => order(names[i % names.length], names[(i * 7) % names.length], 1, `А-${i % 300}`))
    const reserve = Array.from({ length: 300 }, (_, i) => ({ article: `А-${i}` }) as ReserveRow)
    const t = performance.now()
    const rows = buildClusterDemand(reserve, orders, null, only(MSK, KZN, 'Новосибирск'), { start: DAY, end: DAY, days: 1 }, 1, 1, false)
    expect(performance.now() - t).toBeLessThan(2000)
    expect(rows.reduce((n, r) => n + r.demand, 0)).toBe(200_000)
    expect(new Set(rows.map((r) => r.cluster))).toEqual(new Set([MSK, KZN, 'Новосибирск']))
  })
})

// ---------- отчёты Ozon ----------

const CSV_HEAD = '"Номер заказа";"Номер отправления";"Принят в обработку";"Статус";"Название товара";"SKU";"Артикул";"Количество";"Кластер отгрузки";"Кластер доставки";"Склад отгрузки"'
const csv = (...rows: string[]) => `﻿${CSV_HEAD}\n${rows.join('\n')}\n`

describe('отчёт «Заказы» (CSV)', () => {
  it('день — по Москве: время в отчёте Ozon по UTC', () => {
    const text = csv(
      '"1";"1-1";"2026-12-10 20:59:59";"Доставлен";"Полка ""Лофт""; дуб";"555";"P-1";"2";"Москва, МО и Дальние регионы";"Казань";"ХОРУГВИНО_РФЦ"',
      '"2";"2-1";"2026-12-10 21:00:00";"Отменён";"Полка";"555";"P-1";"1";;;',
    )
    expect(parseOrdersReport(text, 'FBO')).toEqual([
      { article: 'P-1', sku: '555', qty: 2, day: '2026-12-10', status: 'Доставлен', scheme: 'FBO', ship_cluster: MSK, warehouse: 'ХОРУГВИНО_РФЦ', dst_cluster: KZN },
      { article: 'P-1', sku: '555', qty: 1, day: '2026-12-11', status: 'Отменён', scheme: 'FBO', ship_cluster: null, warehouse: null, dst_cluster: null },
    ])
    // как MP Hub — дата из файла как есть
    expect(parseOrdersReport(text, 'FBO', true)[1].day).toBe('2026-12-10')
    expect(readCsv(text)[1][4]).toBe('Полка "Лофт"; дуб')
  })

  it('у FBS «откуда» — склад продавца, как в MP Hub', () => {
    const [line] = parseOrdersReport(csv('"3";"3-1";"2026-12-01 10:00:00";"Доставляется";"Полка";"555";"P-1";"1";"Саратов";"Казань";"Свой склад"'), 'FBS')
    expect(line).toMatchObject({ scheme: 'FBS', ship_cluster: 'Свой склад', warehouse: 'Свой склад', dst_cluster: KZN })
  })

  it('не тот файл — ошибка', () => {
    expect(() => parseOrdersReport('"Артикул";"Цена"\n"P-1";"10"\n', 'FBO')).toThrow(SupplyError)
  })
})

/** Отчёт «Управление остатками» как у Ozon: шапка в две строки, ещё две служебные, данные с пятой. */
function stockFile(goods: Cell[][], places: Cell[][], { dropStatus = false } = {}): Uint8Array {
  const service = (n: number) => [Array(n).fill('Нередактируемое'), Array(n).fill('пояснение')]
  const goodsHead: Cell[][] = [
    ['Артикул', 'Название товара', 'SKU', 'Признак товара', 'Ликвидность', '', '', 'Доступно к продаже', 'Недоступно к продаже', 'Товары в пути', '', ''],
    ['', '', '', '', dropStatus ? '' : 'Статус', 'Дней до конца остатка', 'Среднесуточные продажи за 28 дней\r\n\r\nШтук', '', 'Готовим к продаже', 'В заявках на поставку', 'В поставках в пути', 'Возвращаются от покупателей'],
  ]
  const placesHead: Cell[][] = [
    ['Артикул', 'Название товара', 'SKU', 'Признак товара', 'Кластер', 'Склад', 'Доступно к продаже', 'Недоступно к продаже', 'Товары в пути', '', ''],
    ['', '', '', '', '', '', '', 'Готовим к продаже', 'В заявках на поставку', 'В поставках в пути', 'Возвращаются от покупателей'],
  ]
  return buildXlsx([
    { name: 'Товар-склад', rows: [...placesHead, ...service(11), ...places] },
    { name: 'Товары', rows: [...goodsHead, ...service(12), ...goods] },
  ])
}

describe('отчёт «Управление остатками» (xlsx)', () => {
  it('листы «Товары» и «Товар-склад» по названиям колонок; уценка отсеивается при расчёте', async () => {
    const file = stockFile(
      [
        ['P-1', 'Полка', 3514683637, '', 'Дефицитный', 17, 3.46, 61, 1, 2, 3, 4],
        ['P-1', 'Полка', 3514683637, 'Уценка', 'Дефицитный', 17, 3.46, 1, 0, 0, 0, 0],
      ],
      [
        ['P-1', 'Полка', 3514683637, '', MSK, 'ХОРУГВИНО_РФЦ', 40, 1, 2, 3, 4],
        ['P-1', 'Полка', 3514683637, '', KZN, 'КАЗАНЬ_РФЦ', 21, 0, 0, 0, 0],
        ['P-1', 'Полка', 3514683637, 'Уценка', KZN, 'КАЗАНЬ_РФЦ', 1, 0, 0, 0, 0],
      ],
    )
    const { items, wh } = await parseStockReport(file)
    expect(items[0]).toEqual({ offer: 'P-1', sku: '3514683637', name: 'Полка', status: 'Дефицитный', days_to_end: 17, avg_daily_sales: 3.46, available: 61, preparing: 1, in_requests: 2, in_transit: 3, returning: 4, sign: '' })
    expect(wh.map((w) => [w.cluster, w.warehouse, w.available, w.sign])).toEqual([[MSK, 'ХОРУГВИНО_РФЦ', 40, ''], [KZN, 'КАЗАНЬ_РФЦ', 21, ''], [KZN, 'КАЗАНЬ_РФЦ', 1, 'Уценка']])
    expect(collapseCards(items).map((c) => c.available)).toEqual([61])
    expect(collapseWarehouses(wh).map((w) => [w.cluster, w.available])).toEqual([[MSK, 40], [KZN, 21]])
  })

  it('Ozon убрал колонку — ошибка, а не ноль', async () => {
    await expect(parseStockReport(stockFile([], [], { dropStatus: true }))).rejects.toThrow(/на листе «Товары» нет нужных колонок/)
  })
})

// ---------- экран и настройки ----------

describe('экран и настройки', () => {
  const settings = normalizeSupply({ horizon: 60, requests: 'yes', fbs: true, byCluster: true })
  const window = { from: '2026-11-13', to: '2026-12-10' }

  it('экран показывает то же, что движок: довезти по товарам = по кластерам = в Excel; заказы по кластерам не теряются', () => {
    const { screen, calc } = supplyCalc(fixture, fixture.orders, settings, window)
    const total = calc.distributions.reduce((n, d) => n + d.deficit, 0)
    expect(total).toBeGreaterThan(0)
    expect(screen.total).toBe(total)
    expect(screen.rows.reduce((n, r) => n + r.deficit, 0)).toBe(total)
    expect(supplyByCluster(screen).reduce((n, c) => n + c.total, 0)).toBe(total)
    // все заказы товара за период разнесены по кластерам (округление — до половины штуки на кластер)
    const valid = validOrders(fixture.orders).filter((o) => o.day >= window.from && o.day <= window.to)
    for (const row of screen.rows.filter((r) => r.clusters.length)) {
      const want = valid.filter((o) => o.article === row.offer_id).reduce((n, o) => n + o.qty, 0)
      const got = row.clusters.reduce((n, c) => n + c.demand, 0)
      expect(Math.abs(got - want)).toBeLessThanOrEqual(row.clusters.length / 2)
    }
    // заказ товара без остатков FBO в спрос не идёт
    expect(screen.orders.unknown).toBe(3)
  })

  it('без FBS считаются только заказы FBO', () => {
    const fboOnly = supplyCalc(fixture, fixture.orders, { ...settings, fbs: false }, window)
    expect(fboOnly.orders.every((o) => o.scheme === 'FBO')).toBe(true)
    expect(fboOnly.screen.orders.fbs).toBe(0)
  })

  it('кластеры: только «возить»; хранятся только отличия; прежние приоритет, наценка и комментарий отбрасываются', () => {
    expect(DEFAULT_SUPPLY).toMatchObject({ horizon: 60, requests: 'summary' })
    expect(DEFAULT_SUPPLY).not.toHaveProperty('p1')
    const list = clusterList(DEFAULT_SUPPLY)
    expect(list).toHaveLength(31)
    expect(list.find((c) => c.name === 'Ярославль')).toEqual({ id: 'Ярославль', name: 'Ярославль', included: false, target: MSK, distance: 270 })
    expect(list.find((c) => c.name === KZN)).toMatchObject({ included: true, target: null })
    const edited = normalizeSupply({ clusters: { [MSK]: { priority: 'P2', markup_pct: 0, include: true, note: 'x' }, Самара: { include: false }, Неизвестный: { include: true } } } as never)
    expect(edited.clusters).toEqual({ Самара: { include: false } })
    expect(clusterList(edited).find((c) => c.name === 'Самара')).toMatchObject({ target: KZN, distance: 360 })
    const legacy = normalizeSupply({ excluded: [KZN], prefs: { Казань: { priority: 'P1', markup: 5 } } } as never)
    expect(legacy.clusters[KZN]).toEqual({ include: false })
    expect(legacy.clusters['Ярославль']).toEqual({ include: true })
  })

  it('период заказов: последние N дней вместе с сегодняшним или даты «с — по»', () => {
    expect(supplyWindow(normalizeSupply({ windowDays: 28 }), '2026-12-11')).toEqual({ from: '2026-11-14', to: '2026-12-11', days: 28 })
    expect(supplyWindow(normalizeSupply({ windowMode: 'range', windowFrom: '2026-11-13', windowTo: '2026-12-10' }), '2026-12-11')).toEqual({ from: '2026-11-13', to: '2026-12-10', days: 28 })
  })
})

// ---------- чтение отчётов из кабинета ----------

type Obj = Record<string, any>
const b64 = (bytes: Uint8Array) => {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}
const STOCK_URL = 'https://s3.ozone.ru:7443/s3/som-stocks/report.xlsx?sign=1'

class FakeCabinet implements CabinetPage {
  calls: { path: string; body: Obj; headers: Record<string, string> }[] = []
  files: { url: string; credentials?: string }[] = []
  csv: Record<'fbo' | 'fbs', string> = { fbo: '', fbs: '' }
  fbsStatus = 200
  statusSeen = 0
  stockStatus = 'Completed'
  stockUrl = STOCK_URL
  stock = stockFile([['P-1', 'Полка', 555, '', 'Популярный', 30, 1, 5, 0, 0, 2, 0]], [['P-1', 'Полка', 555, '', KZN, 'КАЗАНЬ_РФЦ', 5, 0, 0, 2, 0]])
  async state(): Promise<PageState> {
    return { url: 'https://seller.ozon.ru/app/dashboard/main', title: 'Кабинет', captcha: false }
  }
  async currentCompany() {
    return { id: '100', name: 'Север' }
  }
  async post(path: string, body: unknown, headers: Record<string, string>): Promise<RawReply> {
    const b = body as Obj
    this.calls.push({ path, body: b, headers })
    const ok = (data: unknown): RawReply => ({ status: 200, text: JSON.stringify(data) })
    if (path === ORDERS_REPORT_PATH) {
      if (b.filter.delivery_schema === 'fbs' && this.fbsStatus !== 200) return { status: this.fbsStatus, text: '{}' }
      return ok({ code: `code-${b.filter.delivery_schema}` })
    }
    if (path === REPORT_STATUS_PATH) return ok({ status: this.statusSeen++ % 2 === 0 ? 'processing' : 'success', error_code: 0, error: '' })
    if (path === REPORT_DOWNLOAD_PATH) {
      const scheme = String(b.code).endsWith('fbs') ? 'fbs' : 'fbo'
      return ok({ result: { content_type: 'csv', file_name: 'r.csv', file_content: b64(new TextEncoder().encode(this.csv[scheme])) } })
    }
    if (path === STOCK_REPORT_PATH) return ok({ reportJobId: 'job-1' })
    if (path === STOCK_STATUS_PATH) return ok({ status: this.stockStatus })
    if (path === STOCK_DOWNLOAD_PATH) return ok({ temporaryDownloadUrl: this.stockUrl })
    return { status: 404, text: '' }
  }
  async getBytes(url: string, _headers: Record<string, string>, credentials?: 'include' | 'omit'): Promise<BytesReply> {
    this.files.push({ url, credentials })
    return { status: 200, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', b64: b64(this.stock) }
  }
  count(path: string): number {
    return this.calls.filter((c) => c.path === path).length
  }
}

describe('чтение отчётов Ozon для расчёта поставки', () => {
  let page: FakeCabinet
  const client = () => new CabinetClient(page, async () => {}, () => {}, async () => {})
  const NOW = Date.parse('2026-12-11T09:00:00Z')
  const opts = { from: '2026-11-14', to: '2026-12-10', fbs: false }

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    resetDbForTests()
    page = new FakeCabinet()
    page.csv.fbo = csv(
      '"1";"1-1";"2026-11-13 20:59:00";"Доставлен";"Полка";"555";"P-1";"5";"Москва, МО и Дальние регионы";"Казань";"ХОРУГВИНО_РФЦ"',
      '"2";"2-1";"2026-11-20 10:00:00";"Доставлен";"Полка";"555";"P-1";"2";"Москва, МО и Дальние регионы";"Казань";"ХОРУГВИНО_РФЦ"',
      '"3";"3-1";"2026-11-20 11:00:00";"Доставлен";"Полка";"555";"P-1";"1";"Москва, МО и Дальние регионы";"Казань";"ХОРУГВИНО_РФЦ"',
      '"4";"4-1";"2026-12-02 10:00:00";"Отменён";"Полка";"555";"P-1";"1";"Москва, МО и Дальние регионы";"Казань";"ХОРУГВИНО_РФЦ"',
      '"6";"6-1";"2026-12-10 22:30:00";"Доставляется";"Полка";"555";"P-1";"4";"Москва, МО и Дальние регионы";"Казань";"ХОРУГВИНО_РФЦ"',
    )
    page.csv.fbs = csv('"5";"5-1";"2026-11-25 10:00:00";"Доставляется";"Полка";"555";"P-1";"3";"Саратов";"Казань";"Свой склад"')
  })

  it('отчёт «Заказы» — за сутки по UTC, как в MP Hub, без данных покупателя; «Управление остатками» — файлом без кук', async () => {
    const text = await syncSupply(client(), '100', opts, () => {}, NOW)
    const order = page.calls.find((c) => c.path === ORDERS_REPORT_PATH)!
    expect(order.body).toEqual({ filter: { processed_at_from: '2026-11-14T00:00:00Z', processed_at_to: '2026-12-10T23:59:59Z', delivery_schema: 'fbo' }, lang: 'RU', with: { analytics_data: true, jewelry_codes: false, customer_data: false }, company_id: '100', sort_dir: 'desc' })
    expect(order.headers['x-o3-company-id']).toBe('100')
    expect(page.count(REPORT_STATUS_PATH)).toBe(2)
    expect(page.files).toEqual([{ url: STOCK_URL, credentials: 'omit' }])
    const plan = (await getPlan('100'))!
    expect(plan).toMatchObject({ v: 4, items: [{ offer: 'P-1', available: 5 }], wh: [{ cluster: KZN, warehouse: 'КАЗАНЬ_РФЦ', in_transit: 2 }] })
    // день — как в файле (UTC), как в MP Hub: 13.11 20:59 — вне периода; 10.12 22:30 (по Москве уже 11.12) — в периоде, 10.12;
    // две одинаковые строки сложены
    expect(plan.orders!.lines.map((o) => [o.day, o.status, o.qty, o.n])).toEqual([['2026-11-20', 'Доставлен', 3, 2], ['2026-12-02', 'Отменён', 1, 1], ['2026-12-10', 'Доставляется', 4, 1]])
    expect(text).toBe('Строк заказов прочитано: 4; строк остатков: 1')
  })

  it('FBS — отдельным отчётом; нет доступа к FBS — расчёт без них, с пометкой', async () => {
    await syncSupply(client(), '100', { ...opts, fbs: true }, () => {}, NOW)
    expect((await getPlan('100'))!.orders!.lines.filter((o) => o.scheme === 'FBS').map((o) => [o.ship_cluster, o.dst_cluster, o.qty])).toEqual([['Свой склад', KZN, 3]])
    page.fbsStatus = 403
    await syncSupply(client(), '100', { ...opts, fbs: true, force: true }, () => {}, NOW)
    expect((await getPlan('100'))!.orders!.note).toMatch(/нет доступа к заказам FBS/)
  })

  it('расчёт по прочитанному: как MP Hub на тех же отчётах', async () => {
    await syncSupply(client(), '100', { ...opts, fbs: true }, () => {}, NOW)
    const settings = normalizeSupply({ fbs: true, horizon: 28, requests: 'yes' })
    await setPref('100', 'supply', settings)
    await setPref('100', 'supply_applied', { settings, from: opts.from, to: opts.to, at: '2026-12-11T09:00:00Z' })
    const data = await getSupply('100')
    const { screen } = supplyCalc(data.stock!, data.orders, data.applied!.settings, data.applied!)
    // Казань: FBO 3 + 4 (10.12 по UTC) + FBS 3 = 10 за 27 дней -> потребность ceil(10/27*28) = 11; остаток 5, едет 2 -> довезти 4
    expect(screen.rows[0].clusters.map((c) => [c.name, c.demand, c.need, c.stock, c.channel, c.deficit])).toEqual([[KZN, 10, 11, 5, 2, 4]])
    expect(screen.orders).toEqual({ fbo: 7, fbs: 3, cancelled: 1, unknown: 0, noCluster: 0 })
  })

  it('ссылка на файл остатков не на сервер файлов Ozon — не открывается', async () => {
    page.stockUrl = 'https://ozone.ru.example.com/s3/report.xlsx'
    await expect(syncSupply(client(), '100', opts, () => {}, NOW)).rejects.toThrow(/не на свой сервер файлов/)
    expect(page.files).toEqual([])
  })

  it('Ozon не смог подготовить отчёт — понятная ошибка', async () => {
    page.stockStatus = 'Failed'
    await expect(syncSupply(client(), '100', opts, () => {}, NOW)).rejects.toThrow(/Ozon не смог подготовить отчёт «Управление остатками»/)
  })

  it('свежее не перечитывается; другой период, FBS или «перечитать» — читается', async () => {
    await syncSupply(client(), '100', opts, () => {}, NOW)
    const calls = page.calls.length
    await syncSupply(client(), '100', opts, () => {}, NOW + 10 * 60_000)
    await syncSupply(client(), '100', { ...opts, from: '2026-11-20' }, () => {}, NOW + 10 * 60_000)
    expect(page.calls.length).toBe(calls)
    await syncSupply(client(), '100', { ...opts, fbs: true }, () => {}, NOW + 10 * 60_000)
    expect(page.count(STOCK_REPORT_PATH)).toBe(1)
    await syncSupply(client(), '100', { ...opts, force: true }, () => {}, NOW + 20 * 60_000)
    expect(page.count(STOCK_REPORT_PATH)).toBe(2)
    await syncSupply(client(), '100', opts, () => {}, NOW + 2 * 3_600_000)
    expect(page.count(STOCK_REPORT_PATH)).toBe(3)
  })

  it('раздел «Заказы» не затронут: в его хранилище расчёт поставки ничего не пишет', async () => {
    await syncSupply(client(), '100', { ...opts, fbs: true }, () => {}, NOW)
    expect(await rowsInRange('100', '2026-01-01', '2026-12-31')).toEqual([])
  })

  it('длинный период читается кусками: отчёт Ozon — не больше трёх месяцев', () => {
    expect(dayChunks('2026-06-01', '2026-11-30', 89)).toEqual([['2026-06-01', '2026-08-28'], ['2026-08-29', '2026-11-25'], ['2026-11-26', '2026-11-30']])
  })

  it('раздел без нажатия «Рассчитать» ничего не читает', async () => {
    const data = await getSupply('100')
    expect(data).toMatchObject({ applied: null, stock: null, orders: [], coverage: null })
    expect(page.calls).toHaveLength(0)
  })
})

// ---------- файлы поставки ----------

describe('файлы поставки', () => {
  const r = run(0)
  const p = SCENARIOS[0]

  it('отчёт Excel — листы MP Hub без «Распределения поставки», склады в остатках и заказах, артикул «=…» — текст', async () => {
    const file = supplyWorkbook({ result: r, orders: fixture.orders, refs: DEFAULT_CLUSTERS, horizon: p.horizon_days, growth: p.growth, requests: p.include_requests })
    const names = ['Резерв под Ozon', 'Остатки по кластерам', 'Заказы (куда доставка)', 'Заказы (откуда отгрузка)', 'По кластерам', 'Методика', 'Продажи по дням']
    const sheets = await readXlsxSheets(file, names)
    expect([...sheets.keys()]).toEqual(names)
    expect((await readXlsxSheets(file, ['Распределение поставки'])).size).toBe(0)
    const reserve = sheets.get('Резерв под Ozon')!
    expect(reserve[0][0]).toBe('Расчёт резерва товара под Ozon')
    expect(reserve[4][0]).toBe('=формула')
    expect(sheets.get('Остатки по кластерам')![3]).toContain('ХОРУГВИНО_РФЦ')
    expect(sheets.get('Заказы (откуда отгрузка)')![3]).toContain('Свой склад')
  })

  it('остатки по кластерам — доступно + в пути (+ заявки, если идут в расчёт); где едет товар — отмечено', () => {
    const NSK = 'Новосибирск'
    const row = (cluster: string, warehouse: string, available: number, in_transit: number, in_requests: number) => ({ article: 'ПИ/1', cluster, warehouse, available, preparing: 1, in_requests, in_transit, returning: 1 })
    const wh = [row(MSK, 'ХОРУГВИНО_РФЦ', 0, 120, 0), row(MSK, 'ЖУКОВСКИЙ_РФЦ', 2, 0, 0), row(NSK, 'НОВОСИБИРСК_3_РФЦ', 1, 0, 40), row(KZN, 'КАЗАНЬ_РФЦ', 0, 0, 0)]
    const yes = stockPivot(wh, ['ПИ/1', 'Нет'], [MSK, NSK, KZN], 'yes')
    expect(yes.meta.map((m) => m.warehouse ?? `${m.cluster} итого`)).toEqual([`${MSK} итого`, 'ЖУКОВСКИЙ_РФЦ', 'ХОРУГВИНО_РФЦ', `${NSK} итого`, 'НОВОСИБИРСК_3_РФЦ', `${KZN} итого`, 'КАЗАНЬ_РФЦ'])
    // «готовим» и возвраты в число не входят: только доступно, в пути и заявки
    expect(yes.rows).toEqual([[122, 2, 120, 41, 41, 0, 0], [0, 0, 0, 0, 0, 0, 0]])
    expect(yes.moving).toEqual([[120, 0, 120, 40, 40, 0, 0], [0, 0, 0, 0, 0, 0, 0]])
    // заявки только в сводке — в число и отметку не идут, как и в расчёт
    const summary = stockPivot(wh, ['ПИ/1'], [MSK, NSK, KZN], 'summary')
    expect(summary.rows).toEqual([[122, 2, 120, 1, 1, 0, 0]])
    expect(summary.moving).toEqual([[120, 0, 120, 0, 0, 0, 0]])
  })

  it('в Excel остатки по кластерам с поставками в пути: число = доступно + в пути + заявки', async () => {
    const file = supplyWorkbook({ result: r, orders: fixture.orders, refs: DEFAULT_CLUSTERS, horizon: p.horizon_days, growth: p.growth, requests: p.include_requests })
    const sheet = (await readXlsxSheets(file, ['Остатки по кластерам'])).get('Остатки по кластерам')!
    expect(sheet[0][0]).toContain('доступно к продаже + в пути и в заявках')
    const header = sheet[3]
    const column = header.indexOf('ХОРУГВИНО_РФЦ')
    const wh = collapseWarehouses(fixture.wh).filter((w) => w.warehouse === 'ХОРУГВИНО_РФЦ')
    let checked = 0
    for (const line of sheet.slice(4)) {
      const w = wh.find((x) => x.article === line[0])
      if (!w) continue
      expect(Number(line[column])).toBe(w.available + w.in_transit + w.in_requests)
      checked += w.in_transit + w.in_requests > 0 ? 1 : 0
    }
    expect(checked).toBeGreaterThan(0)
  })

  it('файлы заявки — как в MP Hub: кластеры первого товара по убыванию, потом справочник; один кластер — один файл', async () => {
    const pack = supplyTemplates(r.distributions, DEFAULT_CLUSTERS, new Date(2026, 11, 11))!
    // Дальний Восток не возим: его заказы без выбранного кластера отгрузки уходят в ближайший выбранный — Красноярск
    expect(pack).toMatchObject({ files: 5, name: 'Шаблоны_поставки_11_12_2026.zip' })
    const one = supplyTemplates([{ article: '=формула', deficit: 28, alloc: new Map([[KZN, 28]]), shares: new Map() }], DEFAULT_CLUSTERS)!
    expect(one.name).toBe('Казань.xlsx')
    expect(await readXlsx(one.data)).toEqual([['артикул', 'имя (необязательно)', 'количество'], ['=формула', '', '28']])
    expect(supplyTemplates([], DEFAULT_CLUSTERS)).toBeNull()
  })
})
