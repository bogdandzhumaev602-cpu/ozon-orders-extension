// Файлы Excel (.xlsx) без внешних библиотек: запись таблиц (текст, числа, формулы, шрифт и заливка, рамки, объединённые
// ячейки, ширины колонок, закреплённые строки и колонки) и чтение первого листа (для шаблона себестоимости). Плюс zip-архив из нескольких файлов.
// xlsx — это zip с XML внутри; при записи файлы кладутся без сжатия, при чтении сжатые распаковывает сам браузер.

export type CellStyle = 'bold' | 'int' | 'money' | 'pct' | 'text' | 'boldInt' | 'boldMoney'
/** Оформление ячейки для отчётов с цветом и рамками (как в MP Hub): шрифт по умолчанию Arial. */
export interface RichStyle {
  /** Шрифт; по умолчанию Arial. */
  font?: string
  bold?: boolean
  italic?: boolean
  /** Цвет шрифта, RRGGBB. */
  color?: string
  /** Размер шрифта; по умолчанию 10. */
  size?: number
  /** Заливка, RRGGBB. */
  fill?: string
  /** Тонкая серая рамка. */
  border?: boolean
  /** Цвет рамки, RRGGBB; по умолчанию BFBFBF. */
  borderColor?: string
  align?: 'left' | 'center' | 'right'
  valign?: 'top' | 'center'
  wrap?: boolean
  /** Формат числа, как в Excel: «0.00», «#,##0;(#,##0);-», «0.0%». */
  fmt?: string
  /** Текст, начинающийся с «=», «+», «-», «@», — с апострофом Excel (не формула). */
  quote?: boolean
}
/** `f` — формула без знака «=»; `v` при ней — уже посчитанное значение (его видят программы, которые формулы не считают). */
export type Cell = string | number | null | undefined | { v: string | number | null; s?: CellStyle | RichStyle; f?: string }

export interface Sheet {
  name: string
  rows: Cell[][]
  /** Ширины колонок в знаках. */
  widths?: number[]
  /** Сколько верхних строк закрепить. */
  freeze?: number
  /** Закрепить строки и колонки до этой ячейки («B5»); важнее, чем freeze. */
  freezeAt?: string
  /** Объединённые ячейки: «A1:P1». */
  merges?: string[]
  /** Высота строк: номер строки (с 1) -> высота. */
  heights?: Record<number, number>
  /** false — без линий сетки. */
  grid?: boolean
  /** Колонки по номеру (с нуля): ширина, скрыта, уровень группировки; важнее, чем widths. */
  cols?: ({ width?: number; hidden?: boolean; outline?: number } | undefined)[]
  /** Кнопка «+» группы колонок — справа от группы (как summaryRight в Excel). */
  outlineRight?: boolean
}

const STYLE_INDEX: Record<CellStyle, number> = { bold: 1, int: 2, money: 3, pct: 4, text: 5, boldInt: 6, boldMoney: 7 }
const encoder = new TextEncoder()
/** Число в ячейку — 16 значащих цифр, как пишет openpyxl (MP Hub): одинаковые файлы, одинаковые цифры. */
const xlsxNumber = (value: number): string => String(Number(value.toPrecision(16)))

