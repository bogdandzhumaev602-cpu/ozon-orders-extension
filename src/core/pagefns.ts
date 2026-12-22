// Функции, которые выполняются внутри открытой страницы кабинета seller.ozon.ru (мир страницы, chrome.scripting).
// Их текст передаётся в страницу целиком, поэтому они ни на что снаружи не ссылаются. Куки и токены не читаются.

type Company = { id: string; name: string }
export type Companies = { current: string | null; companies: Company[] }

/**
 * Все магазины этого входа в кабинет и id открытого сейчас. Источники по порядку:
 * 1) состояние раздела window.__INITIAL_STATE__ («Заказы», «Товары» и другие);
 * 2) шапка страницы: на главной (другое приложение кабинета) список магазинов и открытый лежат в data-state шапки;
 * 3) страницы «Заказы» и «Товары», прочитанные обычным GET-запросом, — до трёх попыток: Ozon изредка отвечает на адрес
 *    раздела не той страницей, и один такой ответ не должен выглядеть как «нет входа».
 * Не нашлось — null (нужен вход). Функция самодостаточна: её текст целиком передаётся в страницу.
 */
export async function readCompanies(): Promise<Companies | null> {
  type User = { companyId?: unknown; companies?: { companyId?: unknown; name?: unknown }[] }
  type Control = { currentCompany?: { id?: unknown } | null; companies?: { id?: unknown; name?: unknown }[] }
  const text = (value: unknown): string => {
    const s = String(value ?? '').trim()
    return s === 'undefined' || s === 'null' ? '' : s
  }
  const build = (current: unknown, list: { id: unknown; name: unknown }[]): Companies => ({
    current: text(current) || null,
    companies: list.map((c) => ({ id: text(c.id), name: text(c.name) })).filter((c) => c.id).map((c) => ({ id: c.id, name: c.name || `Магазин ${c.id}` })),
  })
  const fromState = (state: unknown, liveId?: unknown): Companies => {
    const user = (state as { store?: { user?: { user?: User } } } | undefined)?.store?.user?.user
    return build(liveId || user?.companyId, (user?.companies || []).map((c) => ({ id: c.companyId, name: c.name })))
  }
  const fromHeader = (doc: Document): Companies | null => {
    for (const el of Array.from(doc.querySelectorAll('[data-state]'))) {
      const raw = el.getAttribute('data-state') || ''
      if (!raw.includes('"companyControl"')) continue
      try {
        const control = (JSON.parse(raw) as { controls?: { companyControl?: Control } }).controls?.companyControl
        const found = build(control?.currentCompany?.id, (control?.companies || []).map((c) => ({ id: c.id, name: c.name })))
        if (found.current && found.companies.length) return found
      } catch {
        // не та шапка — смотрим дальше
      }
    }
    return null
  }
  const fromHtml = (html: string): Companies | null => {
    const mark = 'window.__INITIAL_STATE__='
    const at = html.indexOf(mark)
    if (at < 0) return fromHeader(new DOMParser().parseFromString(html, 'text/html'))
    // объект состояния вырезается по скобкам (с учётом строк): после него в том же скрипте идёт другой код
    const start = at + mark.length
    let depth = 0
    let inString = false
    let escaped = false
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
      else if (ch === '}' && --depth === 0) return fromState(JSON.parse(html.slice(start, j + 1)))
    }
    return null
  }

  const w = window as unknown as { __companyId?: unknown; __INITIAL_STATE__?: unknown }
  const live = fromState(w.__INITIAL_STATE__, w.__companyId)
  if (live.current && live.companies.some((c) => c.id === live.current)) return live
  const header = fromHeader(document)
  if (header) return header
  const paths = ['/app/postings/fbo', '/app/products', '/app/postings/fbo']
  for (let i = 0; i < paths.length; i++) {
    if (i) await new Promise((resolve) => setTimeout(resolve, 700))
    try {
      const found = fromHtml(await (await fetch(paths[i], { credentials: 'include', signal: AbortSignal.timeout(15000) })).text())
      if (found && found.companies.length && (live.current || found.current)) return { current: live.current || found.current, companies: found.companies }
    } catch {
      // нет ответа или неожиданное содержимое — следующая попытка
    }
  }
  return live.current ? live : null
}

/** Магазин, открытый сейчас в кабинете; null — не найден (нужен вход). */
export function currentOf(found: Companies | null | undefined): Company | null {
  if (!found?.current) return null
  return found.companies.find((c) => c.id === found.current) ?? { id: found.current, name: `Магазин ${found.current}` }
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
