// Excel финотчёта — те же четыре листа, что у MP Hub («Сводная», «ИТОГИ по SKU», «Подробно», «Неопознанное»): колонки,
// цвета, формат чисел, закрепление, объединённые ячейки и подписи перенесены из modules/pnl/backend/engine/excel.py.
// Числа — из того же расчёта, что на экране (pnl.ts). Нет только двух всплывающих примечаний к ячейкам.
import { CABINET_KEY, orderedSections, pySum, recalcMainNote, subSum, type Charge, type PnlConfig, type PnlReport, type PnlTax, type PnlTotals } from './pnl'
import { buildXlsx, columnName, type Cell, type RichStyle, type Sheet } from './xlsx'

const FONT = 'Calibri'
const TITLE = '263238'
const SUBTITLE = '607D8B'
const BG_LIGHT = 'F5F5F5'
const BG_ALT = 'FAFAFA'
const MARGIN = '1B5E20'
const OTHER = 'C62828'
const CABINET = '455A64'
const COGS = '546E7A'
const MARKETING = '6A1B9A'
const TAX = '4E342E'
const WHITE = 'FFFFFF'
const GREY = '616161'
const MONEY = '#,##0;[Red]-#,##0;-'
const PCT = '0.0%;[Red]-0.0%;-'
const INT = '#,##0'

/** Цвет словаря («FF2E7D32») -> RRGGBB. */
const rgb = (color: string): string => (color.length === 8 ? color.slice(2) : color)

interface W {
  bold?: boolean
  size?: number
  color?: string
  bg?: string
  fmt?: string
  align?: 'left' | 'center' | 'right'
  wrap?: boolean
  border?: boolean
  italic?: boolean
}

/** Лист в построении: ячейки по номеру строки и колонки (с 1), как в openpyxl. */
class Book {
  cells = new Map<number, Map<number, Cell>>()
  merges: string[] = []
  heights: Record<number, number> = {}
  widths: number[] = []

  /** _w MP Hub: значение и оформление ячейки (шрифт Calibri 11, рамка E0E0E0, по центру). */
  w(r: number, c: number, value: string | number | null, o: W = {}): void {
    const style: RichStyle = {
      font: FONT,
      size: o.size ?? 11,
      color: o.color ?? '212121',
      align: o.align ?? 'center',
      valign: 'center',
      ...(o.bold ? { bold: true } : {}),
      ...(o.italic ? { italic: true } : {}),
      ...(o.bg ? { fill: o.bg } : {}),
      ...(o.fmt ? { fmt: o.fmt } : {}),
      ...(o.wrap ? { wrap: true } : {}),
      ...(o.border === false ? {} : { border: true, borderColor: 'E0E0E0' }),
    }
    this.set(r, c, { v: value, s: style })
  }

  /** _fill_row MP Hub: заливка ячеек строки (значение не трогается). */
  fill(r: number, from: number, to: number, bg: string): void {
    for (let c = from; c <= to; c++) {
      const have = this.cells.get(r)?.get(c)
      const value = have && typeof have === 'object' ? have.v : null
      this.set(r, c, { v: value ?? '', s: { font: FONT, size: 11, fill: bg } })
    }
  }

  merge(r1: number, c1: number, r2: number, c2: number): void {
    this.merges.push(`${columnName(c1 - 1)}${r1}:${columnName(c2 - 1)}${r2}`)
  }

  private set(r: number, c: number, cell: Cell): void {
    let row = this.cells.get(r)
    if (!row) {
      row = new Map()
      this.cells.set(r, row)
    }
    row.set(c, cell)
  }

  sheet(name: string, freezeAt: string): Sheet {
    const last = Math.max(0, ...this.cells.keys())
    const rows: Cell[][] = []
    for (let r = 1; r <= last; r++) {
      const row = this.cells.get(r)
      const width = row ? Math.max(...row.keys()) : 0
      rows.push(Array.from({ length: width }, (_, i) => row?.get(i + 1) ?? null))
    }
    return { name, rows, widths: this.widths, merges: this.merges, heights: this.heights, freezeAt, grid: false }
  }
}

