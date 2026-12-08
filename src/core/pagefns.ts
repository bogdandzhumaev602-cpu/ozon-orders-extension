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
