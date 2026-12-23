// Финотчёт как в MP Hub. Ожидаемые числа посчитаны кодом финотчёта MP Hub (modules/pnl/backend/engine: service_recalc,
// calc.aggregate_rows, calc.compute_totals, tables.sku_table) на тех же выдуманных строках и вставлены сюда как есть —
// сравнение точное, до последнего знака. Себестоимость — по проданным минус возвращённым штукам (в MP Hub это
// cogs_net_of_returns=True; у Ozon он считает по проданным, расширение — нет). Данных реальных магазинов здесь нет.
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { financeView, monthBounds, monthsOf, pnlTax, shiftMonth, DEFAULT_TAX } from '../src/core/finance'
import { monthNeedsSync } from '../src/core/hub'
import { RECALC_SECTION, calculatePnl, parseChargesReport, recalcNote, spreadServiceRecalc, type EngineRow, type PnlTax, type PnlTotals } from '../src/core/pnl'
import { OZON_DICTIONARY } from '../src/core/pnlDictionary'
import { pnlFileName, pnlPeriod, pnlWorkbook, taxTitle } from '../src/core/pnlReport'
import { buildXlsx, readXlsx, readXlsxSheets } from '../src/core/xlsx'

const SM = 'Услуги маркетплейса и штрафы'
const RAW: [string, string, string, string, string, number, number, number][] = [
  ['Продажи', 'Сумма реализации', '111', 'A-1', 'Товар А', 3, 2220.0, 1000],
  ['Продажи', 'Баллы за скидки', '111', 'A-1', 'Товар А', 0, 300.0, 1000],
  ['Продажи', 'Программы партнёров', '111', 'A-1', 'Товар А', 0, 15.5, 1000],
  [SM, 'Вознаграждение за продажу', '111', 'A-1', 'Товар А', 3, -630.0, 1000],
  [SM, 'Логистика', '111', 'A-1', 'Товар А', 3, -276.0, 1000],
  ['Услуги партнёров', 'Эквайринг', '111', 'A-1', 'Товар А', 3, -26.64, 1000],
  ['Услуги партнёров', 'Доставка до места выдачи', '111', 'A-1', 'Товар А', 3, -93.0, 1000],
  ['Возвраты', 'Возврат суммы реализации', '111', 'A-1', 'Товар А', 1, -740.0, 1000],
  [SM, 'Возврат вознаграждения', '111', 'A-1', 'Товар А', 1, 210.0, 1000],
  ['Возвраты', 'Обратная логистика', '111', 'A-1', 'Товар А', 1, -75.0, 1000],
  ['Продажи', 'Сумма реализации', '222', 'B-2', 'Товар Б', 2, 1480.0, 900],
  [SM, 'Вознаграждение за продажу', '222', 'B-2', 'Товар Б', 2, -378.0, 900],
  [SM, 'Логистика', '222', 'B-2', 'Товар Б', 2, -184.0, 900],
  [SM, 'Продвижение с оплатой за заказ', '222', 'B-2', 'Товар Б', 2, -88.8, 900],
  [SM, 'Пересчёт стоимости услуг', '222', 'B-2', 'Товар Б', 2, 120.37, 900],
  [SM, 'Оплата за клик', '', '', '', 0, -500.0, 0],
  [SM, 'Кросс-докинг', '', '', '', 0, -300.0, 0],
  [SM, 'Размещение на складе', '', '', '', 0, -41.13, 0],
  [SM, 'Экологический сбор 2027', '', '', '', 0, -35.5, 0],
  ['Прочие начисления', 'Странная компенсация', '', '', '', 0, 12.0, 0],
]
const rows = (): EngineRow[] => RAW.map(([group, type, sku, article, name, qty, amount, limit_price]) => ({ group, type, sku, article, name, qty, amount, limit_price }))
const cost = (sku: string): number => (sku === '111' ? 300 : 0)
const calc = (tax: PnlTax, unit = cost) => calculatePnl(rows(), { sections: OZON_DICTIONARY.sections, cost: unit, tax })