// ---------- подписи налога (taxes.py, tables.py) ----------

/** Число как формат «g» в Python: до 6 значащих цифр без хвостовых нулей. */
const gfmt = (x: number): string => String(Number(x.toPrecision(6)))

/** «УСН «доходы» 6%», «УСН «доходы минус расходы» 15%», «ОСНО 25%». */
export function taxTitle(tax: PnlTax): string {
  const system = tax.system === 'osno' ? 'ОСНО' : 'УСН'
  const rate = gfmt((Number(tax.rate) || 0) * 100)
  if (tax.system === 'osno') return `${system} ${rate}%`
  return `${system} «${tax.base === 'income_minus_expense' ? 'доходы минус расходы' : 'доходы'}» ${rate}%`
}

function taxBaseLabel(tax: PnlTax): string {
  if (tax.system === 'osno') return 'Налоговая база (прибыль без НДС: доходы минус расходы и себестоимость минус НДС к уплате)'
  let note = tax.base === 'income_minus_expense' ? 'доходы минус расходы' : 'как в отчёте о реализации: выручка и партнёрские программы минус их возвраты, без баллов, плюс прочие и неопознанные доходы'
  if ((Number(tax.vat) || 0) > 0) note += ', без НДС'
  return `Налоговая база (${note})`
}

const spaced = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

