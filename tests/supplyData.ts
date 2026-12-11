// Выдуманные остатки и заказы для проверок расчёта поставки. Те же данные прогнаны кодом MP Hub
// (modules/supply/backend/engine): его резерв записан в supply.test.ts как ожидаемый.
import type { OrderLine, StockItem, WarehouseItem } from '../src/core/supplyHub'

const CLUSTERS = ['Москва, МО и Дальние регионы', 'Санкт-Петербург и СЗО', 'Казань', 'Екатеринбург', 'Ярославль', 'Дальний Восток', 'Новый кластер']
const WAREHOUSES: Record<string, string[]> = {
  'Москва, МО и Дальние регионы': ['ХОРУГВИНО_РФЦ', 'НОГИНСК_РФЦ'],
  'Санкт-Петербург и СЗО': ['СПБ_БУГРЫ_РФЦ'],
  Казань: ['КАЗАНЬ_РФЦ'],
  Екатеринбург: ['ЕКАТЕРИНБУРГ_РФЦ_НОВЫЙ'],
  Ярославль: ['ЯРОСЛАВЛЬ_РФЦ'],
  'Дальний Восток': ['ХАБАРОВСК_2_РФЦ'],
  'Новый кластер': ['НОВЫЙ_РФЦ'],
}
const ARTICLES = ['А-1', 'Б-2', 'В-1', '=формула', 'Без продаж', 'Мало']

export function supplyFixture(): { items: StockItem[]; wh: WarehouseItem[]; orders: OrderLine[] } {
  const items: StockItem[] = []
  const wh: WarehouseItem[] = []
  ARTICLES.forEach((article, a) => {
    const skus = article === 'Б-2' ? ['200', '201'] : [String(100 + a)]
    skus.forEach((sku, s) => {
      for (const sign of article === 'А-1' ? ['', 'Уценка'] : article === 'В-1' ? ['', 'Возврат FBS'] : ['']) {
        let total = [0, 0, 0, 0, 0]
        CLUSTERS.forEach((cluster, c) => {
          for (const [w, warehouse] of WAREHOUSES[cluster].entries()) {
            const seed = a * 7 + c * 3 + w * 5 + s * 11 + (sign ? 13 : 0)
            const row = [article === 'Без продаж' ? 2 : (seed * 13) % 23, seed % 9 === 0 ? 2 : 0, seed % 7 === 0 ? 4 : 0, seed % 5 === 0 ? 3 : 0, seed % 11 === 0 ? 1 : 0]
            if (article === 'Мало' && c > 1) row.fill(0)
            total = total.map((v, i) => v + row[i])
            wh.push({ offer: article, sku, cluster, warehouse, available: row[0], preparing: row[1], in_requests: row[2], in_transit: row[3], returning: row[4], sign })
          }
        })
        items.push({ offer: article, sku, name: `${article} товар`, status: a % 2 ? 'Дефицитный' : 'Популярный', days_to_end: 10 + a, avg_daily_sales: 1.5 + a / 4, available: total[0], preparing: total[1], in_requests: total[2], in_transit: total[3], returning: total[4], sign })
      }
    })
  })
  // строка без кластера и склада (выпадает из «Товар-склад», как в MP Hub)
  wh.push({ offer: 'Б-2', sku: '200', cluster: null, warehouse: null, available: 5, preparing: 0, in_requests: 0, in_transit: 0, returning: 0, sign: '' })
  const orders: OrderLine[] = []
  const day = (n: number) => new Date(Date.UTC(2026, 10, 13 + n)).toISOString().slice(0, 10)
  for (let n = 0; n < 28; n++) {
    ARTICLES.forEach((article, a) => {
      if (article === 'Без продаж') return
      const count = article === 'Мало' ? (n === 27 ? 2 : 0) : 1 + ((n * 3 + a) % 4)
      for (let i = 0; i < count; i++) {
        const k = n * 31 + a * 17 + i * 7
        const fbs = k % 9 === 0
        const dst = k % 13 === 0 ? '' : CLUSTERS[k % CLUSTERS.length]
        const ship = fbs ? 'Саратов' : k % 17 === 0 ? '' : CLUSTERS[(k + 1) % 4]
        const warehouse = fbs ? 'Свой склад' : ship ? WAREHOUSES[ship][0] : ''
        const status = k % 10 === 0 ? 'Отменён' : n < 20 ? 'Доставлен' : 'Доставляется'
        const sku = article === 'Б-2' ? (k % 3 === 0 ? '201' : '200') : String(100 + a)
        const qty = 1 + (k % 6 === 0 ? 1 : 0)
        let ship2: string | null = ship || null
        if (fbs && warehouse) ship2 = warehouse
        orders.push({ article, sku, qty, day: day(n), status, scheme: fbs ? 'FBS' : 'FBO', ship_cluster: ship2, warehouse: warehouse || null, dst_cluster: dst || null })
      }
    })
  }
  // заказ товара, которого нет в остатках, — в спрос не идёт
  orders.push({ article: 'Чужой', sku: '999', qty: 3, day: day(5), status: 'Доставлен', scheme: 'FBO', ship_cluster: CLUSTERS[0], warehouse: WAREHOUSES[CLUSTERS[0]][0], dst_cluster: CLUSTERS[1] })
  return { items, wh, orders }
}

/** Наборы параметров проверок (как в форме MP Hub). */
export const SCENARIOS = [
  { horizon_days: 60, growth: 1, by_cluster: true, include_requests: 'yes', window_days: null, window_from: '2026-11-13', window_to: '2026-12-10' },
  { horizon_days: 30, growth: 1.5, by_cluster: true, include_requests: 'summary', window_days: null, window_from: '2026-11-27', window_to: '2026-12-10' },
  { horizon_days: 60, growth: 1, by_cluster: false, include_requests: 'yes', window_days: null, window_from: '2026-11-13', window_to: '2026-12-10' },
  { horizon_days: 45, growth: 1.3, by_cluster: false, include_requests: 'no', window_days: 2, window_from: null, window_to: null },
] as const
