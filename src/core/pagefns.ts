// Функции, которые выполняются внутри открытой страницы кабинета seller.ozon.ru (мир страницы, chrome.scripting).
// Их текст передаётся в страницу целиком, поэтому они ни на что снаружи не ссылаются. Куки и токены не читаются.

/**
 * Магазин, открытый сейчас в кабинете: {id, name}. Сначала из самой страницы: window.__companyId и список магазинов в
 * window.__INITIAL_STATE__ (так устроены разделы вроде «Заказов»). На страницах, где этого нет (главная — другое
 * приложение кабинета), — из страницы «Заказы», прочитанной обычным GET-запросом: кабинет отдаёт её для того же текущего
 * магазина, из её состояния берутся только id текущего магазина и названия магазинов. Не нашлось — null (нужен вход).
 */
export async function readCurrentCompany(): Promise<{ id: string; name: string } | null> {
  type User = { companyId?: unknown; companies?: { companyId?: unknown; name?: unknown }[] }
  const fromState = (state: unknown, liveId: unknown): { id: string; name: string } | null => {
    const user = (state as { store?: { user?: { user?: User } } } | undefined)?.store?.user?.user
    const id = String(liveId || user?.companyId || '').trim()
    if (!id || id === 'undefined' || id === 'null') return null
    const found = (user?.companies || []).find((c) => String(c.companyId) === id)
    return { id, name: found && found.name ? String(found.name) : `Магазин ${id}` }
  }
  const w = window as unknown as { __companyId?: unknown; __INITIAL_STATE__?: unknown }
  const live = fromState(w.__INITIAL_STATE__, w.__companyId)
  if (live && !live.name.startsWith('Магазин ')) return live
  let html = ''
  try {
    html = await (await fetch('/app/postings/fbo', { credentials: 'include' })).text()
  } catch {
    return live
  }
  const mark = 'window.__INITIAL_STATE__='
  const at = html.indexOf(mark)
  if (at < 0) return live
  // объект состояния вырезается по скобкам (с учётом строк): после него в том же скрипте идёт другой код
  const start = at + mark.length
  let depth = 0
  let inString = false
  let escaped = false
  let end = -1
  for (let j = start; j < html.length; j++) {
    const ch = html[j]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) {
      end = j + 1
      break
    }
  }
  if (end < 0) return live
  try {
    return fromState(JSON.parse(html.slice(start, end)), live?.id) ?? live
  } catch {
    return live
  }
}

/**
 * Все магазины этого входа в кабинет и id открытого сейчас: {current, companies}. Берётся из состояния страницы; на
 * страницах, где его нет, — из страницы «Заказы», прочитанной обычным GET-запросом (как в readCurrentCompany).
 * Функция самодостаточна: её текст целиком передаётся в страницу.
 */
export async function readCompanies(): Promise<{ current: string | null; companies: { id: string; name: string }[] } | null> {
  type User = { companyId?: unknown; companies?: { companyId?: unknown; name?: unknown }[] }
  const pick = (state: unknown, liveId: unknown): { current: string | null; companies: { id: string; name: string }[] } => {
    const user = (state as { store?: { user?: { user?: User } } } | undefined)?.store?.user?.user
    const current = String(liveId || user?.companyId || '').trim()
    const companies = (user?.companies || [])
      .map((c) => ({ id: String(c.companyId ?? '').trim(), name: String(c.name ?? '').trim() }))
      .filter((c) => c.id && c.id !== 'undefined' && c.id !== 'null')
      .map((c) => ({ id: c.id, name: c.name || `Магазин ${c.id}` }))
    return { current: current && current !== 'undefined' && current !== 'null' ? current : null, companies }
  }
  const w = window as unknown as { __companyId?: unknown; __INITIAL_STATE__?: unknown }
  const live = pick(w.__INITIAL_STATE__, w.__companyId)
  if (live.companies.length) return live
  let html = ''
  try {
    html = await (await fetch('/app/postings/fbo', { credentials: 'include' })).text()
  } catch {
    return live.current ? live : null
  }
  const mark = 'window.__INITIAL_STATE__='
  const at = html.indexOf(mark)
  if (at < 0) return live.current ? live : null
  const start = at + mark.length
  let depth = 0
  let inString = false
  let escaped = false
  let end = -1
  for (let j = start; j < html.length; j++) {
    const ch = html[j]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) {
      end = j + 1
      break
    }
  }
  if (end < 0) return live.current ? live : null
  try {
    const found = pick(JSON.parse(html.slice(start, end)), live.current)
    return found.companies.length || found.current ? found : null
  } catch {
    return live.current ? live : null
  }
}

/** GET файла из страницы: с её куками или без них (файл на сервере файлов Ozon). Ответ — строкой JSON: статус, тип и
 *  содержимое base64; не файл — начало текста. */
export async function getBytesFromPage(path: string, headers: Record<string, string>, credentials: 'include' | 'omit' = 'include'): Promise<string> {
  let r: Response
  try {
    r = await fetch(path, { method: 'GET', credentials, headers })
  } catch (e) {
    return JSON.stringify({ status: 0, error: String((e && (e as Error).message) || e) })
  }
  const type = r.headers.get('content-type') || ''
  if (/json|text|html/i.test(type)) return JSON.stringify({ status: r.status, type, head: (await r.text()).slice(0, 300) })
  const bytes = new Uint8Array(await r.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return JSON.stringify({ status: r.status, type, b64: btoa(binary) })
}

export function readState(): { title: string; captcha: boolean } {
  return {
    title: document.title || '',
    captcha: Boolean(document.querySelector("iframe[src*='captcha' i], [id*='captcha' i], [class*='captcha' i]")),
  }
}

/** POST из страницы с её куками (как это делает сам кабинет). Ответ — строкой; не-JSON — только первые 300 знаков. */
export async function postFromPage(path: string, body: unknown, headers: Record<string, string>): Promise<string> {
  let r: Response
  try {
    r = await fetch(path, { method: 'POST', credentials: 'include', headers, body: JSON.stringify(body) })
  } catch (e) {
    return JSON.stringify({ status: 0, error: String((e && (e as Error).message) || e) })
  }
  const text = await r.text()
  let ok = true
  try {
    JSON.parse(text)
  } catch {
    ok = false
  }
  return JSON.stringify({ status: r.status, text: ok ? text : '', head: ok ? '' : text.slice(0, 300) })
}
