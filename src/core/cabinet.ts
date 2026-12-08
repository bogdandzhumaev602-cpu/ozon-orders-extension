// Чтение кабинета продавца Ozon изнутри открытой пользователем вкладки seller.ozon.ru: fetch выполняется в самой странице
// (как будто его сделал кабинет), с её куками. Расширение куки и токены не читает, не хранит и никуда не отправляет: в запрос
// уходят только тело и заголовки x-o3-* с id компании, а в текст ошибки — короткое начало ответа.
// Перенос backend/engine/cabinet.py из MP Hub. Адреса внутренние и недокументированные, могут поменяться: форма ответа
// проверяется (parse.ts), любое неожиданное — остановка, а не ноль. Только чтение: ни один запрос ничего не меняет.
import { isoUtc } from './dates'

export const CABINET_ORIGIN = 'https://seller.ozon.ru'
export const CABINET_URL = `${CABINET_ORIGIN}/app/postings/fbo` // куда отправлять пользователя, если кабинет не открыт
export const FBO_PATH = '/api/site/fbo-posting-service/posting/list'
export const FBS_PATH = '/api/posting-service/seller-ui/fbs/posting/list'
export const FBS_DETAIL_PATH = '/api/posting-service/v2/fbs/posting/get' // подробности отправления: валюта покупателя
export const ADS_PATH = '/performance-api/seller-api/adv-performance-adrev/adrev/v1/stats'
/** Только эти адреса расширение вызывает в кабинете — все они читают данные (POST здесь — это поиск с фильтром). */
export const ALLOWED_PATHS = [FBO_PATH, FBS_PATH, FBS_DETAIL_PATH, ADS_PATH] as const
export const PAGE_LIMIT = 1000
export const MAX_PAGES = 300 // предохранитель от бесконечного курсора
export const LOGIN_MARKERS = ['/login', '/auth', 'sso.', 'passport', 'id.ozon', 'signin', 'registration']
export const CAPTCHA_MARKERS = ['antibot', 'captcha', 'доступ ограничен', 'access denied']
const PROMOTION_TYPES = ['PROMOTION_TYPE_TOP_PROMOTION', 'PROMOTION_TYPE_STENCILS', 'PROMOTION_TYPE_SEARCH_PROMO', 'PROMOTION_TYPE_SEARCH_PROMO_ALL_SKU', 'PROMOTION_TYPE_OVERTOP']

export const LOGIN_TEXT = 'Войдите в кабинет Ozon (seller.ozon.ru) в этом браузере и откройте окно расширения ещё раз.'

/** Кабинет ответил не так, как ждали (ошибка HTTP, не та форма ответа). Текст объясняет, что делать. */
export class CabinetError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'CabinetError'
    this.status = status
  }
}

/** Страница входа или проверка «вы не робот»: нужен ручной вход, обходить нельзя. */
export class LoginRequired extends CabinetError {
  constructor(message: string) {
    super(message)
    this.name = 'LoginRequired'
  }
}

/** Ответ fetch из страницы: статус и текст (если это JSON) или начало текста (если нет). */
export interface RawReply {
  status: number
  text?: string
  head?: string
  error?: string
}

export interface PageState {
  url: string
  title: string
  captcha: boolean
}

/** Вкладка кабинета: так фоновая часть делает запросы. В проверках подменяется имитацией. */
export interface CabinetPage {
  state(): Promise<PageState>
  /** Магазин, открытый сейчас в кабинете; null — не найден (вход потерян). */
  currentCompany(): Promise<{ id: string; name: string } | null>
  post(path: string, body: unknown, headers: Record<string, string>): Promise<RawReply>
}

/** Проверка состояния страницы: вход, проверка «не робот», чужой адрес. */
export function checkPageState(state: PageState): void {
  const title = (state.title || '').toLowerCase()
  if (state.captcha || CAPTCHA_MARKERS.some((m) => title.includes(m))) {
    throw new LoginRequired(`Ozon показал проверку «вы не робот». Откройте seller.ozon.ru, пройдите проверку сами и нажмите «Обновить».`)
  }
  let url: URL | null = null
  try {
    url = new URL(state.url)
  } catch {
    url = null
  }
  if (!url || url.origin !== CABINET_ORIGIN || LOGIN_MARKERS.some((m) => url!.pathname.toLowerCase().includes(m))) {
    throw new LoginRequired(`Нужен вход в кабинет Ozon: Ozon открыл страницу входа. ${LOGIN_TEXT}`)
  }
}