describe('«Пересчёт стоимости услуг» раскладывается по услугам из списка Ozon', () => {
  it('k = пересчёт / услуги из списка; копейки — методом наибольших остатков; строка пересчёта уходит', () => {
    const { rows: out, info } = spreadServiceRecalc(rows())
    expect(info).toEqual({ status: 'applied', recalc_total: 120.37, base: 1464.93, k: 0.08216774862962735, k_raw: 0.08216774862962735, distributed: 120.37, remainder: 0, rows_reduced: 7, rows_recalc: 1 })
    expect(out.map((r) => r.amount)).toEqual([2220.0, 300.0, 15.5, -630.0, -253.32, -26.64, -93.0, -740.0, 210.0, -68.84, 1480.0, -378.0, -168.88, -81.5, -458.92, -275.35, -37.75, -35.5, 12.0])
    expect(recalcNote(info)).toBe('Пересчёт стоимости услуг Ozon 120,37 ₽ разложен на услуги из списка Ozon: −8,22% к их стоимости (как в закрывающих документах).')
  })

  it('пересчёта нет — строки не меняются', () => {
    const plain = rows().filter((r) => r.type !== 'Пересчёт стоимости услуг')
    const spread = spreadServiceRecalc(plain)
    expect(spread.rows).toBe(plain)
    expect(spread.info.status).toBe('none')
  })
})

// «По закрывающим документам» — это расчёт MP Hub (пересчёт разложен по услугам); его числа сверяются до последнего знака,
// кроме процентов: они здесь от суммы реализации (2220 + 1480 = 3700), а не от предельной цены.
describe('по закрывающим документам — как MP Hub до последнего знака', () => {
  const common = { revenue_total: 4015.5, returns_abs: 808.84, net_rev: 3206.66, commission_abs: 798.0, acquiring_abs: 26.64, logistics_abs: 790.55, other_abs: 37.75, marketing_total: 540.4200000000001, cogs_total: 600.0, points_amount: 300.0, revenue_return: 740.0, unrec_income: 12.0, unrec_expense: 35.5, limit_revenue: 5800.0, qty_sold: 5, qty_returned: 1, qty_cogs: 4 }
  const pick = (t: PnlTotals) => Object.fromEntries([...Object.keys(common), 'tax_base', 'tax', 'vat', 'margin', 'min_tax_applied'].map((k) => [k, (t as unknown as Record<string, unknown>)[k]]))
  const REALIZATION = 3700

  it('УСН «доходы» 6 %: маржинальность и ДРР — от суммы реализации', () => {
    const r = calc({ system: 'usn', base: 'income', rate: 0.06, vat: 0, vat_deduction: false })
    expect(r.closing.realization).toBe(REALIZATION)
    expect(pick(r.closing.totals)).toEqual({ ...common, tax_base: 2987.5, tax: 179.25, vat: 0.0, margin: 210.54999999999973, min_tax_applied: false })
    expect(r.closing.totals.margin_pct).toBe(210.54999999999973 / REALIZATION)
    expect(r.closing.totals.drr).toBe(540.4200000000001 / REALIZATION)
    expect(r.closing.table.rows.map((x) => [x.sku, x.margin])).toEqual([['111', 333.6999999999998], ['222', 851.62]])
    expect(r.closing.table.rows.map((x) => [x.sku, x.cogs])).toEqual([['111', 600], ['222', 0]])
    expect(r.closing.table.tot_margin).toBe(413.2999999999997)
  })

  it('УСН «доходы минус расходы» 15 %, НДС 5 % без вычета', () => {
    const r = calc({ system: 'usn', base: 'income_minus_expense', rate: 0.15, vat: 0.05, vat_deduction: false })
    expect(pick(r.closing.totals)).toEqual({ ...common, tax_base: 248.10952380952355, tax: 37.21642857142853, vat: 141.69047619047618, margin: 210.89309523809501, min_tax_applied: false })
  })

  it('УСН «доходы минус расходы»: минимальный налог 1 %, если себестоимость съедает прибыль', () => {
    const r = calc({ system: 'usn', base: 'income_minus_expense', rate: 0.15, vat: 0.05, vat_deduction: false }, (sku) => (sku === '111' ? 700 : 0))
    expect(pick(r.closing.totals)).toEqual({ ...common, cogs_total: 1400.0, tax_base: -551.8904761904764, tax: 28.45809523809524, vat: 141.69047619047618, margin: -580.3485714285712, min_tax_applied: true })
  })

  it('ОСНО 25 %, НДС 22 % с вычетом', () => {
    const r = calc({ system: 'osno', base: 'income_minus_expense', rate: 0.25, vat: 0.22, vat_deduction: true })
    expect(pick(r.closing.totals)).toEqual({ ...common, tax_base: 321.67213114754077, tax: 80.41803278688519, vat: 68.12786885245896, margin: 241.25409836065558, min_tax_applied: false })
  })

  it('налог магазина переводится в доли, подпись — как у MP Hub', () => {
    expect(pnlTax({ system: 'usn', base: 'income', rate: 9, vat: 0, vatDeduction: false })).toEqual({ system: 'usn', base: 'income', rate: 0.09, vat: 0, vat_deduction: false })
    expect(taxTitle(pnlTax(DEFAULT_TAX))).toBe('УСН «доходы» 6%')
    expect(taxTitle({ system: 'osno', base: 'income', rate: 0.25, vat: 0.22, vat_deduction: true })).toBe('ОСНО 25%')
  })
})

