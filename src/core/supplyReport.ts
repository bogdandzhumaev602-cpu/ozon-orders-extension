// Excel расчёта поставки MP Hub (modules/supply/backend/engine/report.py) — перенос один в один: те же листы, колонки,
// формулы, цвета, группировка складов под «+», тепловая карта и методика. Числа — из перенесённого расчёта (supplyHub.ts).
// Своё: в «Остатках по кластерам» к «Доступно к продаже» добавлены поставки в пути (и заявки, если они идут в расчёт),
// ячейки с ними — жёлтые.
import {
  CANCELLED,
  buildClusterMatrix,
  buildClusterPivot,
  buildCoverageBands,
  clusterCoverage,
  type Band,
  type CalcResult,
  type ClusterRef,
  type ColumnMeta,
  type Distribution,
  type OrderLine,
  type RequestsMode,
  type ReserveRow,
  type WarehouseRow,
} from './supplyHub'
import { buildXlsx, columnName, type Cell, type RichStyle, type Sheet } from './xlsx'

const BORDER_COLOR = 'BFBFBF'
const NUMBER_FORMAT = '#,##0;(#,##0);-'
/** Ячейка «Остатков по кластерам», в числе которой есть товар в пути. */
export const MOVING_FILL = 'FFE699'
const REQUESTS_MODE_RU: Record<RequestsMode, string> = { yes: 'учитываются в резерве', no: 'игнорируются', summary: 'только в сводке' }

interface Font {
  size?: number
  bold?: boolean
  italic?: boolean
  color?: string
}
interface Style {
  font?: Font
  fill?: string
  border?: boolean
  h?: 'left' | 'center' | 'right'
  v?: 'center' | 'top'
  wrap?: boolean
  fmt?: string
  quote?: boolean
}
interface XCell {
  v: string | number | null
  f?: string
  s: Style
}

