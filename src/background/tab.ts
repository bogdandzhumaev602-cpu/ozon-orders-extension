// Открытая пользователем вкладка кабинета seller.ozon.ru: запросы выполняются внутри её страницы (fetch самого кабинета,
// с его куками). Расширение вкладки не открывает и не закрывает, куки и токены не видит.
import { CABINET_ORIGIN, CabinetError, LoginRequired, checkPageState, type BytesReply, type CabinetPage, type PageState, type RawReply } from '../core/cabinet'
import { getBytesFromPage, postFromPage, readCompanies, readCurrentCompany, readState } from '../core/pagefns'

const ERROR_MAX = 160

export class CabinetTab implements CabinetPage {
  constructor(private tabId: number) {}

  private async url(): Promise<string> {
    try {
      return (await chrome.tabs.get(this.tabId)).url ?? '' // адрес виден только для seller.ozon.ru (разрешённый сайт)
    } catch {
      throw new CabinetError('Вкладку кабинета Ozon закрыли во время обновления. Откройте кабинет и нажмите «Обновить».')
    }
  }

  async state(): Promise<PageState> {
    const url = await this.url()
    if (!url.startsWith(CABINET_ORIGIN)) return { url, title: '', captcha: false } // увели на вход (другой сайт)
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: this.tabId }, func: readState })
      const st = (res?.result ?? { title: '', captcha: false }) as { title: string; captcha: boolean }
      return { url, ...st }
    } catch (exc) {
      throw new CabinetError(`Страница кабинета Ozon не ответила (проверка страницы): ${short(exc)}. Повторите обновление.`)
    }
  }

  /** Вызов в странице. Ошибка (страница ушла на вход, перезагрузилась) — проверяем страницу: вход — LoginRequired. */
  private async inPage<A extends unknown[], R>(what: string, func: (...args: A) => R, args: A): Promise<Awaited<R>> {
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId: this.tabId }, world: 'MAIN', func, args })
      return res?.result as Awaited<R>
    } catch (exc) {
      try {
        checkPageState(await this.state())
      } catch (state) {
        if (state instanceof LoginRequired) throw state
      }
      throw new CabinetError(`Страница кабинета Ozon не ответила (${what}): ${short(exc)}. Если вы переходили по кабинету — нажмите «Обновить» ещё раз.`)
    }
  }

  async currentCompany(): Promise<{ id: string; name: string } | null> {
    return (await this.inPage('открытый магазин', readCurrentCompany, [])) ?? null
  }

  async companies(): Promise<{ current: string | null; companies: { id: string; name: string }[] } | null> {
    return (await this.inPage('список магазинов', readCompanies, [])) ?? null
  }

  async getBytes(path: string, headers: Record<string, string>, credentials: 'include' | 'omit' = 'include'): Promise<BytesReply> {
    const raw = await this.inPage('отчёт кабинета', getBytesFromPage, [path, headers, credentials])
    try {
      return JSON.parse(String(raw)) as BytesReply
    } catch {
      throw new CabinetError('Кабинет Ozon ответил не так, как ждали: Ozon изменил раздел «Экономика магазина».')
    }
  }

  async post(path: string, body: unknown, headers: Record<string, string>): Promise<RawReply> {
    const raw = await this.inPage('запрос к кабинету', postFromPage, [path, body, headers])
    try {
      return JSON.parse(String(raw)) as RawReply
    } catch {
      throw new CabinetError('Кабинет Ozon ответил не JSON: Ozon изменил ответ или показал другую страницу.')
    }
  }
}

function short(exc: unknown): string {
  const text = exc instanceof Error ? exc.message : String(exc)
  return text.split(/\s+/).join(' ').slice(0, ERROR_MAX) || 'ошибка'
}
