// Определение открытого магазина: состояние раздела, шапка главной, запасные запросы (Ozon иногда отвечает не той страницей).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentOf, readCompanies } from '../src/core/pagefns'

const state = { store: { user: { user: { companyId: '22', companies: [{ companyId: '11', name: 'Первый' }, { companyId: '22', name: 'Второй {"}' }] } } } }
const header = JSON.stringify({ controls: { companyControl: { currentCompany: { id: 22, name: 'Второй' }, companies: [{ id: 11, name: 'Первый' }, { id: 22, name: 'Второй' }] } } })
const sectionHtml = `<script>window.__INITIAL_STATE__=${JSON.stringify(state)};window.x={}</script>`
const docOf = (states: string[]) => ({ querySelectorAll: () => states.map((s) => ({ getAttribute: () => s })) })

function page(opts: { state?: unknown; id?: unknown; header?: string[]; replies?: (string | Error)[] }) {
  const replies = [...(opts.replies ?? [])]
  const fetched = vi.fn(async () => {
    const next = replies.shift() ?? new Error('нет ответа')
    if (next instanceof Error) throw next
    return { text: async () => next }
  })
  vi.stubGlobal('window', { __INITIAL_STATE__: opts.state, __companyId: opts.id })
  vi.stubGlobal('document', docOf(opts.header ?? []))
  vi.stubGlobal('DOMParser', class {
    parseFromString(html: string) {
      return docOf(html.startsWith('HEADER') ? [html.slice(6)] : [])
    }
  })
  vi.stubGlobal('fetch', fetched)
  vi.stubGlobal('setTimeout', (fn: () => void) => void queueMicrotask(fn))
  return fetched
}

afterEach(() => vi.unstubAllGlobals())

describe('открытый магазин', () => {
  it('раздел кабинета: берётся из состояния страницы, без запросов; __companyId главнее', async () => {
    const fetched = page({ state, id: 11 })
    const found = await readCompanies()
    expect(currentOf(found)).toEqual({ id: '11', name: 'Первый' })
    expect(found?.companies).toHaveLength(2)
    expect(fetched).not.toHaveBeenCalled()
  })

  it('главная: берётся из шапки, без запросов; посторонние и битые data-state пропускаются', async () => {
    const fetched = page({ header: ['{"main":{}}', '{"companyControl"', header] })
    expect(currentOf(await readCompanies())).toEqual({ id: '22', name: 'Второй' })
    expect(fetched).not.toHaveBeenCalled()
  })

  it('шапки нет, Ozon ответил не той страницей — следующая попытка находит магазин', async () => {
    const fetched = page({ replies: ['<html>другая страница</html>', sectionHtml] })
    expect(currentOf(await readCompanies())).toEqual({ id: '22', name: 'Второй {"}' })
    expect(fetched).toHaveBeenCalledTimes(2)
  })

  it('на адрес раздела пришла главная — магазин берётся из её шапки', async () => {
    page({ replies: [`HEADER${header}`] })
    expect(currentOf(await readCompanies())).toEqual({ id: '22', name: 'Второй' })
  })

  it('входа нет: три попытки и null', async () => {
    const fetched = page({ replies: [new Error('сеть'), '<html>вход</html>', '<html>вход</html>'] })
    expect(currentOf(await readCompanies())).toBeNull()
    expect(fetched).toHaveBeenCalledTimes(3)
  })
})
