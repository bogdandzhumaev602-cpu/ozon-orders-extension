// Файлы для скачивания: шаблон себестоимости, отчёт о прибыли, расчёт поставки и шаблоны заявки на поставку Ozon.
import type { ProductInfo } from './goods'
import type { ClusterRef, Distribution } from './supplyHub'
import { buildXlsx, zipFiles, type Cell, type Sheet, type ZipEntry } from './xlsx'

const bold = (v: string | number | null): Cell => ({ v, s: 'bold' })
const text = (v: string): Cell => ({ v, s: 'text' })

/** Шаблон себестоимости: все артикулы магазина и их SKU (из того же списка, что раздел «Цены» кабинета), себестоимость —
 *  пустая, заполнить и загрузить. Пустые ячейки при загрузке пропускаются: уже записанное не стирается. */
export function costTemplate(products: Pick<ProductInfo, 'offer_id' | 'skus' | 'archived'>[]): Uint8Array {
  const rows: Cell[][] = [[bold('Артикул'), bold('SKU'), bold('Себестоимость')]]
  for (const p of [...products].sort((a, b) => Number(a.archived) - Number(b.archived) || (a.offer_id < b.offer_id ? -1 : 1))) rows.push([text(p.offer_id), text(p.skus.join(', ')), null])
  return buildXlsx([{ name: 'Себестоимость', rows, widths: [24, 18, 16], freeze: 1 }])
}

// Отчёт о прибыли (финотчёт) — как у MP Hub, собирается в pnlReport.ts.
// Отчёт Excel по расчёту поставки (листы и оформление как у MP Hub) собирается в supplyReport.ts.
export { supplyWorkbook } from './supplyReport'

/** Имя кластера -> имя файла без символов, недопустимых в Windows, Linux и macOS (safe_file_name MP Hub). */
const WINDOWS_DEVICES = new Set(['CON', 'PRN', 'AUX', 'NUL', ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`)])
function safeFileName(name: string): string {
  let out = name.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '')
  if (WINDOWS_DEVICES.has(out.toUpperCase())) out = `${out}_`
  return out.slice(0, 100) || 'cluster'
}

/** Файл заявки на один кластер, как кабинет Ozon принимает при создании поставки: «артикул | имя (необязательно) | количество». */
function templateFile(rows: [string, number][]): Uint8Array {
  const sheet: Sheet = { name: 'Sheet1', widths: [13, 30.71, 13], rows: [['артикул', 'имя (необязательно)', 'количество'], ...rows.map(([article, qty]) => [/^[=+\-@\t\r]/.test(article) ? { v: article, s: { font: 'Calibri', size: 11, quote: true } } : article, null, qty] as Cell[])] }
  return buildXlsx([sheet])
}

/**
 * Файлы заявки на поставку Ozon, как в MP Hub: по файлу на кластер. Кластеры — сначала кластеры первого товара
 * распределения по убыванию поставки, потом остальные в порядке справочника; строки — в порядке распределения. Один
 * кластер — один xlsx, несколько — zip.
 */
export function supplyTemplates(distributions: Distribution[], refs: ClusterRef[], now: Date = new Date()): { name: string; data: Uint8Array; files: number } | null {
  if (!distributions.length) return null
  const names = refs.map((r) => r.name)
  const first = distributions[0].alloc
  const withQty = names.filter((n) => (first.get(n) ?? 0) > 0).map((n, i) => [n, i] as const).sort((a, b) => (first.get(b[0]) ?? 0) - (first.get(a[0]) ?? 0) || a[1] - b[1]).map(([n]) => n)
  const order = [...withQty, ...names.filter((n) => !withQty.includes(n))]
  const rank = new Map(order.map((n, i) => [n, i]))
  const lines: [number, number, number, string, string, number][] = []
  distributions.forEach((d, pos) => {
    for (const [cluster, qty] of d.alloc) if (qty > 0) lines.push([rank.get(cluster) ?? 1e6, pos, lines.length, d.article, cluster, qty])
  })
  lines.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
  const groups = new Map<string, [string, number][]>()
  for (const [, , , article, cluster, qty] of lines) {
    const list = groups.get(cluster) ?? []
    list.push([article, Math.trunc(qty)])
    groups.set(cluster, list)
  }
  if (!groups.size) return null
  const clusters = [...groups.keys()]
  if (clusters.length === 1) return { name: `${safeFileName(clusters[0])}.xlsx`, data: templateFile(groups.get(clusters[0])!), files: 1 }
  const used = new Set<string>()
  const files: ZipEntry[] = clusters.map((cluster) => {
    const base = safeFileName(cluster)
    let name = base
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n})`
    used.add(name.toLowerCase())
    return { name: `${name}.xlsx`, data: templateFile(groups.get(cluster)!) }
  })
  const stamp = `${String(now.getDate()).padStart(2, '0')}_${String(now.getMonth() + 1).padStart(2, '0')}_${now.getFullYear()}`
  return { name: `Шаблоны_поставки_${stamp}.zip`, data: zipFiles(files), files: files.length }
}