const arial = (size = 10, o: Omit<Font, 'size'> = {}): Font => ({ size, ...o })
const ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g
const DANGEROUS = /^[=+\-@\t\r]/
const ru = (day: string): string => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`
const col = (index: number): string => columnName(index - 1)
const BORDER: Style = { border: true }

/** Лист, который строится как в openpyxl: ячейки по номеру строки и колонки (с 1), оформление по частям. */
class Ws {
  cells = new Map<number, Map<number, XCell>>()
  merges: string[] = []
  cols = new Map<number, { width?: number; hidden?: boolean; outline?: number }>()
  heights: Record<number, number> = {}
  freeze?: string
  outlineRight = false
  constructor(public name: string) {}

  cell(r: number, c: number): XCell {
    let row = this.cells.get(r)
    if (!row) this.cells.set(r, (row = new Map()))
    let cell = row.get(c)
    if (!cell) row.set(c, (cell = { v: null, s: {} }))
    return cell
  }

  /** Значение как в openpyxl: строка с «=» в начале — формула. */
  set(r: number, c: number, value: string | number | null): XCell {
    const cell = this.cell(r, c)
    if (typeof value === 'string' && value.startsWith('=')) {
      cell.f = value.slice(1)
      cell.v = null
    } else {
      cell.f = undefined
      cell.v = value === '' ? null : value
    }
    return cell
  }

  /** put_text MP Hub: текст из чужих данных — всегда текст (не формула), опасное начало — с апострофом. */
  text(r: number, c: number, value: unknown): XCell {
    const cell = this.cell(r, c)
    const text = (value === null || value === undefined ? '' : String(value)).replace(ILLEGAL, '')
    if (!text) return cell
    cell.v = text
    cell.f = undefined
    if (DANGEROUS.test(text)) cell.s.quote = true
    return cell
  }

  style(r: number, c: number, s: Style): XCell {
    const cell = this.cell(r, c)
    Object.assign(cell.s, s)
    return cell
  }

  merge(r1: number, c1: number, r2: number, c2: number): void {
    this.merges.push(r1 === r2 && c1 === c2 ? `${col(c1)}${r1}` : `${col(c1)}${r1}:${col(c2)}${r2}`)
  }

  width(c: number, width: number): void {
    this.cols.set(c, { ...this.cols.get(c), width })
  }

  toSheet(): Sheet {
    const maxRow = Math.max(0, ...this.cells.keys())
    const rows: Cell[][] = []
    for (let r = 1; r <= maxRow; r++) {
      const line = this.cells.get(r)
      const out: Cell[] = []
      if (line) {
        const maxCol = Math.max(...line.keys())
        for (let c = 1; c <= maxCol; c++) {
          const cell = line.get(c)
          if (!cell) {
            out.push(null)
            continue
          }
          const s = cell.s
          const rich: RichStyle | undefined = Object.keys(s).length
            ? {
                ...(s.font ? { font: 'Arial', size: s.font.size ?? 10, ...(s.font.bold ? { bold: true } : {}), ...(s.font.italic ? { italic: true } : {}), ...(s.font.color ? { color: s.font.color } : {}) } : { font: 'Calibri', size: 11 }),
                ...(s.fill ? { fill: s.fill } : {}),
                ...(s.border ? { border: true, borderColor: BORDER_COLOR } : {}),
                ...(s.h ? { align: s.h } : {}),
                ...(s.v ? { valign: s.v } : {}),
                ...(s.wrap ? { wrap: true } : {}),
                ...(s.fmt ? { fmt: s.fmt } : {}),
                ...(s.quote ? { quote: true } : {}),
              }
            : undefined
          out.push(cell.f ? { v: null, f: cell.f, ...(rich ? { s: rich } : {}) } : rich ? { v: cell.v, s: rich } : cell.v)
        }
      }
      rows.push(out)
    }
    const maxColDim = Math.max(0, ...this.cols.keys())
    const cols = Array.from({ length: maxColDim }, (_, i) => this.cols.get(i + 1))
    return { name: this.name, rows, ...(cols.length ? { cols } : {}), ...(this.freeze ? { freezeAt: this.freeze } : {}), ...(this.merges.length ? { merges: this.merges } : {}), heights: this.heights, ...(this.outlineRight ? { outlineRight: true } : {}) }
  }
}

const head = (cell: XCell, color = '2F5496'): void => {
  Object.assign(cell.s, { font: arial(10, { bold: true, color: 'FFFFFF' }), fill: color, h: 'center', v: 'center', wrap: true, ...BORDER })
}
const clusterBody = (total: boolean): Style => ({ font: total ? arial(10, { bold: true }) : arial(), ...BORDER, h: 'center', fmt: NUMBER_FORMAT, ...(total ? { fill: 'FFF2CC' } : {}) })

// ---------- листы с кластерами и складами ----------

/** Строка сводки: подпись, число и, если нужно, цвет подписи (как у отмеченных ячеек листа). */
type SummaryLine = [string, string | number] | [string, string | number, string]

/** marks — та же сетка, что rows: ячейки, где значение больше нуля, заливаются цветом fill. */
function renderClusterSheet(ws: Ws, title: string, colMeta: ColumnMeta[], rows: number[][], articles: string[], summary: SummaryLine[], refs: ClusterRef[], marks?: { cells: number[][]; fill: string }): void {
  ws.set(1, 1, title)
  ws.style(1, 1, { font: arial(14, { bold: true }) })
  ws.set(3, 1, 'Артикул')
  ws.style(3, 1, { font: arial(10, { bold: true, color: 'FFFFFF' }), fill: '2F5496' })
  ws.set(4, 1, '')
  ws.style(4, 1, { fill: '2F5496' })
  ws.merge(3, 1, 4, 1)
  for (const r of [3, 4]) ws.style(r, 1, { ...BORDER, h: 'center', v: 'center' })
  let c = 2
  const spans = new Map<string, [number, number]>()
  for (const meta of colMeta) {
    const span = spans.get(meta.cluster)
    if (span) span[1] = c
    else spans.set(meta.cluster, [c, c])
    ws.text(4, c, meta.is_total ? 'Итого' : meta.warehouse)
    ws.style(4, c, { font: arial(9, { bold: true, color: 'FFFFFF' }), fill: meta.is_total ? '5B9BD5' : '8FAADC', h: 'center', v: 'center', wrap: true, ...BORDER })
    c += 1
  }
  const off = new Set(refs.filter((r) => !r.include).map((r) => r.name))
  for (const [cluster, [start, end]] of spans) {
    ws.merge(3, start, 3, end)
    ws.text(3, start, cluster)
    ws.style(3, start, { font: arial(10, { bold: true, color: 'FFFFFF' }), fill: '2F5496', h: 'center', v: 'center', wrap: true })
    // кластер, в который не возим, — серый
    if (off.has(cluster)) ws.style(3, start, { fill: '808080' })
  }
  colMeta.forEach((meta, i) => {
    if (!meta.is_total) ws.cols.set(2 + i, { outline: 1, hidden: true, width: 12 })
    else ws.width(2 + i, 13)
  })
  ws.width(1, 16)
  ws.outlineRight = true
  articles.forEach((article, i) => {
    const r = 5 + i
    ws.text(r, 1, article)
    ws.style(r, 1, { font: arial(10, { bold: true }), ...BORDER })
    rows[i].forEach((value, j) => {
      ws.set(r, 2 + j, value)
      ws.style(r, 2 + j, clusterBody(colMeta[j].is_total))
      if (marks && (marks.cells[i]?.[j] ?? 0) > 0) ws.style(r, 2 + j, { fill: marks.fill })
    })
  })
  const sumCol = 2 + colMeta.length + 1
  ws.width(sumCol, 2)
  const sc = sumCol + 1
  ws.set(3, sc, 'Сводка')
  ws.style(3, sc, { font: arial(10, { bold: true }), fill: 'FFE699' })
  ws.merge(3, sc, 3, sc + 1)
  summary.forEach(([label, value, fill], i) => {
    ws.set(4 + i, sc, label)
    ws.style(4 + i, sc, { font: arial(), ...BORDER, ...(fill ? { fill } : {}) })
    ws.set(4 + i, sc + 1, value)
    ws.style(4 + i, sc + 1, { font: arial(10, { bold: true, color: '0070C0' }), fmt: NUMBER_FORMAT, h: 'right', ...BORDER })
  })
  ws.width(sc, 28)
  ws.width(sc + 1, 12)
  ws.heights[3] = 32
  ws.heights[4] = 35
  ws.freeze = 'B5'
}

/** Числа листа «Остатки по кластерам»: «Доступно к продаже» + «В поставках в пути» (+ «В заявках на поставку», когда
 *  заявки идут в расчёт) — так видно, что расчёт считает остатком кластера. Вторая сетка — сколько из числа ещё едет:
 *  эти ячейки жёлтые. Столбцы те же: кластер «Итого» и его склады под «+». */
export function stockPivot(stockWh: WarehouseRow[], articles: string[], clustersOrder: string[], mode: RequestsMode): { meta: ColumnMeta[]; rows: number[][]; moving: number[][] } {
  const moving = (w: WarehouseRow): number => w.in_transit + (mode === 'yes' ? w.in_requests : 0)
  const [meta, rows] = buildClusterPivot(stockWh.map((w) => [w.article, w.cluster, w.warehouse, w.available + moving(w)]), articles, clustersOrder)
  // те же пары кластер–склад, поэтому и столбцы те же
  const [, way] = buildClusterPivot(stockWh.map((w) => [w.article, w.cluster, w.warehouse, moving(w)]), articles, clustersOrder)
  return { meta, rows, moving: way }
}

// ---------- матрица «По кластерам» и тепловая карта ----------

const coverageColor = (value: number, bands: Band[]): string => (bands.find((b) => b.upper === null || value <= b.upper) ?? bands[bands.length - 1]).color

function renderCoverageLegend(ws: Ws, bands: Band[], startCol: number, mode: RequestsMode): void {
  if (!bands.length) return
  ws.width(startCol, 2)
  const cColor = startCol + 1
  const cLabel = startCol + 2
  ws.set(1, cColor, 'Обеспеченность кластера')
  ws.style(1, cColor, { font: arial(10, { bold: true, color: 'FFFFFF' }), fill: '2F5496', h: 'center', v: 'center', wrap: true })
  ws.merge(1, cColor, 1, cLabel)
  ws.style(1, cLabel, { fill: '2F5496' })
  for (const c of [cColor, cLabel]) ws.style(1, c, BORDER)
  for (const [c, caption] of [[cColor, 'Цвет'], [cLabel, 'Остатки, шт']] as const) {
    ws.set(2, c, caption)
    ws.style(2, c, { font: arial(9, { bold: true }), fill: 'D9E1F2', h: 'center', v: 'center', ...BORDER })
  }
  bands.forEach((band, i) => {
    const r = 3 + i
    ws.style(r, cColor, { fill: band.color, ...BORDER })
    ws.set(r, cLabel, band.label)
    ws.style(r, cLabel, { font: arial(), h: 'right', v: 'center', ...BORDER })
  })
  const noteRow = 3 + bands.length + 1
  let counted = 'доступно + готовим + в пути'
  if (mode === 'yes') counted += ' + заявки'
  ws.set(noteRow, cColor, `Цвет ячейки — остатки артикула в кластере (${counted}), а не число в ней.`)
  ws.style(noteRow, cColor, { font: arial(9, { italic: true, color: '595959' }), wrap: true, v: 'top' })
  ws.merge(noteRow, cColor, noteRow + 2, cLabel)
  ws.width(cColor, 8)
  ws.width(cLabel, 16)
}

function renderClusterMatrix(ws: Ws, distributions: Distribution[], stockWh: WarehouseRow[] | null, mode: RequestsMode): void {
  const [clustersOrder, rows] = buildClusterMatrix(distributions)
  const totalCol = clustersOrder.length + 2
  const coverage = clusterCoverage(stockWh, mode)
  const bands = coverage.size ? buildCoverageBands(rows.flatMap(([art]) => clustersOrder.map((c) => coverage.get(`${art}\u0000${c}`) ?? 0))) : []
  ;['Артикул', ...clustersOrder, 'Итого'].forEach((h, i) => head(ws.text(1, i + 1, h)))
  rows.forEach(([art, alloc], k) => {
    const i = k + 2
    ws.text(i, 1, art)
    ws.style(i, 1, { font: arial(), v: 'center', ...BORDER })
    let rowTotal = 0
    clustersOrder.forEach((cluster, n) => {
      const j = n + 2
      const qty = Math.trunc(alloc.get(cluster) ?? 0)
      rowTotal += qty
      ws.set(i, j, qty)
      const color = bands.length ? coverageColor(coverage.get(`${art}\u0000${cluster}`) ?? 0, bands) : null
      ws.style(i, j, { font: arial(), h: 'center', v: 'center', ...BORDER, fmt: NUMBER_FORMAT, ...(color ? { fill: color } : {}) })
    })
    ws.set(i, totalCol, rowTotal)
    ws.style(i, totalCol, { font: arial(10, { bold: true }), h: 'center', v: 'center', ...BORDER, fmt: NUMBER_FORMAT, fill: 'D9E1F2' })
  })
  const totalRow = rows.length + 2
  ws.set(totalRow, 1, 'ИТОГО')
  ws.style(totalRow, 1, { font: arial(10, { bold: true }), v: 'center', ...BORDER, fill: 'D9E1F2' })
  for (let j = 2; j <= totalCol; j++) {
    const letter = col(j)
    ws.set(totalRow, j, `=SUM(${letter}2:${letter}${totalRow - 1})`)
    ws.style(totalRow, j, { font: arial(10, { bold: true }), h: 'center', v: 'center', ...BORDER, fmt: NUMBER_FORMAT, fill: 'D9E1F2' })
  }
  ws.width(1, 24)
  for (let j = 2; j <= totalCol; j++) ws.width(j, 14)
  ws.heights[1] = 40
  ws.freeze = 'B2'
  renderCoverageLegend(ws, bands, totalCol + 1, mode)
}

// ---------- книга ----------

const orderKey = (r: ReserveRow, horizon: number): number => (r.base_speed === 0 ? 2 : r.days_cover !== null && r.days_cover < horizon ? 0 : 1)

/** Порядок листа «Резерв под Ozon»: дефицитные (покрытие меньше горизонта), остальные, без продаж — в конце. */
export function sortReserve(rows: ReserveRow[], horizon: number): ReserveRow[] {
  return rows.map((r, i) => [r, i] as const).sort((a, b) => orderKey(a[0], horizon) - orderKey(b[0], horizon) || b[0].base_speed - a[0].base_speed || a[1] - b[1]).map(([r]) => r)
}

export interface SupplyReportInput {
  result: CalcResult
  /** Все заказы периода, включая отменённые. */
  orders: OrderLine[]
  refs: ClusterRef[]
  horizon: number
  growth: number
  requests: RequestsMode
}

/** Книга Excel расчёта поставки, как у MP Hub (без листа «Распределение поставки»; деление по кластерам — своё). */
export function supplyWorkbook({ result, orders, refs, horizon, growth, requests }: SupplyReportInput): Uint8Array {
  const { reserve, distributions, window, total_buyout_pct: totalBuyout } = result
  const stockWh = result.stock_wh.length ? result.stock_wh : null
  const reserveRows = sortReserve(reserve, horizon)
  const sheets: Ws[] = []
  const ws = new Ws('Резерв под Ozon')
  sheets.push(ws)
  ws.set(1, 1, 'Расчёт резерва товара под Ozon')
  ws.style(1, 1, { font: arial(14, { bold: true }) })
  ws.merge(1, 1, 1, 16)
  const modeRu = REQUESTS_MODE_RU[requests]
  ws.set(2, 1, `Окно: ${ru(window.start)} — ${ru(window.end)} (${window.days} дн). Горизонт: ${horizon} дн. Рост: ${growth.toFixed(2)}. Заявки на поставку: ${modeRu}.`)
  ws.style(2, 1, { font: arial(10, { italic: true, color: '595959' }) })
  ws.merge(2, 1, 2, 16)
  ws.set(3, 1, `Общий процент выкупа: ${totalBuyout.toFixed(1)}%  (доставлено ÷ (доставлено + отменено))`)
  ws.style(3, 1, { font: arial(11, { bold: true, color: '00B050' }) })
  ws.merge(3, 1, 3, 16)
  const headers = ['Артикул', 'Ликвидность', 'Доступно', `Продажи ${window.days}дн`, 'ССП в окне', 'ССП 14д', 'ССП Ozon 28д', 'Базовая', 'Расчётная', `Потреб. ${horizon}дн`, 'В пути', 'РЕЗЕРВ', 'Излишки', 'Дефицит, шт', 'Дней покрытия', 'Выкуп, %']
  headers.forEach((h, i) => head(ws.set(4, i + 1, h)))
  const boldColor: Record<number, string> = { 12: '0070C0', 13: '00B050', 14: 'C00000' }
  const reserveStyle = (c: number, color: string): Style => ({
    font: boldColor[c] ? arial(10, { bold: true, color: boldColor[c] }) : arial(),
    ...BORDER,
    fill: color,
    ...([5, 6, 7, 8, 9].includes(c) ? { fmt: '0.00' } : {}),
    ...([3, 4, 10, 11, 12, 13, 14, 15].includes(c) ? { fmt: NUMBER_FORMAT } : {}),
    ...(c === 16 ? { fmt: '0.0%' } : {}),
  })
  let row = 5
  for (const r of reserveRows) {
    ws.text(row, 1, r.article)
    ws.text(row, 2, r.liquidity)
    ws.set(row, 3, Math.trunc(r.available))
    ws.set(row, 4, Math.trunc(r.sales_window))
    ws.set(row, 5, r.ssp_window)
    ws.set(row, 6, r.ssp_14d)
    ws.set(row, 7, r.ssp28)
    ws.set(row, 8, r.base_speed)
    ws.set(row, 9, `=H${row}*$S$4`)
    ws.set(row, 10, `=ROUNDUP(I${row}*$S$5,0)`)
    ws.set(row, 11, Math.trunc(r.in_channel))
    ws.set(row, 12, r.base_speed === 0 ? Math.trunc(r.reserve) : `=MIN(MAX(J${row}-K${row},0),C${row})`)
    ws.set(row, 13, `=MAX(C${row}-L${row},0)`)
    ws.set(row, 14, `=MAX(J${row}-K${row}-C${row},0)`)
    ws.set(row, 15, `=IF(I${row}>0,ROUNDDOWN(C${row}/I${row},0),"—")`)
    ws.set(row, 16, (r.buyout_pct || 0) / 100)
    const days = r.days_cover
    const color = r.base_speed === 0 ? 'F2F2F2' : days !== null && days < 30 ? 'F8CBAD' : days !== null && days < horizon ? 'FFE699' : 'C6E0B4'
    for (let c = 1; c <= 16; c++) ws.style(row, c, reserveStyle(c, color))
    row += 1
  }
  const totalRow = row
  ws.set(totalRow, 1, 'ИТОГО')
  for (const c of [3, 4, 10, 11, 12, 13, 14]) ws.set(totalRow, c, `=SUM(${col(c)}5:${col(c)}${totalRow - 1})`)
  ws.set(totalRow, 16, totalBuyout / 100)
  for (let c = 1; c <= 16; c++) ws.style(totalRow, c, { font: arial(10, { bold: true }), fill: 'D9E1F2', ...BORDER, ...([3, 4, 10, 11, 12, 13, 14].includes(c) ? { fmt: NUMBER_FORMAT } : {}), ...(c === 16 ? { fmt: '0.0%' } : {}) })
  ws.set(4, 18, 'Коэф. роста')
  ws.style(4, 18, { font: arial(10, { bold: true }) })
  ws.set(4, 19, growth)
  ws.style(4, 19, { fill: 'FFFF00', font: arial(10, { bold: true, color: '0000FF' }), fmt: '0.00' })
  ws.set(5, 18, 'Горизонт, дн')
  ws.style(5, 18, { font: arial(10, { bold: true }) })
  ws.set(5, 19, horizon)
  ws.style(5, 19, { fill: 'FFFF00', font: arial(10, { bold: true, color: '0000FF' }) })
  ws.set(6, 18, 'S4/S5 — пересчёт формулами')
  ws.style(6, 18, { font: arial(9, { italic: true, color: '595959' }) })
  ;[14, 20, 10, 12, 11, 10, 12, 11, 11, 13, 11, 12, 11, 12, 13, 10, 2, 20, 11].forEach((w, i) => ws.width(i + 1, w))
  ws.heights[4] = 45
  ws.freeze = 'B5'

  const articles = reserveRows.map((r) => r.article)
  const clustersOrdered = refs.map((r) => r.name)

  if (stockWh) {
    const ws2 = new Ws('Остатки по кластерам')
    sheets.push(ws2)
    const { meta, rows, moving } = stockPivot(stockWh, articles, clustersOrdered, requests)
    const sum = (f: (w: WarehouseRow) => number): number => stockWh.reduce((s, w) => s + f(w), 0)
    const way = requests === 'yes' ? 'в пути и в заявках' : 'в пути'
    renderClusterSheet(ws2, `Остатки Ozon по кластерам и складам: доступно к продаже + ${way} (жёлтые ячейки — в числе есть товар ${way})`, meta, rows, articles, [
      ['Доступно к продаже, всего', sum((w) => w.available)],
      ['Готовим к продаже, всего', sum((w) => w.preparing)],
      ['В поставках (в пути), всего', sum((w) => w.in_transit), MOVING_FILL],
      ['Возвраты от покупателей', sum((w) => w.returning)],
      requests === 'yes' ? ['В заявках на поставку', sum((w) => w.in_requests), MOVING_FILL] : ['В заявках на поставку', sum((w) => w.in_requests)],
      ['', ''],
      ['Уникальных артикулов', new Set(stockWh.map((w) => w.article)).size],
      ['Уникальных складов', new Set(stockWh.map((w) => w.warehouse)).size],
      ['Уникальных кластеров', new Set(stockWh.map((w) => w.cluster)).size],
    ], refs, { cells: moving, fill: MOVING_FILL })
  }

  const lines = (o: OrderLine): number => o.n ?? 1
  const ordersValid = orders.filter((o) => o.status !== CANCELLED)
  const cancelledN = orders.filter((o) => o.status === CANCELLED).reduce((s, o) => s + lines(o), 0)
  const inWindow = ordersValid.filter((o) => o.day >= window.start && o.day <= window.end)
  const days = ordersValid.map((o) => o.day).sort()
  const summaryOrders: [string, string | number][] = [
    ['Валидных заказов (строк)', ordersValid.reduce((s, o) => s + lines(o), 0)],
    ['Отменённых заказов', cancelledN],
    ['Единиц продано всего', Math.trunc(ordersValid.reduce((s, o) => s + o.qty, 0))],
    ['Единиц за окно расчёта', Math.trunc(inWindow.reduce((s, o) => s + o.qty, 0))],
    ['', ''],
    ['Период данных от', days[0] ?? ''],
    ['Период данных до', days[days.length - 1] ?? ''],
  ]
  if (orders.some((o) => o.dst_cluster)) {
    const ws3a = new Ws('Заказы (куда доставка)')
    sheets.push(ws3a)
    const [meta, rows] = buildClusterPivot(ordersValid.filter((o) => o.dst_cluster !== null).map((o) => [o.article, o.dst_cluster!, o.dst_cluster, o.qty]), articles, clustersOrdered)
    renderClusterSheet(ws3a, 'Заказы по КЛАСТЕРУ ДОСТАВКИ (куда купили) — весь период', meta, rows, articles, summaryOrders, refs)
  }
  if (orders.some((o) => o.ship_cluster || o.warehouse)) {
    const ws3b = new Ws('Заказы (откуда отгрузка)')
    sheets.push(ws3b)
    const [meta, rows] = buildClusterPivot(ordersValid.filter((o) => o.ship_cluster !== null).map((o) => [o.article, o.ship_cluster!, o.warehouse, o.qty]), articles, clustersOrdered)
    renderClusterSheet(ws3b, 'Заказы по КЛАСТЕРУ ОТГРУЗКИ (откуда везли, с разбивкой по складам) — весь период', meta, rows, articles, summaryOrders, refs)
  }

  const ws4b = new Ws('По кластерам')
  sheets.push(ws4b)
  renderClusterMatrix(ws4b, distributions, stockWh, requests)

  const ws5 = new Ws('Методика')
  sheets.push(ws5)
  ws5.set(1, 1, 'Методика расчёта')
  ws5.style(1, 1, { font: arial(14, { bold: true }) })
  const method: [string, string][] = [
    ['', ''],
    ['Параметры расчёта', ''],
    ['', `Окно: ${ru(window.start)} — ${ru(window.end)} (${window.days} дн)`],
    ['', `Горизонт планирования: ${horizon} дн`],
    ['', `Коэффициент роста: ${growth.toFixed(2)}`],
    ['', `Заявки на поставку: ${modeRu}`],
    ['', ''],
    ['Блок 1. Резерв под Ozon', ''],
    ['', 'Базовая скорость = MAX(ССП в окне, ССП за 14 дней) — защита от выбросов на коротких окнах.'],
    ['', 'Расчётная скорость = Базовая × Коэффициент роста.'],
    ['', 'Потребность = Расчётная скорость × Горизонт.'],
    ['', `В пути = В_поставках + Возвраты${requests === 'yes' ? ' + В_заявках' : ''}.`],
    ['', 'Факт доступно = Доступно к продаже + Готовим к продаже (товар уже на складе Ozon, в приёмке).'],
    ['', 'Резерв = MIN(MAX(Потребность − Канал, 0), Факт доступно). Излишки = Факт доступно − Резерв.'],
    ['', ''],
    ['Блок 2. Остатки и заказы по кластерам', ''],
    ['', `Остатки взяты из листа 'Товар-склад' отчёта Ozon: 'Доступно к продаже' + 'В поставках в пути'${requests === 'yes' ? " + 'В заявках на поставку'" : ''}. Жёлтая ячейка — в числе есть товар, который ещё едет на склад; расчёт по кластерам считает его остатком этого кластера.`],
    ['', 'Заказы: два листа — по кластеру ДОСТАВКИ (куда заказали) и по кластеру ОТГРУЗКИ (откуда везли).'],
    ['', 'Для распределения поставки каждый заказ относится ровно одному кластеру (см. блок 3).'],
    ['', "Для раскрытия кластера нажмите '+' в заголовке Excel — увидите склады (на листах остатков и отгрузки)."],
    ['', ''],
    ['Блок 3. Распределение поставки', ''],
    ['', 'Вычисляется только для артикулов с дефицитом (Потребность > Канал + Доступно).'],
    ['', 'Куда относится заказ — ровно один кластер: кластер ДОСТАВКИ, если в него возим; иначе кластер ОТГРУЗКИ этого заказа, если в него возим; иначе ближайший выбранный кластер к кластеру доставки по дорогам (кратчайший путь по карте дорог между кластерами, через любые невыбранные).'],
    ['', 'Заказ не дублируется: если кластер доставки выбран, кластеру отгрузки он не засчитывается.'],
    ['', 'Заказы, где Ozon не указал ни кластер доставки, ни кластер отгрузки, разносятся по кластерам товара пропорционально его остальным заказам; других заказов нет — в Москву (или ближайший к ней выбранный).'],
    ['', 'Режим «Расчёт потребности по каждому кластеру» (галочка в параметрах): потребность кластера = его заказы за окно / дней × рост × горизонт; дефицит = потребность − канал − остаток кластера. Сумма по кластерам здесь больше глобального дефицита: излишки одних кластеров не гасят нехватку других.'],
    ['', 'Галочка снята: общий дефицит артикула (лист «Резерв под Ozon») делится между кластерами пропорционально их долям заказов за весь период.'],
    ['', 'Приоритетов и наценок нет: учитывается только, в какие кластеры возим (настройки кластеров в расширении).'],
  ]
  method.forEach(([a, b], k) => {
    const i = k + 2
    ws5.set(i, 1, a)
    ws5.style(i, 1, { font: arial(11, { bold: true }) })
    ws5.set(i, 2, b)
    ws5.style(i, 2, { font: arial(), wrap: true, v: 'top' })
  })
  ws5.width(1, 30)
  ws5.width(2, 110)

  const ws6 = new Ws('Продажи по дням')
  sheets.push(ws6)
  const wanted = new Set(articles)
  const perDay = new Map<string, Map<string, number>>()
  const totals = new Map<string, number>()
  for (const o of ordersValid) {
    if (!wanted.has(o.article)) continue
    const day = perDay.get(o.day) ?? new Map<string, number>()
    day.set(o.article, (day.get(o.article) ?? 0) + o.qty)
    perDay.set(o.day, day)
    totals.set(o.article, (totals.get(o.article) ?? 0) + o.qty)
  }
  if (perDay.size) {
    const columns = [...totals.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((a, i) => [a, i] as const).sort((x, y) => totals.get(y[0])! - totals.get(x[0])! || x[1] - y[1]).map(([a]) => a)
    ;['Дата', ...columns, 'ИТОГО'].forEach((h, k) => {
      ws6.text(1, k + 1, h)
      ws6.style(1, k + 1, { font: arial(10, { bold: true, color: 'FFFFFF' }), fill: '2F5496', h: 'center', ...BORDER })
    })
    ;[...perDay.keys()].sort().forEach((day, k) => {
      const i = k + 2
      ws6.set(i, 1, ru(day))
      const inWin = day >= window.start && day <= window.end
      ws6.style(i, 1, { font: arial(), ...BORDER, ...(inWin ? { fill: 'FFF2CC' } : {}) })
      const values = columns.map((a) => perDay.get(day)!.get(a) ?? 0)
      values.push(values.reduce((s, v) => s + v, 0))
      values.forEach((value, n) => {
        const j = n + 2
        const last = j === columns.length + 2
        ws6.set(i, j, Math.trunc(value))
        ws6.style(i, j, { font: last ? arial(10, { bold: true }) : arial(), h: 'center', ...BORDER, ...(inWin ? { fill: 'FFF2CC' } : {}) })
      })
    })
    ws6.width(1, 14)
    for (let j = 2; j <= columns.length + 2; j++) ws6.width(j, 14)
    ws6.freeze = 'B2'
  }
  return buildXlsx(sheets.map((s) => s.toSheet()))
}