const escapeXml = (text: string): string =>
  text
    // управляющие знаки в XML запрещены
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** Номер колонки (с нуля) -> буквы: 0 -> A, 27 -> AB. */
export function columnName(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

const safeSheetName = (name: string, used: Set<string>): string => {
  const base = name.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Лист'
  let candidate = base
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base.slice(0, 28)} ${n}`
  used.add(candidate.toLowerCase())
  return candidate
}

const thin = (color: string): string => `<border><left style="thin"><color rgb="FF${color}"/></left><right style="thin"><color rgb="FF${color}"/></right><top style="thin"><color rgb="FF${color}"/></top><bottom style="thin"><color rgb="FF${color}"/></bottom><diagonal/></border>`
/** Встроенные форматы Excel: для них отдельная запись в файле не нужна. */
const BUILTIN_FORMATS: Record<string, number> = { '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, '@': 49 }

/** Книга Excel из листов. */
export function buildXlsx(sheets: Sheet[]): Uint8Array {
  const strings = new Map<string, number>()
  const shared = (text: string): number => {
    let id = strings.get(text)
    if (id === undefined) {
      id = strings.size
      strings.set(text, id)
    }
    return id
  }
  // оформление: первые восемь наборов — простые стили (жирный, деньги, проценты…), дальше — наборы отчётов с цветом
  const xf = (numFmt: number, font: number) => `<xf numFmtId="${numFmt}" fontId="${font}" fillId="0" borderId="0" xfId="0"${numFmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}/>`
  const fonts = ['<font><sz val="11"/><name val="Calibri"/></font>', '<font><b/><sz val="11"/><name val="Calibri"/></font>']
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>', thin('BFBFBF')]
  const formats = new Map<string, number>([['0.0%', 164]])
  const xfs = [xf(0, 0), xf(0, 1), xf(3, 0), xf(4, 0), xf(164, 0), xf(49, 0), xf(3, 1), xf(4, 1)]
  const indexOf = (list: string[], xml: string): number => {
    const found = list.indexOf(xml)
    return found >= 0 ? found : list.push(xml) - 1
  }
  const richIds = new Map<string, number>()
  const rich = (s: RichStyle): number => {
    const key = JSON.stringify([s.bold, s.italic, s.color, s.size, s.fill, s.border, s.align, s.valign, s.wrap, s.fmt, s.font, s.borderColor, s.quote])
    const known = richIds.get(key)
    if (known !== undefined) return known
    const font = indexOf(fonts, `<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}<sz val="${s.size ?? 10}"/>${s.color ? `<color rgb="FF${s.color}"/>` : ''}<name val="${s.font ?? 'Arial'}"/></font>`)
    const fill = s.fill ? indexOf(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0
    let fmt = 0
    if (s.fmt) {
      fmt = BUILTIN_FORMATS[s.fmt] ?? formats.get(s.fmt) ?? 0
      if (!fmt) {
        fmt = 164 + formats.size
        formats.set(s.fmt, fmt)
      }
    }
    const align = s.align || s.valign || s.wrap ? `<alignment${s.align ? ` horizontal="${s.align}"` : ''}${s.valign ? ` vertical="${s.valign}"` : ''}${s.wrap ? ' wrapText="1"' : ''}/>` : ''
    const attrs = `numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${s.border ? indexOf(borders, thin(s.borderColor ?? 'BFBFBF')) : 0}" xfId="0" applyFont="1"${fmt ? ' applyNumberFormat="1"' : ''}${fill ? ' applyFill="1"' : ''}${s.border ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1"' : ''}${s.quote ? ' quotePrefix="1"' : ''}`
    const id = xfs.push(align ? `<xf ${attrs}>${align}</xf>` : `<xf ${attrs}/>`) - 1
    richIds.set(key, id)
    return id
  }
  let formulas = false
  const used = new Set<string>()
  const names = sheets.map((s) => safeSheetName(s.name, used))
  const sheetXml = sheets.map((sheet) => {
    const rows = sheet.rows
      .map((row, r) => {
        const cells = row
          .map((cell, c) => {
            const rec = typeof cell === 'object' && cell !== null ? cell : null
            const value = rec ? rec.v : (cell as string | number | null | undefined)
            const id = rec?.s ? (typeof rec.s === 'string' ? STYLE_INDEX[rec.s] : rich(rec.s)) : 0
            const style = id ? ` s="${id}"` : ''
            const ref = `${columnName(c)}${r + 1}`
            const empty = value === null || value === undefined || value === ''
            if (rec?.f) {
              formulas = true
              const cached = empty || (typeof value === 'number' && !Number.isFinite(value)) ? '' : `<v>${typeof value === 'number' ? xlsxNumber(value) : escapeXml(value)}</v>`
              return `<c r="${ref}"${style}${typeof value === 'string' && value !== '' ? ' t="str"' : ''}><f>${escapeXml(rec.f)}</f>${cached}</c>`
            }
            if (empty) return style ? `<c r="${ref}"${style}/>` : ''
            if (typeof value === 'number') return Number.isFinite(value) ? `<c r="${ref}"${style}><v>${xlsxNumber(value)}</v></c>` : ''
            return `<c r="${ref}" t="s"${style}><v>${shared(value)}</v></c>`
          })
          .join('')
        const height = sheet.heights?.[r + 1]
        return `<row r="${r + 1}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cells}</row>`
      })
      .join('')
    const colsXml = sheet.cols?.length
      ? `<cols>${sheet.cols.map((c, i) => (c && (c.width !== undefined || c.hidden || c.outline) ? `<col min="${i + 1}" max="${i + 1}"${c.width !== undefined ? ` width="${c.width}" customWidth="1"` : ''}${c.hidden ? ' hidden="1"' : ''}${c.outline ? ` outlineLevel="${c.outline}"` : ''}/>` : '')).join('')}</cols>`
      : ''
    const cols = colsXml || (sheet.widths?.length ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '')
    let pane = sheet.freeze ? `<pane ySplit="${sheet.freeze}" topLeftCell="A${sheet.freeze + 1}" activePane="bottomLeft" state="frozen"/>` : ''
    const at = /^([A-Z]+)(\d+)$/.exec(sheet.freezeAt ?? '')
    if (at) {
      let x = 0
      for (const ch of at[1]) x = x * 26 + (ch.charCodeAt(0) - 64)
      x -= 1
      const y = Number(at[2]) - 1
      if (x > 0 || y > 0) pane = `<pane${x > 0 ? ` xSplit="${x}"` : ''}${y > 0 ? ` ySplit="${y}"` : ''} topLeftCell="${at[0]}" activePane="${x > 0 && y > 0 ? 'bottomRight' : y > 0 ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
    }
    const views = pane || sheet.grid === false ? `<sheetViews><sheetView${sheet.grid === false ? ' showGridLines="0"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews>` : ''
    const merges = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${escapeXml(m)}"/>`).join('')}</mergeCells>` : ''
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheet.outlineRight ? '<sheetPr><outlinePr summaryBelow="1" summaryRight="1"/></sheetPr>' : ''}${views}${cols}<sheetData>${rows}</sheetData>${merges}</worksheet>`
  })
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.size}" uniqueCount="${strings.size}">${[...strings.keys()].map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('')}</sst>`
  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<numFmts count="${formats.size}">${[...formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${escapeXml(code)}"/>`).join('')}</numFmts>` +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
    `<fills count="${fills.length}">${fills.join('')}</fills>` +
    `<borders count="${borders.length}">${borders.join('')}</borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  // формулы пересчитываются при открытии: в файле лежат и готовые значения, но Excel им не обязан верить
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${formulas ? '<calcPr calcId="191029" fullCalcOnLoad="1"/>' : ''}</workbook>`
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${names.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`
  const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
  return zipFiles([
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(rootRels) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRels) },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml) },
    { name: 'xl/sharedStrings.xml', data: encoder.encode(sharedXml) },
    ...sheetXml.map((xml, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: encoder.encode(xml) })),
  ])
}

// ---------- zip ----------

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export interface ZipEntry {
  name: string
  data: Uint8Array
}

/** Архив zip. По умолчанию файлы кладутся без сжатия; deflate (в проверках) сжимает содержимое. */
export function zipFiles(files: ZipEntry[], deflate?: (data: Uint8Array) => Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const file of files) {
    const name = encoder.encode(file.name)
    const packed = deflate ? deflate(file.data) : file.data
    const crc = crc32(file.data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x0800, true) // имена в UTF-8
    local.setUint16(8, deflate ? 8 : 0, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, packed.length, true)
    local.setUint32(22, file.data.length, true)
    local.setUint16(26, name.length, true)
    const dir = new DataView(new ArrayBuffer(46))
    dir.setUint32(0, 0x02014b50, true)
    dir.setUint16(4, 20, true)
    dir.setUint16(6, 20, true)
    dir.setUint16(8, 0x0800, true)
    dir.setUint16(10, deflate ? 8 : 0, true)
    dir.setUint32(16, crc, true)
    dir.setUint32(20, packed.length, true)
    dir.setUint32(24, file.data.length, true)
    dir.setUint16(28, name.length, true)
    dir.setUint32(42, offset, true)
    chunks.push(new Uint8Array(local.buffer), name, packed)
    central.push(new Uint8Array(dir.buffer), name)
    offset += 30 + name.length + packed.length
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)
  const all = [...chunks, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0))
  let at = 0
  for (const part of all) {
    out.set(part, at)
    at += part.length
  }
  return out
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Файлы zip-архива по именам (распаковываются по запросу). */
async function unzip(bytes: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66_000); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('Это не файл Excel (.xlsx): не найден конец архива.')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  const out = new Map<string, Uint8Array>()
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Файл Excel повреждён: оглавление архива не читается.')
    const method = view.getUint16(at + 10, true)
    const packedSize = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const extraLength = view.getUint16(at + 30, true)
    const commentLength = view.getUint16(at + 32, true)
    const localAt = view.getUint32(at + 42, true)
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extraLength + commentLength
    if (!wanted(name)) continue
    const dataAt = localAt + 30 + view.getUint16(localAt + 26, true) + view.getUint16(localAt + 28, true)
    const packed = bytes.subarray(dataAt, dataAt + packedSize)
    if (method === 0) out.set(name, packed)
    else if (method === 8) out.set(name, await inflate(packed))
    else throw new Error('Файл Excel сжат незнакомым способом.')
  }
  return out
}

const unescapeXml = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')

/** Текст элемента с вложенными <t> (обычная строка или строка с оформлением по кускам). */
const textOf = (xml: string): string => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('')

/** Строки листа: номер строки и колонки — из атрибута r, если он есть (пропущенные строки остаются пустыми). */
function sheetRows(xml: string, shared: string[]): string[][] {
  const rows: string[][] = []
  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const number = /\br="(\d+)"/.exec(rowMatch[1])?.[1]
    if (number) while (rows.length < Number(number) - 1) rows.push([])
    const row: string[] = []
    for (const cell of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1]
      const body = cell[2] ?? ''
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1]
      const type = /\bt="(\w+)"/.exec(attrs)?.[1]
      let column = row.length
      if (ref) {
        column = 0
        for (const ch of ref) column = column * 26 + (ch.charCodeAt(0) - 64)
        column -= 1
      }
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? ''
      const value = type === 's' ? (shared[Number(raw)] ?? '') : type === 'inlineStr' ? textOf(body) : unescapeXml(raw)
      while (row.length < column) row.push('')
      row[column] = value
    }
    rows.push(row)
  }
  return rows
}

/** Листы книги Excel по названиям -> таблицы строк (значения текстом). Листа нет — его нет и в ответе. */
export async function readXlsxSheets(data: ArrayBuffer | Uint8Array, wanted: string[]): Promise<Map<string, string[][]>> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const files = await unzip(bytes, (name) => name === 'xl/workbook.xml' || name === 'xl/_rels/workbook.xml.rels' || name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(name))
  const decoder = new TextDecoder()
  const text = (name: string): string => (files.has(name) ? decoder.decode(files.get(name)) : '')
  const targets = new Map<string, string>()
  for (const m of text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]*)"/.exec(m[0])?.[1]
    const target = /\bTarget="([^"]*)"/.exec(m[0])?.[1]
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  }
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
  const out = new Map<string, string[][]>()
  for (const m of text('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)) {
    const name = unescapeXml(/\bname="([^"]*)"/.exec(m[0])?.[1] ?? '')
    const id = /\br:id="([^"]*)"/.exec(m[0])?.[1] ?? ''
    const path = targets.get(id)
    if (!wanted.includes(name) || !path || !files.has(path)) continue
    out.set(name, sheetRows(decoder.decode(files.get(path)), shared))
  }
  return out
}

/** Первый лист книги Excel -> таблица строк (все значения текстом; пустые ячейки — ''). */
export async function readXlsx(data: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const files = await unzip(bytes, (name) => name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
  const decoder = new TextDecoder()
  const sheetName = [...files.keys()].filter((n) => n.startsWith('xl/worksheets/')).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))[0]
  if (!sheetName) throw new Error('В файле Excel нет листов.')
  const sharedXml = files.has('xl/sharedStrings.xml') ? decoder.decode(files.get('xl/sharedStrings.xml')) : ''
  const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]))
  const sheet = decoder.decode(files.get(sheetName))
  const rows: string[][] = []
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = []
    for (const cell of (rowMatch[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1]
      const body = cell[2] ?? ''
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1]
      const type = /\bt="(\w+)"/.exec(attrs)?.[1]
      let column = row.length
      if (ref) {
        column = 0
        for (const ch of ref) column = column * 26 + (ch.charCodeAt(0) - 64)
        column -= 1
      }
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? ''
      const value = type === 's' ? (shared[Number(raw)] ?? '') : type === 'inlineStr' ? textOf(body) : unescapeXml(raw)
      while (row.length < column) row.push('')
      row[column] = value
    }
    rows.push(row)
  }
  return rows
}
