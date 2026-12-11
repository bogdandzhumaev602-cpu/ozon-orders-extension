// Excel без библиотек: записанная книга читается обратно; читается и сжатый файл (как сохраняет сам Excel);
// шаблон себестоимости проходит полный круг: скачали — заполнили — загрузили.
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { costTemplate } from '../src/core/exports'
import { matchCosts, parseMoney, parseProducts, pasteToTable, type ProductInfo } from '../src/core/goods'
import { buildXlsx, columnName, readXlsx, zipFiles } from '../src/core/xlsx'

const product = (offer: string, sku: string, price = 100_000): ProductInfo => ({ offer_id: offer, item_id: `i${sku}`, name: `Товар ${offer}`, skus: [sku], price_kop: price, archived: false, state: 'Готов к продаже' })

describe('xlsx', () => {
  it('буквы колонок', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
  })

  it('книга читается обратно: текст, числа, пустые ячейки, спецзнаки', async () => {
    const bytes = buildXlsx([{ name: 'Лист', rows: [['Артикул', 'Цена', null, 'Заметка'], [{ v: '00123', s: 'text' }, 1234.5, null, 'A & B <c> "д"'], [], ['x']] }])
    expect(await readXlsx(bytes)).toEqual([['Артикул', 'Цена', '', 'Заметка'], ['00123', '1234.5', '', 'A & B <c> "д"'], [], ['x']])
  })

  it('читается сжатый файл', async () => {
    const plain = buildXlsx([{ name: 'S', rows: [['a', 1], ['б', 2]] }])
    // пересобираем тот же архив со сжатием: достаём файлы обратно через чтение невозможно, поэтому сжимаем лист напрямую
    const sheet = '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>привет</t></is></c><c r="C1"><v>7</v></c></row></sheetData></worksheet>'
    const packed = zipFiles([{ name: 'xl/worksheets/sheet1.xml', data: new TextEncoder().encode(sheet) }], (data) => new Uint8Array(deflateRawSync(data)))
    expect(await readXlsx(packed)).toEqual([['привет', '', '7']])
    expect(plain.length).toBeGreaterThan(500)
  })

  it('не Excel — понятная ошибка', async () => {
    await expect(readXlsx(new TextEncoder().encode('просто текст'))).rejects.toThrow(/не файл Excel/)
  })
})

describe('себестоимость', () => {
  const products = [product('A-1', '111'), product('B-2', '222'), product('C-3', '333')]

  it('шаблон: артикул, SKU, пустая себестоимость; заполнили часть, загрузили — пустые пропущены', async () => {
    const table = await readXlsx(costTemplate(products))
    expect(table[0]).toEqual(['Артикул', 'SKU', 'Себестоимость'])
    expect(table.slice(1).map((r) => r.slice(0, 2))).toEqual([['A-1', '111'], ['B-2', '222'], ['C-3', '333']])
    expect(table.slice(1).every((r) => !r[2])).toBe(true)
    table[1][2] = '250,5'
    table[2][2] = '300'
    const result = matchCosts(table, products)
    expect(result.matched).toEqual([{ offer_id: 'A-1', cost_kop: 25_050 }, { offer_id: 'B-2', cost_kop: 30_000 }])
    expect(result.unknown).toEqual([])
  })

  it('вставка из Excel: артикул или SKU и себестоимость', () => {
    const result = matchCosts(pasteToTable('A-1\t1 250,50\n222\t300 ₽\nНЕТ-ТАКОГО\t5\nC-3\tдорого\n'), products)
    expect(result.matched).toEqual([{ offer_id: 'A-1', cost_kop: 125_050 }, { offer_id: 'B-2', cost_kop: 30_000 }])
    expect(result.unknown).toEqual(['НЕТ-ТАКОГО'])
    expect(result.bad).toEqual(['C-3: «дорого»'])
  })

  it('деньги из текста', () => {
    expect(parseMoney('1 234,5')).toBe(123_450)
    expect(parseMoney('')).toBeNull()
    expect(parseMoney('-5')).toBeNull()
  })

  it('товары из ответа кабинета', () => {
    const list = parseProducts([
      { item_id: 9, part_item: { offer_id: 'A-1', name: 'Полка' }, part_sources: { sources: [{ sku: 111 }, { sku: '112' }] }, part_price: { price: { units: '2000', nanos: 500000000 } }, part_status: { texts: { state_name: 'Готов к продаже' } }, part_archive: { is_archived: false } },
      { item_id: 10, part_item: { offer_id: '' } },
    ])
    expect(list).toEqual([{ offer_id: 'A-1', item_id: '9', name: 'Полка', skus: ['111', '112'], price_kop: 200_050, archived: false, state: 'Готов к продаже' }])
  })
})
