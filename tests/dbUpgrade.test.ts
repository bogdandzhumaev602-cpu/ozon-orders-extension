// Обновление с «Заказы и ДРР для Ozon» 0.3.0: база той же версии 1 открывается новой версией без потерь — магазины,
// заказы и расход на месте, новые таблицы (себестоимость, начисления, остатки, настройки разделов) создаются рядом.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { openDB } from 'idb'
import { expect, it } from 'vitest'
import { DB_NAME, costMap, listShops, putCosts, resetDbForTests, rowsInRange, spendDays } from '../src/core/db'

it('база версии 0.3.0 открывается новой версией без потерь', async () => {
  globalThis.indexedDB = new IDBFactory()
  resetDbForTests()
  // схема базы 0.3.0 — как была
  const old = await openDB(DB_NAME, 1, {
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
  await old.put('shops', { company_id: '7', name: 'Магазин', enabled: true, position: 0 } as never)
  await old.put('postings', { company_id: '7', posting_number: '1-1', sku: '111', offer_id: 'A', order_day: '2026-12-01', qty: 2, price: 1000 } as never)
  await old.put('spend', { company_id: '7', day: '2026-12-01', kop: 12345 } as never)
  old.close()

  expect((await listShops()).map((s) => s.company_id)).toEqual(['7'])
  expect((await rowsInRange('7', '2026-12-01', '2026-12-01')).map((r) => r.posting_number)).toEqual(['1-1'])
  expect(Object.keys(await spendDays('7', '2026-12-01', '2026-12-01'))).toEqual(['2026-12-01'])
  await putCosts('7', [{ offer_id: 'A', cost_kop: 500 }])
  expect((await costMap('7')).get('A')).toBe(500)
})
