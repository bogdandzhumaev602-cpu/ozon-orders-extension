// Сохранение файла на компьютер и чтение выбранного файла. Файл собирается прямо на странице расширения и никуда не уходит.
import { pasteToTable } from '../core/goods'
import { readXlsx } from '../core/xlsx'

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Имя файла без знаков, запрещённых в Windows. */
export const fileName = (name: string): string => name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()

export function saveBytes(name: string, data: Uint8Array, mime: string = XLSX_MIME): void {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName(name)
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Выбранный файл -> таблица: Excel (.xlsx) или текст (CSV через «;» или табуляцию). */
export async function fileToTable(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) return readXlsx(await file.arrayBuffer())
  if (/\.xls$/i.test(file.name)) throw new Error('Старый формат .xls не читается: сохраните файл как .xlsx («Книга Excel») и загрузите снова.')
  return pasteToTable(await file.text())
}

/** Окно выбора файла. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}