// Основной отчёт: статьи — как в кабинете Ozon, «Пересчёт стоимости услуг» — отдельной строкой. Итог, налог и прибыль —
// те же, что по закрывающим документам, при любом налоге.
describe('основной отчёт: статьи как в кабинете, пересчёт отдельной строкой', () => {
  const taxes: PnlTax[] = [
    { system: 'usn', base: 'income', rate: 0.06, vat: 0, vat_deduction: false },
    { system: 'usn', base: 'income_minus_expense', rate: 0.15, vat: 0.05, vat_deduction: false },
    { system: 'osno', base: 'income_minus_expense', rate: 0.25, vat: 0.22, vat_deduction: true },
  ]
  for (const tax of taxes) {
    it(`прибыль, налог и все расходы — как по закрывающим документам (${tax.system} ${tax.base})`, () => {
      const r = calc(tax)
      for (const key of ['margin', 'tax', 'vat', 'tax_base', 'all_mp_expenses'] as const) expect(r.totals[key]).toBeCloseTo(r.closing.totals[key], 6)
    })
  }

  it('реклама, логистика, возвраты — как в кабинете; ДРР от предельной по ним; пересчёт 120,37 отдельно', () => {
    const r = calc(taxes[0])
    expect(r.totals.service_recalc).toBe(120.37)
    // реклама: 88,80 за заказ + 500 за клик — без уменьшения на 8,22 %
    expect(r.totals.marketing_total).toBe(588.8)
    expect(r.totals.drr).toBe(588.8 / 5800)
    // возвраты: 740 + обратная логистика 75 (по закрывающим — 68,84)
    expect(r.totals.returns_abs).toBe(815)
    expect(r.totals.margin_pct).toBeCloseTo(210.55 / 5800, 9)
    // контрольная сумма = «Итого» кабинета: со строкой пересчёта
    expect(r.totalCheck).toBe(989.8)
    // пересчёт — не неопознанное
    expect(r.unknown.map((u) => u.type)).toEqual(['Экологический сбор 2027', 'Странная компенсация'])
    expect(r.pairs.filter((x) => x.section === RECALC_SECTION).map((x) => [x.type, x.count, x.amount])).toEqual([['Пересчёт стоимости услуг', 1, 120.37]])
    // у товаров — своя доля пересчёта, прибыль та же, что по закрывающим
    expect(r.table.rows.map((x) => x.sku)).toEqual(['111', '222'])
    r.table.rows.forEach((x) => expect(x.margin).toBeCloseTo(r.closing.table.rows.find((c) => c.sku === x.sku)!.margin, 9))
    expect((r.table.rows.reduce((n, x) => n + (x.recalc ?? 0), 0) + (r.table.cab_recalc ?? 0))).toBeCloseTo(120.37, 9)
    expect(r.table.tot_margin).toBeCloseTo(413.3, 9)
  })
})