/** Имя файла как у MP Hub: PnL_<магазин>_<период>.xlsx. */
export function pnlFileName(shop: string, period: string): string {
  const safe = (text: string) => text.replace(/[\\/:*?"<>|\r\n\t]+/g, '-').replace(/^[ .]+|[ .]+$/g, '') || 'report'
  return `PnL_${safe((shop || 'кабинет').replace(/ /g, '_'))}_${safe((period || 'отчёт').replace(/ /g, '_').replace(/\//g, '-'))}.xlsx`
}

/** Период как у MP Hub: «01.12.2026 – 11.12.2026». */
export const pnlPeriod = (from: string, to: string): string => {
  const ru = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
  return `${ru(from)} – ${ru(to)}`
}

/** Лист «Сводная» (build_workbook MP Hub): основной — статьи как в кабинете, пересчёт отдельной строкой, проценты от
 *  предельной цены; «по закрывающим документам» — пересчёт разложен по статьям, проценты от суммы реализации. */
interface SummaryOpts {
  title: string
  sheet: string
  note: string | null
  incomplete: string | null
  top: [string, number] | null
  pctLabel: string
  pctBase: number
  recalc: number
}

function summarySheet(charges: Map<string, Charge>, totals: PnlTotals, cfg: PnlConfig, period: string, o: SummaryOpts): Sheet {
  const tax = cfg.tax
  const vatRate = Number(tax.vat) || 0
  const taxLabel = taxTitle(tax) || '—'
  const vatLabel = vatRate > 0 ? `НДС ${(vatRate * 100).toFixed(0)}%` : 'НДС: 0%'
  const ws = new Book()
  ws.widths = [52, 18, 14]
  let r = 1
  ws.w(r, 1, o.title, { bold: true, size: 18, color: WHITE, bg: TITLE, align: 'left', border: false })
  ws.fill(r, 2, 3, TITLE)
  ws.merge(r, 1, r, 3)
  ws.heights[r] = 36
  r++
  ws.w(r, 1, `Период: ${period || '—'}   ·   ${taxLabel}   ·   ${vatLabel}`, { size: 11, color: WHITE, bg: SUBTITLE, align: 'left', border: false })
  ws.fill(r, 2, 3, SUBTITLE)
  ws.merge(r, 1, r, 3)
  ws.heights[r] = 22
  r++
  if (o.incomplete) {
    ws.w(r, 1, `ВНИМАНИЕ. ${o.incomplete.replace(/\n/g, ' ')}`, { bold: true, size: 11, color: WHITE, bg: OTHER, align: 'left', wrap: true, border: false })
    ws.fill(r, 2, 3, OTHER)
    ws.merge(r, 1, r, 3)
    ws.heights[r] = 96
    r++
  }
  if (o.note) {
    ws.w(r, 1, o.note, { italic: true, size: 10, color: GREY, align: 'left', wrap: true, border: false })
    ws.merge(r, 1, r, 3)
    ws.heights[r] = 48
    r++
  }
  r++
  const net = totals.net_rev
  // база процентов: предельная цена (основной лист) или сумма реализации (закрывающие документы); нет её — нетто
  const base = o.pctBase || net
  const marginRow = () => {
    ws.w(r, 1, 'МАРЖА (ЧИСТАЯ ПРИБЫЛЬ)', { bold: true, size: 14, color: WHITE, bg: MARGIN, align: 'left' })
    ws.w(r, 2, totals.margin, { bold: true, size: 14, color: WHITE, bg: MARGIN, fmt: MONEY })
    ws.w(r, 3, totals.margin_pct, { bold: true, size: 14, color: WHITE, bg: MARGIN, fmt: PCT })
    ws.heights[r] = 32
  }
  marginRow()
  r++
  ws.w(r, 1, '    ДРР (доля рекламных расходов)', { italic: true, color: GREY, align: 'left' })
  ws.w(r, 2, totals.drr, { italic: true, color: GREY, fmt: PCT })
  ws.w(r, 3, '', { border: false })
  r++
  if (o.top) {
    ws.w(r, 1, o.top[0], { bold: true, size: 12, color: WHITE, bg: TITLE, align: 'left' })
    ws.w(r, 2, o.top[1], { bold: true, size: 12, color: WHITE, bg: TITLE, fmt: MONEY })
    ws.w(r, 3, '', { border: false })
    ws.heights[r] = 24
    r++
  }
  r++
  ws.w(r, 1, 'Статья', { bold: true, size: 11, color: WHITE, bg: TITLE, align: 'left' })
  ws.w(r, 2, 'Сумма, ₽', { bold: true, size: 11, color: WHITE, bg: TITLE })
  ws.w(r, 3, o.pctLabel, { bold: true, size: 11, color: WHITE, bg: TITLE })
  ws.heights[r] = 22
  r++
  const section = (label: string, color: string) => {
    ws.w(r, 1, label, { bold: true, size: 11, color: WHITE, bg: color, align: 'left' })
    ws.w(r, 2, '', { bg: color })
    ws.w(r, 3, '', { bg: color })
    ws.heights[r] = 20
    r++
  }
  const line = (label: string, value: number, sign = 1, base: number | null = null, bold = false, bg: string | undefined = undefined, indent = true) => {
    const v = value * sign
    ws.w(r, 1, indent ? `    ${label}` : label, { bold, align: 'left', bg })
    ws.w(r, 2, v, { bold, fmt: MONEY, bg })
    if (base) ws.w(r, 3, v / base, { bold, fmt: PCT, bg })
    else ws.w(r, 3, '', { bg })
    r++
  }
  for (const [secId, sec] of orderedSections(cfg.sections)) {
    section(sec.title, sec.color ? rgb(sec.color) : sec.source === 'ads' ? MARKETING : CABINET)
    let secTotal = 0.0
    for (const [subId, sub] of Object.entries(sec.subcategories)) {
      const val = subSum(charges, subId)
      if (Math.abs(val) < 0.01) continue
      line(sub.label, val, 1, base)
      secTotal += val
    }
    line(`Итого: ${sec.title}`, secTotal, 1, base, true, BG_LIGHT, false)
    if (secId === 'returns') {
      ws.w(r, 1, 'НЕТТО-ВЫРУЧКА', { bold: true, size: 12, color: WHITE, bg: TITLE, align: 'left' })
      ws.w(r, 2, net, { bold: true, size: 12, color: WHITE, bg: TITLE, fmt: MONEY })
      ws.w(r, 3, base ? net / base : 0, { bold: true, size: 12, color: WHITE, bg: TITLE, fmt: PCT })
      ws.heights[r] = 24
      r += 2
      section('СЕБЕСТОИМОСТЬ', COGS)
      line(`Себестоимость реализ. продукции (${spaced(totals.qty_sold)} шт)`, totals.cogs_total, -1, base)
      line('Итого Себестоимость', totals.cogs_total, -1, base, true, BG_LIGHT, false)
    }
  }
  if (Math.abs(totals.other_income) >= 0.005) line('Прочие доходы (статьи-доходы выше)', totals.other_income, 1, base, true, BG_LIGHT, false)
  if (totals.unrec_income > 0 || totals.unrec_expense > 0) {
    section('НЕОПОЗНАННЫЕ НАЧИСЛЕНИЯ И УДЕРЖАНИЯ', OTHER)
    ws.w(r, 1, '    Детализация на листе «Неопознанное»', { italic: true, color: GREY, align: 'left' })
    ws.w(r, 2, '')
    ws.w(r, 3, '')
    r++
    if (totals.unrec_income > 0) line('Неопознанные начисления (доход)', totals.unrec_income, 1, base)
    if (totals.unrec_expense > 0) line('Неопознанные удержания (расход)', totals.unrec_expense, -1, base)
  }
  if (Math.abs(o.recalc) >= 0.005) {
    section('ПЕРЕСЧЁТ СТОИМОСТИ УСЛУГ', OTHER)
    line(o.recalc > 0 ? 'Пересчёт стоимости услуг (уменьшает расходы маркетплейса)' : 'Пересчёт стоимости услуг (увеличивает расходы маркетплейса)', o.recalc, 1, base)
  }
  const all = totals.all_mp_expenses
  const ctrl = totals.revenue_total - all
  ws.w(r, 1, 'ВСЕ РАСХОДЫ МАРКЕТПЛЕЙСА', { bold: true, color: WHITE, bg: TITLE, align: 'left' })
  ws.w(r, 2, -all, { bold: true, color: WHITE, bg: TITLE, fmt: MONEY })
  ws.w(r, 3, base ? -all / base : 0, { bold: true, color: WHITE, bg: TITLE, fmt: PCT })
  ws.heights[r] = 22
  r++
  ws.w(r, 1, 'Контрольная сумма', { bold: true, align: 'left', bg: BG_LIGHT })
  ws.w(r, 2, ctrl, { bold: true, fmt: MONEY, bg: BG_LIGHT })
  ws.w(r, 3, base ? ctrl / base : 0, { bold: true, fmt: PCT, bg: BG_LIGHT })
  r += 2
  section('НАЛОГИ', TAX)
  ws.w(r, 1, `    ${taxBaseLabel(tax)}`, { italic: true, color: GREY, align: 'left' })
  ws.w(r, 2, totals.tax_base, { italic: true, color: GREY, fmt: MONEY })
  ws.w(r, 3, '')
  r++
  line(taxLabel + (totals.min_tax_applied ? ' (минимальный налог 1 % дохода)' : ''), totals.tax, -1, base)
  if (totals.vat > 0) line(vatLabel, totals.vat, -1, base)
  line('Итого Налоги', totals.tax + totals.vat, -1, base, true, BG_LIGHT, false)
  r++
  marginRow()
  r += 2
  section('ОПЕРАЦИОННЫЕ ПОКАЗАТЕЛИ', CABINET)
  const qs = totals.qty_sold
  const qr = totals.qty_returned
  const sales = subSum(charges, 'sales')
  for (const [label, value, fmt] of [
    ['    Продано, шт', qs, INT],
    ['    Возвратов, шт', qr, INT],
    ['    % возвратов (штук)', qs ? qr / qs : 0, PCT],
    ['    Средний чек', qs ? sales / qs : 0, MONEY],
    ['    Маржа на единицу', qs ? totals.margin / qs : 0, MONEY],
  ] as [string, number, string][]) {
    ws.w(r, 1, label, { align: 'left' })
    ws.w(r, 2, value, { fmt })
    ws.w(r, 3, '')
    r++
  }
  return ws.sheet(o.sheet, `A${7 + (o.incomplete ? 1 : 0) + (o.note ? 1 : 0)}`)
}

/** Книга Excel финотчёта (build_workbook MP Hub для Ozon). note — справка о раскладке пересчёта стоимости услуг (для листа
 *  «По закрывающим документам»). */
export function pnlWorkbook(report: PnlReport, period: string, note: string | null): Uint8Array {
  const { charges, totals, table, cfg, unknown } = report
  const incomplete = report.incomplete
  const sheets: Sheet[] = []

  // =============== ЛИСТ 1: СВОДНАЯ (как в кабинете) и ЛИСТ «ПО ЗАКРЫВАЮЩИМ ДОКУМЕНТАМ» ===============
  const limit = totals.limit_revenue > 0
  sheets.push(
    summarySheet(charges, totals, cfg, period, {
      title: 'ФИНАНСОВЫЙ ОТЧЁТ OZON',
      sheet: 'Сводная',
      note: recalcMainNote(totals.service_recalc),
      incomplete,
      top: limit ? ['ВЫРУЧКА ПО ПРЕДЕЛЬНОЙ ЦЕНЕ', totals.limit_revenue] : null,
      pctLabel: limit ? '% от предельной' : '% от нетто',
      pctBase: totals.pct_base,
      recalc: totals.service_recalc,
    }),
  )
  sheets.push(
    summarySheet(report.closing.charges, report.closing.totals, cfg, period, {
      title: 'ПО ЗАКРЫВАЮЩИМ ДОКУМЕНТАМ',
      sheet: 'По закрывающим документам',
      note: `Ориентировочно как в закрывающих документах: «Пересчёт стоимости услуг» разложен по статьям, проценты — от суммы реализации (предельной цены в закрывающих документах нет). Итог и маржа — те же, что на листе «Сводная».${note ? ` ${note}` : ''}`,
      incomplete: null,
      top: ['СУММА РЕАЛИЗАЦИИ', report.closing.realization],
      pctLabel: '% от реализации',
      pctBase: report.closing.realization,
      recalc: 0,
    }),
  )

  // =============== ЛИСТ 2: ИТОГИ ПО SKU ===============
  {
    const ws = new Book()
    const exp = table.sections
    // пересчёт стоимости услуг — своей колонкой: статьи как в кабинете, маржа товара уже с его долей пересчёта
    const hasRecalc = Math.abs(table.tot_recalc ?? 0) >= 0.005
    const headers = ['Артикул', 'SKU', 'Название', 'Себес/ед', 'Продано', 'Возвр.', 'Выручка', 'Возвраты', 'Нетто', 'Себес-ть', 'Маркетинг']
    for (const [, s] of exp) headers.push((s.title.charAt(0).toUpperCase() + s.title.slice(1).toLowerCase()).slice(0, 20))
    if (hasRecalc) headers.push('Пересчёт услуг')
    headers.push('Маржа', 'Маржинал.', 'ДРР')
    ws.widths = [22, 13, 30, 10, 9, 9, 12, 12, 12, 12, 12, ...exp.map(() => 14), ...(hasRecalc ? [14] : []), 13, 11, 10]
    ws.w(1, 1, `ИТОГИ ПО SKU  ·  ${period || ''}`, { bold: true, size: 14, color: WHITE, bg: TITLE, align: 'left', border: false })
    ws.fill(1, 2, headers.length, TITLE)
    ws.merge(1, 1, 1, headers.length)
    ws.heights[1] = 26
    ws.w(2, 1, 'Общекабинетные расходы (SKU пустой) отдельной строкой ниже. Ранжировано по нетто-выручке.', { italic: true, size: 10, color: GREY, align: 'left', border: false })
    for (let c = 2; c <= headers.length; c++) ws.w(2, c, '', { border: false })
    ws.merge(2, 1, 2, headers.length)
    headers.forEach((h, i) => ws.w(4, i + 1, h, { bold: true, size: 10, color: WHITE, bg: TITLE, wrap: true }))
    ws.heights[4] = 36
    const totBase = table.tot_limit || table.tot_net
    const head: W = { bold: true, color: WHITE, bg: TITLE }
    ws.w(5, 1, 'ИТОГО по кабинету', { ...head, align: 'left' })
    ws.merge(5, 1, 5, 4)
    ws.w(5, 5, totals.qty_sold, { ...head, fmt: INT })
    ws.w(5, 6, totals.qty_returned, { ...head, fmt: INT })
    ws.w(5, 7, table.tot_rev, { ...head, fmt: MONEY })
    ws.w(5, 8, -table.tot_ret, { ...head, fmt: MONEY })
    ws.w(5, 9, table.tot_net, { ...head, fmt: MONEY })
    ws.w(5, 10, -table.tot_cogs, { ...head, fmt: MONEY })
    ws.w(5, 11, -table.tot_mkt, { ...head, fmt: MONEY })
    let col = 12
    for (const [sid] of exp) ws.w(5, col++, -table.tot_sec[sid], { ...head, fmt: MONEY })
    if (hasRecalc) ws.w(5, col++, table.tot_recalc ?? 0, { ...head, fmt: MONEY })
    ws.w(5, col++, table.tot_margin, { ...head, fmt: MONEY })
    ws.w(5, col++, totBase ? table.tot_margin / totBase : 0, { ...head, fmt: PCT })
    ws.w(5, col, totBase ? table.tot_mkt / totBase : 0, { ...head, fmt: PCT })
    ws.heights[5] = 22
    table.rows.forEach((rd, i) => {
      const idx = i + 1
      const xr = 5 + idx
      const bg = idx % 2 === 0 ? BG_ALT : undefined
      ws.w(xr, 1, rd.article, { align: 'left', bg })
      ws.w(xr, 2, rd.sku, { bg })
      ws.w(xr, 3, rd.name, { align: 'left', bg, wrap: true })
      ws.w(xr, 4, rd.cost_unit, { fmt: INT, bg })
      ws.w(xr, 5, rd.qty, { fmt: INT, bg })
      ws.w(xr, 6, rd.ret_qty, { fmt: INT, bg })
      ws.w(xr, 7, rd.rev, { fmt: MONEY, bg })
      ws.w(xr, 8, -rd.ret, { fmt: MONEY, bg })
      ws.w(xr, 9, rd.net, { fmt: MONEY, bg })
      ws.w(xr, 10, -rd.cogs, { fmt: MONEY, bg })
      ws.w(xr, 11, -rd.mkt, { fmt: MONEY, bg })
      let c = 12
      for (const [sid] of exp) ws.w(xr, c++, -rd.sec[sid], { fmt: MONEY, bg })
      if (hasRecalc) ws.w(xr, c++, rd.recalc ?? 0, { fmt: MONEY, bg })
      ws.w(xr, c++, rd.margin, { bold: true, color: WHITE, bg: rd.margin >= 0 ? MARGIN : OTHER, fmt: MONEY })
      const base = rd.limit_rev || rd.net
      if (base) {
        ws.w(xr, c++, rd.margin / base, { fmt: PCT, bg })
        ws.w(xr, c, rd.mkt / base, { fmt: PCT, bg })
      } else {
        ws.w(xr, c++, '', { bg })
        ws.w(xr, c, '', { bg })
      }
    })
    if (table.has_cabinet && (table.cab_ret > 0 || pySum(Object.values(table.cab_extra)) > 0 || Math.abs(table.cab_recalc ?? 0) >= 0.005)) {
      const sep = 5 + table.rows.length + 1
      const cab: W = { bold: true, color: WHITE, bg: CABINET }
      ws.w(sep, 1, 'ОБЩЕКАБИНЕТНЫЕ (без SKU)', { ...cab, align: 'left' })
      ws.merge(sep, 1, sep, 7)
      ws.w(sep, 8, -table.cab_ret, { ...cab, fmt: MONEY })
      for (let c = 9; c < 12; c++) ws.w(sep, c, '', { bg: CABINET })
      let c = 12
      for (const [sid] of exp) ws.w(sep, c++, -table.cab_extra[sid], { ...cab, fmt: MONEY })
      if (hasRecalc) ws.w(sep, c++, table.cab_recalc ?? 0, { ...cab, fmt: MONEY })
      ws.w(sep, c++, -table.cab_ret - pySum(Object.values(table.cab_extra)) + (table.cab_recalc ?? 0), { ...cab, fmt: MONEY })
      ws.w(sep, c++, '', { bg: CABINET })
      ws.w(sep, c, '', { bg: CABINET })
      ws.heights[sep] = 22
    }
    sheets.push(ws.sheet('ИТОГИ по SKU', 'D5'))
  }

  // =============== ЛИСТ 3: ПОДРОБНО ===============
  {
    const ws = new Book()
    const baseCols = ['Артикул', 'SKU', 'Название', 'Продано']
    const subCols: [label: string, subId: string, group: string, color: string][] = []
    for (const [, sec] of orderedSections(cfg.sections)) {
      const color = sec.color ? rgb(sec.color) : sec.source === 'ads' ? MARKETING : CABINET
      for (const [subId, sub] of Object.entries(sec.subcategories)) subCols.push([sub.label, subId, sec.title, color])
    }
    subCols.push(['Неопознанные начисления', '__unrec_income__', 'НЕОПОЗНАННОЕ', OTHER], ['Неопознанные удержания', '__unrec_expense__', 'НЕОПОЗНАННОЕ', OTHER])
    const total = baseCols.length + subCols.length
    ws.widths = [22, 13, 28, 9, ...subCols.map(() => 14)]
    ws.w(1, 1, `ПОДРОБНО  ·  ${period || ''}`, { bold: true, size: 14, color: WHITE, bg: TITLE, align: 'left', border: false })
    ws.fill(1, 2, total, TITLE)
    ws.merge(1, 1, 1, total)
    ws.heights[1] = 26
    for (let i = 0; i < subCols.length; ) {
      const [, , group, color] = subCols[i]
      const start = baseCols.length + 1 + i
      let j = i + 1
      while (j < subCols.length && subCols[j][2] === group) j++
      ws.merge(2, start, 2, start + (j - i - 1))
      ws.w(2, start, group, { bold: true, size: 11, color: WHITE, bg: color })
      i = j
    }
    ws.heights[2] = 20
    baseCols.forEach((label, i) => ws.w(3, i + 1, label, { bold: true, size: 9, bg: BG_LIGHT, wrap: true }))
    subCols.forEach(([label], i) => ws.w(3, baseCols.length + 1 + i, label, { bold: true, size: 9, bg: BG_LIGHT, wrap: true }))
    ws.heights[3] = 48
    const value = (d: Charge, subId: string): number => (subId === '__unrec_income__' ? d.unrec_income : subId === '__unrec_expense__' ? d.unrec_expense : (d.subs.get(subId) ?? 0.0))
    const all = [...charges.values()]
    const totalOf = (subId: string): number => (subId === '__unrec_income__' ? pySum(all.map((d) => d.unrec_income)) : subId === '__unrec_expense__' ? pySum(all.map((d) => d.unrec_expense)) : subSum(charges, subId))
    ws.w(4, 1, 'ИТОГО', { bold: true, color: WHITE, bg: TITLE, align: 'left' })
    ws.merge(4, 1, 4, baseCols.length)
    subCols.forEach(([, subId], i) => ws.w(4, baseCols.length + 1 + i, totalOf(subId), { bold: true, color: WHITE, bg: TITLE, fmt: MONEY }))
    ws.heights[4] = 22
    table.rows.forEach((rd, i) => {
      const idx = i + 1
      const xr = 4 + idx
      const d = charges.get(rd.sku)!
      const bg = idx % 2 === 0 ? BG_ALT : undefined
      ws.w(xr, 1, d.article ?? '', { align: 'left', bg })
      ws.w(xr, 2, rd.sku, { bg })
      ws.w(xr, 3, d.name ?? '', { align: 'left', bg, wrap: true })
      ws.w(xr, 4, d.qty_sold, { fmt: INT, bg })
      subCols.forEach(([, subId], k) => ws.w(xr, baseCols.length + 1 + k, value(d, subId), { fmt: MONEY, bg }))
    })
    const cab = charges.get(CABINET_KEY)
    if (cab) {
      const sep = 4 + table.rows.length + 1
      ws.w(sep, 1, 'ОБЩЕКАБИНЕТНЫЕ', { bold: true, color: WHITE, bg: CABINET, align: 'left' })
      ws.merge(sep, 1, sep, baseCols.length)
      subCols.forEach(([, subId], k) => ws.w(sep, baseCols.length + 1 + k, value(cab, subId), { bold: true, color: WHITE, bg: CABINET, fmt: MONEY }))
      ws.heights[sep] = 22
    }
    sheets.push(ws.sheet('Подробно', 'E4'))
  }

  // =============== ЛИСТ 4: НЕОПОЗНАННОЕ ===============
  {
    const ws = new Book()
    ws.widths = [28, 55, 12, 16, 14, 14]
    ws.w(1, 1, `НЕОПОЗНАННЫЕ НАЧИСЛЕНИЯ И УДЕРЖАНИЯ  ·  ${period || ''}`, { bold: true, size: 14, color: WHITE, bg: TITLE, align: 'left', border: false })
    ws.fill(1, 2, 6, TITLE)
    ws.merge(1, 1, 1, 6)
    ws.heights[1] = 28
    ws.w(2, 1, 'Типы, которые не опознаны словарём. Суммы уже учтены в марже как «Неопознанные» (доход/расход). Добавьте их в словарь через админку, чтобы они распределились по нужной статье.', {
      italic: true,
      color: GREY,
      align: 'left',
      wrap: true,
      border: false,
      size: 9,
    })
    ws.merge(2, 1, 2, 6)
    ws.heights[2] = 48
    ;['Группа услуг', 'Тип начисления', 'Строк', 'Сумма, ₽', 'Знак', 'SKU (уник.)'].forEach((h, i) => ws.w(4, i + 1, h, { bold: true, color: WHITE, bg: CABINET, size: 10 }))
    ws.heights[4] = 22
    let row = 5
    if (unknown.length === 0) {
      ws.w(row, 1, 'Все типы начислений опознаны.', { italic: true, color: '2E7D32', align: 'left' })
      ws.merge(row, 1, row, 6)
    } else {
      let income = 0.0
      let expense = 0.0
      let count = 0
      for (const u of unknown) {
        const bg = row % 2 === 0 ? BG_ALT : undefined
        ws.w(row, 1, u.group || '(пусто)', { align: 'left', bg })
        ws.w(row, 2, u.type || '(пусто)', { align: 'left', bg })
        ws.w(row, 3, u.count, { fmt: INT, bg })
        ws.w(row, 4, u.amount, { fmt: MONEY, bg, bold: true })
        ws.w(row, 5, u.amount >= 0 ? 'доход (+)' : 'расход (−)', { color: u.amount >= 0 ? '2E7D32' : 'C62828', bg, bold: true })
        ws.w(row, 6, u.skus_count, { fmt: INT, bg })
        if (u.amount >= 0) income += u.amount
        else expense += u.amount
        count += u.count
        row++
      }
      row++
      ws.w(row, 1, 'ИТОГО', { bold: true, color: WHITE, bg: CABINET })
      ws.w(row, 2, '', { bg: CABINET })
      ws.w(row, 3, count, { fmt: INT, bold: true, color: WHITE, bg: CABINET })
      ws.w(row, 4, income + expense, { fmt: MONEY, bold: true, color: WHITE, bg: CABINET })
      ws.w(row, 5, '', { bg: CABINET })
      ws.w(row, 6, '', { bg: CABINET })
    }
    sheets.push(ws.sheet('Неопознанное', 'A5'))
  }

  return buildXlsx(sheets)
}