/** Разбор ответа fetch: статусы, вход, JSON. Любая неожиданность — исключение. */
export function readReply(reply: RawReply): unknown {
  const status = Number(reply.status || 0)
  if (status === 0) throw new CabinetError(`Нет связи с кабинетом Ozon: ${String(reply.error ?? '').slice(0, 120)}. Проверьте интернет и повторите обновление.`)
  let json: unknown = undefined
  if (reply.text) {
    try {
      json = JSON.parse(reply.text)
    } catch {
      throw new CabinetError('Кабинет Ozon ответил не JSON: Ozon изменил ответ или показал другую страницу.', status)
    }
  }
  const head = String(reply.head ?? '').toLowerCase()
  if (status === 401 || ((status === 403 || status === 200) && json === undefined && [...CAPTCHA_MARKERS, '<html', 'login'].some((m) => head.includes(m)))) {
    throw new LoginRequired(`Нужен вход в кабинет Ozon (или Ozon показал проверку «вы не робот»). ${LOGIN_TEXT}`)
  }
  if (status === 429) throw new CabinetError('Ozon ответил «слишком много запросов». Подождите несколько минут и повторите; можно увеличить паузу между запросами в настройках.', status)
  if (status >= 400) throw new CabinetError(`Кабинет Ozon ответил ошибкой HTTP ${status}. Повторите позже; если не проходит, Ozon мог изменить внутренний адрес.`, status)
  if (json === undefined) throw new CabinetError('Кабинет Ozon ответил не JSON: Ozon изменил ответ или показал другую страницу.', status)
  return json
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Запросы к кабинету с одной открытой вкладки. pause() — случайная пауза между запросами (человеческий темп). */
export class CabinetClient {
  private first = true
  constructor(
    private page: CabinetPage,
    private pause: () => Promise<void>,
    private log: (message: string) => void = () => {},
  ) {}

  async checkPage(): Promise<void> {
    checkPageState(await this.page.state())
  }

  async currentCompany(): Promise<{ id: string; name: string }> {
    const found = await this.page.currentCompany()
    if (!found) throw new LoginRequired(`В кабинете Ozon не нашёлся открытый магазин: вход потерян или Ozon изменил страницу. ${LOGIN_TEXT}`)
    return { id: String(found.id), name: String(found.name) }
  }

  private async post(path: (typeof ALLOWED_PATHS)[number], body: unknown, headers: Record<string, string> = {}): Promise<unknown> {
    if (!ALLOWED_PATHS.includes(path)) throw new CabinetError('Запрос к этому адресу кабинета расширению не разрешён.')
    if (!this.first) await this.pause()
    this.first = false
    return readReply(await this.page.post(path, body, { Accept: 'application/json', 'Content-Type': 'application/json', ...headers }))
  }

  /** Страницы FBO по курсору: отдаёт содержимое result каждой страницы. */
  async *fboPages(companyId: string, from: number, to: number, label: string): AsyncGenerator<unknown> {
    let cursor = ''
    const seen = new Set<string>()
    for (let number = 1; number <= MAX_PAGES; number++) {
      const body: Obj = {
        filter: { company_id: String(companyId), posting_number: [], processed_at_from: isoUtc(from, true), processed_at_to: isoUtc(to, true), product_offer_id: '', product_title: '', status_alias: [], substatus_alias: [] },
        limit: String(PAGE_LIMIT),
        sort_dir: 'desc',
      }
      if (cursor) body.cursor = cursor
      const data = await this.post(FBO_PATH, body)
      const result = isObj(data) ? data.result : undefined
      this.log(`${label}: FBO, страница ${number}, отправлений ${countOf(result)}`)
      yield result
      cursor = isObj(result) ? String(result.cursor || '') : ''
      if (!cursor) return
      if (seen.has(cursor)) throw new CabinetError('Кабинет Ozon вернул тот же курсор страницы дважды: список заказов не прочитан до конца.')
      seen.add(cursor)
    }
    throw new CabinetError(`Список заказов длиннее ${MAX_PAGES} страниц: чтение остановлено.`)
  }

  /** Страницы FBS: пагинация по has_next и cursor. company_id в теле — число. */
  async *fbsPages(companyId: string, from: number, to: number, label: string): AsyncGenerator<unknown> {
    const company = /^\d+$/.test(companyId) ? Number(companyId) : companyId
    let cursor = ''
    const seen = new Set<string>()
    for (let number = 1; number <= MAX_PAGES; number++) {
      const body = {
        filter: { company_id: company, delivery_groups: ['all'], processed_at_from: isoUtc(from, false), processed_at_to: isoUtc(to, false), ext_type: [] },
        sort: 'in_process_at',
        sort_dir: 'desc',
        limit: PAGE_LIMIT,
        cursor,
      }
      const data = await this.post(FBS_PATH, body)
      const result = isObj(data) ? data.result : undefined
      this.log(`${label}: FBS, страница ${number}, отправлений ${countOf(result)}`)
      yield result
      if (!isObj(result) || result.has_next !== true) return
      cursor = String(result.cursor || '')
      if (!cursor || seen.has(cursor)) throw new CabinetError('Кабинет Ozon сообщил о следующей странице FBS без нового курсора: список заказов не прочитан до конца.')
      seen.add(cursor)
    }
    throw new CabinetError(`Список заказов FBS длиннее ${MAX_PAGES} страниц: чтение остановлено.`)
  }

  /** Подробности одного отправления FBS (только чтение): из них берётся валюта покупателя. Личные данные покупателя в
   * ответе есть, но расширение их не читает и не сохраняет. */
  async fbsDetail(companyId: string, postingNumber: string): Promise<unknown> {
    const company = /^\d+$/.test(companyId) ? Number(companyId) : companyId
    const data = await this.post(FBS_DETAIL_PATH, { posting_number: postingNumber, company_id: company })
    return isObj(data) ? data.result : undefined
  }

  /** «Продвижение → Аналитика продвижения»: расход по дням. Магазин выбирает только x-o3-company-id. */
  async adStats(companyId: string, startIso: string, endIso: string): Promise<unknown> {
    const body = {
      filters: { promotionTypes: PROMOTION_TYPES, dateBoundsFormatted: { from: startIso, to: endIso }, platform: ['OZON', 'OZON_SELECT'] },
      groupBy: 'GROUP_BY_SKU',
      page: '1',
      pageSize: '10',
      sortBy: { sortBy: 'SORT_BY_INVALID', desc: true },
      disableModelAttribution: false,
      enableAutopilotGrouping: false,
    }
    return this.post(ADS_PATH, body, { 'x-o3-app-name': 'performance-sc', 'x-o3-language': 'ru', 'x-o3-company-id': String(companyId) })
  }
}

function countOf(result: unknown): number {
  return isObj(result) && Array.isArray(result.postings) ? result.postings.length : 0
}