describe('экран', () => {
  it('прибыль, маржинальность от предельной цены, товары без себестоимости, общие расходы, неопознанное', () => {
    const r = calc({ system: 'usn', base: 'income', rate: 0.06, vat: 0, vat_deduction: false })
    const view = financeView(r, (_article, sku) => (sku === '111' ? 30_000 : null))
    expect(view.totals.margin).toBe(21_055)
    // себестоимость: 300 ₽ × (3 продано − 1 возвращена) у A-1; у B-2 её нет
    expect(view.totals.cogs).toBe(60_000)
    expect([view.totals.sold, view.totals.returned, view.totals.cogs_qty]).toEqual([5, 1, 4])
    expect(view.skus.map((s) => [s.offer_id, s.cogs])).toEqual([['A-1', 60_000], ['B-2', 0]])
    expect(view.totals.limit_revenue).toBe(580_000)
    expect(view.totals.margin_pct).toBeCloseTo(210.55 / 5800, 12)
    expect(view.missingCosts.map((m) => m.offer_id)).toEqual(['B-2'])
    expect(view.skus.map((s) => [s.offer_id, s.margin, s.margin_pct])).toEqual([
      ['A-1', 33_370, 333.6999999999998 / 4000],
      ['B-2', 85_162, 851.62 / 1800],
    ])
    // сумма прибыли товаров и общих расходов = прибыль до налога по «Итогам по SKU»
    expect(view.skus.reduce((n, s) => n + s.margin, 0) + view.cabinet!.margin).toBe(41_330)
    expect(view.unknown.map((u) => u.type)).toEqual(['Экологический сбор 2027', 'Странная компенсация'])
    // пересчёт: отдельной строкой; доли товаров и кабинета складываются в него
    expect(view.totals.recalc).toBe(12_037)
    expect(view.skus.reduce((n, s) => n + s.recalc, 0) + view.cabinet!.recalc).toBe(12_037)
    expect(view.accruals.find((a) => a.section === RECALC_SECTION)).toMatchObject({ sectionTitle: 'Пересчёт стоимости услуг', kop: 12_037 })
    expect(view.totals.marketing).toBe(58_880)
    expect(view.totals.closing.marketing).toBe(54_042)
    expect(view.totals.closing.realization).toBe(370_000)
    expect(view.sections.map((s) => s.title).slice(0, 3)).toEqual(['Выручка', 'Возвраты', 'Комиссия маркетплейса'])
  })
})

describe('«Отчёт по начислениям» из кабинета', () => {
  it('колонки по названиям, номер дня Excel, SKU без «.0», пустые строки пропускаются', async () => {
    const head = ['ID начисления', 'Дата начисления', 'Группа услуг', 'Тип начисления', 'Артикул', 'SKU', 'Название товара', 'Количество', 'Предельная цена', 'Сумма итого, руб.']
    const file = buildXlsx([
      {
        name: 'Отчёт',
        rows: [
          ['Период: 10.12.2026-10.12.2026'],
          head,
          ['1-1', 46366, 'Продажи', 'Сумма реализации', 'A-1', '111.0', 'Товар А', 2, 1000, 1480.5],
          ['1-2', 46366, SM, 'Оплата за клик', '', '', '', 0, 0, -12.3],
          [],
          ['1-3', '09.12.2026', 'Услуги партнёров', 'Эквайринг', 'A-1', 111, 'Товар А', 2, 1000, '-17,77'],
        ],
      },
    ])
    const parsed = await parseChargesReport(file)
    expect(parsed.rows).toEqual([
      ['2026-12-10', 'Продажи', 'Сумма реализации', '111', 2, 148_050, 100_000],
      ['2026-12-10', SM, 'Оплата за клик', '', 0, -1230, 0],
      ['2026-12-09', 'Услуги партнёров', 'Эквайринг', '111', 2, -1777, 100_000],
    ])
    expect(parsed.items).toEqual({ '111': ['A-1', 'Товар А'] })
  })

  it('не тот файл — ошибка, а не ноль', async () => {
    await expect(parseChargesReport(buildXlsx([{ name: 'x', rows: [['что-то другое']] }]))).rejects.toThrow(/незнакомом виде/)
  })

  it('месяц, записанный до перехода на отчёт, перечитывается', () => {
    const now = Date.parse('2026-12-11T09:00:00Z')
    expect(monthNeedsSync({ through: '2026-11-30', loaded_at: '2026-12-05T00:00:00Z', v: 2 }, '2026-11', now)).toBe(true)
    expect(monthNeedsSync({ through: '2026-11-30', loaded_at: '2026-12-11T00:00:00Z', v: 3 }, '2026-11', now)).toBe(false)
  })
})

describe('Excel финотчёта', () => {
  it('листы MP Hub и «По закрывающим документам»; «Сводная» — статьи как в кабинете, пересчёт отдельной строкой', async () => {
    const r = calc({ system: 'usn', base: 'income', rate: 0.06, vat: 0, vat_deduction: false })
    const period = pnlPeriod('2026-12-01', '2026-12-11')
    expect(period).toBe('01.12.2026 – 11.12.2026')
    const bytes = pnlWorkbook(r, period)
    const sheet = await readXlsx(bytes)
    expect(sheet[0][0]).toBe('ФИНАНСОВЫЙ ОТЧЁТ OZON')
    expect(sheet[1][0]).toBe('Период: 01.12.2026 – 11.12.2026   ·   УСН «доходы» 6%   ·   НДС: 0%')
    // без поясняющих строк: после периода — пустая строка и сразу маржа
    expect(sheet[2].every((c) => !c)).toBe(true)
    expect(sheet[3][0]).toBe('МАРЖА (ЧИСТАЯ ПРИБЫЛЬ)')
    expect(sheet.find((row) => row[0] === 'ВЫРУЧКА ПО ПРЕДЕЛЬНОЙ ЦЕНЕ')?.[1]).toBe('5800')
    for (const row of sheet.filter((x) => x[0] === 'МАРЖА (ЧИСТАЯ ПРИБЫЛЬ)')) expect(Number(row[1])).toBeCloseTo(210.55, 9)
    expect(sheet.find((row) => String(row[0]).trim().startsWith('Себестоимость реализ.'))?.slice(0, 2)).toEqual(['    Себестоимость реализ. продукции (4 шт без возвратов)', '-600'])
    expect(sheet.find((row) => row[0] === '    Пересчёт стоимости услуг (уменьшает расходы маркетплейса)')?.[1]).toBe('120.37')
    expect(sheet.find((row) => row[0] === 'Статья')?.[2]).toBe('% от предельной')
    const names = ['Сводная', 'По закрывающим документам', 'ИТОГИ по SKU', 'Подробно', 'Неопознанное']
    const sheets = await readXlsxSheets(bytes, names)
    expect([...sheets.keys()]).toEqual(names)
    const closing = sheets.get('По закрывающим документам')!
    expect(closing[0][0]).toBe('ПО ЗАКРЫВАЮЩИМ ДОКУМЕНТАМ')
    expect(closing[3][0]).toBe('МАРЖА (ЧИСТАЯ ПРИБЫЛЬ)')
    expect(closing.find((row) => row[0] === 'СУММА РЕАЛИЗАЦИИ')?.[1]).toBe('3700')
    expect(closing.find((row) => row[0] === 'Статья')?.[2]).toBe('% от реализации')
    expect(closing.some((row) => String(row[0]).trim().startsWith('Пересчёт стоимости услуг'))).toBe(false)
    expect(closing.filter((row) => row[0] === 'МАРЖА (ЧИСТАЯ ПРИБЫЛЬ)').map((row) => row[1])).toEqual(['210.5499999999997', '210.5499999999997'])
    expect(sheets.get('ИТОГИ по SKU')![3]).toContain('Пересчёт услуг')
    expect(pnlFileName('Мой магазин', period)).toBe('PnL_Мой_магазин_01.12.2026_–_11.12.2026.xlsx')
  })
})

describe('сторно продаж', () => {
  // как в отчёте Ozon: у сторно сумма и предельная цена с минусом, количество — с плюсом
  const sale = (sku: string, sign: 1 | -1): EngineRow => ({ group: 'Продажи', type: 'Выручка', sku, article: sku, name: sku, qty: 1, amount: sign * 193.58, limit_price: sign * 300 })
  const back: EngineRow = { group: 'Возвраты', type: 'Возврат выручки', sku: 'В', article: 'В', name: 'В', qty: 1, amount: -193.58, limit_price: -300 }
  const of = (list: EngineRow[]) => calculatePnl(list, { sections: OZON_DICTIONARY.sections, cost: () => 100, tax: { system: 'usn', base: 'income', rate: 0.06, vat: 0, vat_deduction: false } })

  it('+1 −1 +1 — одна штука и одна себестоимость; +1 −1 — ноль', () => {
    const r = of([sale('А', 1), sale('А', -1), sale('А', 1), sale('Б', 1), sale('Б', -1)])
    expect(r.table.rows.map((x) => [x.sku, x.qty, x.cogs])).toEqual([['А', 1, 100], ['Б', 0, 0]])
    expect([r.totals.qty_sold, r.totals.cogs_total]).toEqual([1, 100])
    expect(r.totals.revenue_total).toBeCloseTo(193.58, 9)
    expect(r.totals.limit_revenue).toBe(300)
  })

  it('возврат покупателя — не сторно: продажа остаётся, возврат отдельно', () => {
    const r = of([sale('В', 1), back])
    expect([r.totals.qty_sold, r.totals.qty_returned, r.totals.cogs_total]).toEqual([1, 1, 0])
  })
})

describe('периоды', () => {
  it('месяцы отрезка и границы месяца', () => {
    expect(monthsOf('2026-11-20', '2027-01-03')).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(monthBounds('2028-02')).toEqual({ first: '2028-02-01', last: '2028-02-29' })
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  })
})
