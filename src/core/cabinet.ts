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
export const ADS_PATH = '/performance-api/seller-api/adv-performance-adrev/adrev/v1/stats'
/** «Финансы → Экономика магазина»: «Отчёт по начислениям» (тот же xlsx, что кабинет отдаёт кнопкой «Скачать» и что
 *  загружается в MP Hub) за дни [date_from, date_to] — GET, ответ — файл, расширение читает его в памяти. */
export const REPORT_PATH = '/api/site/self-gateway/api/accruals/reports/download'
/** «Товары → Список товаров»: артикул, SKU, название, цена. */
export const PRODUCTS_PATH = '/api/v1/products/list-by-filter'
/** «Аналитика → Отчёты → Заказы» (CSV, тот же файл, что загружается в MP Hub): заказать отчёт, узнать готовность, забрать. */
export const ORDERS_REPORT_PATH = '/api/report/company/postings'
export const REPORT_STATUS_PATH = '/api/report/status'
export const REPORT_DOWNLOAD_PATH = '/api/report/download'
/** «FBO → Управление остатками → Скачать отчёт» (xlsx, листы «Товары» и «Товар-склад», как в MP Hub). */
export const STOCK_REPORT_PATH = '/api/som-stocks-bff/StockManagementV3/CreateAsyncStockReport'
export const STOCK_STATUS_PATH = '/api/som-stocks-bff/StockManagementV3/GetAsyncStockReportStatus'
export const STOCK_DOWNLOAD_PATH = '/api/som-stocks-bff/StockManagementV3/DownloadAsyncStockReport'
/** Готовый файл остатков Ozon отдаёт временной ссылкой на своё хранилище файлов (без входа). */
const ozonFileUrl = (url: string): boolean => {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && /(^|\.)ozone\.ru$/i.test(u.hostname)
  } catch {
    return false
  }
}
/** Сколько ждать готовности отчёта Ozon (раз в 2 секунды). */
const REPORT_WAIT_STEPS = 90
/** Только эти адреса расширение вызывает в кабинете — все они читают данные (POST здесь — это поиск с фильтром). */
export const ALLOWED_PATHS = [FBO_PATH, FBS_PATH, ADS_PATH, REPORT_PATH, PRODUCTS_PATH, ORDERS_REPORT_PATH, REPORT_STATUS_PATH, REPORT_DOWNLOAD_PATH, STOCK_REPORT_PATH, STOCK_STATUS_PATH, STOCK_DOWNLOAD_PATH] as const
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

/** Ответ запроса файла: статус, тип и содержимое base64 (или начало текста, если пришёл не файл). */
export interface BytesReply {
  status: number
  type?: string
  b64?: string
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
  /** GET-запрос файла из страницы: статус и содержимое (base64), не-файл — начало текста. */
  getBytes?(path: string, headers: Record<string, string>, credentials?: 'include' | 'omit'): Promise<BytesReply>
  /** Все магазины этого входа и какой из них открыт сейчас. */
  companies?(): Promise<{ current: string | null; companies: { id: string; name: string }[] } | null>
}

/** Заголовки, с которыми кабинет сам ходит за данными раздела; магазин выбирает x-o3-company-id. */
const sellerUi = (companyId: string, pageType?: string): Record<string, string> => ({
  'x-o3-app-name': 'seller-ui',
  'x-o3-language': 'ru',
  'x-o3-company-id': String(companyId),
  ...(pageType ? { 'x-o3-page-type': pageType } : {}),
})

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
    /** Пауза между вопросами «готов ли отчёт» (в проверках — без ожидания). */
    private wait: (ms: number) => Promise<void> = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {}

  async checkPage(): Promise<void> {
    checkPageState(await this.page.state())
  }

  async currentCompany(): Promise<{ id: string; name: string }> {
    const found = await this.page.currentCompany()
    if (!found) throw new LoginRequired(`В кабинете Ozon не нашёлся открытый магазин: вход потерян или Ozon изменил страницу. ${LOGIN_TEXT}`)
    return { id: String(found.id), name: String(found.name) }
  }

  /** light — маленький запрос из серии (остатки одного товара): вместо «человеческой» паузы короткая. */
  private async post(path: (typeof ALLOWED_PATHS)[number], body: unknown, headers: Record<string, string> = {}, light = false): Promise<unknown> {
    if (!ALLOWED_PATHS.includes(path)) throw new CabinetError('Запрос к этому адресу кабинета расширению не разрешён.')
    if (!this.first) await (light ? new Promise<void>((resolve) => setTimeout(resolve, 120)) : this.pause())
    this.first = false
    return readReply(await this.page.post(path, body, { Accept: 'application/json', 'Content-Type': 'application/json', ...headers }))
  }

  /** Магазины этого входа в кабинет и тот, что открыт сейчас. */
  async companies(): Promise<{ current: string | null; companies: { id: string; name: string }[] }> {
    const found = this.page.companies ? await this.page.companies() : null
    if (!found || found.companies.length === 0) throw new LoginRequired(`В кабинете Ozon не нашлись магазины: вход потерян или Ozon изменил страницу. ${LOGIN_TEXT}`)
    return { current: found.current ? String(found.current) : null, companies: found.companies.map((c) => ({ id: String(c.id), name: String(c.name) })) }
  }

  /** «Отчёт по начислениям» магазина за дни [from, to] (не больше месяца) — файл xlsx, как его скачивает кабинет. */
  async accrualsReport(companyId: string, from: string, to: string): Promise<Uint8Array> {
    if (!this.page.getBytes) throw new CabinetError('Эта вкладка не умеет читать отчёты кабинета.')
    if (!this.first) await this.pause()
    this.first = false
    const reply = await this.page.getBytes(`${REPORT_PATH}?${new URLSearchParams({ date_from: from, date_to: to }).toString()}`, { Accept: '*/*', ...sellerUi(companyId, 'finances-other') })
    const status = Number(reply.status || 0)
    if (status === 0) throw new CabinetError(`Нет связи с кабинетом Ozon: ${String(reply.error ?? '').slice(0, 120)}. Проверьте интернет и повторите.`)
    const head = String(reply.head ?? '').toLowerCase()
    if (status === 401 || [...CAPTCHA_MARKERS, '<html', 'login'].some((m) => head.includes(m))) throw new LoginRequired(`Нужен вход в кабинет Ozon (или Ozon показал проверку «вы не робот»). ${LOGIN_TEXT}`)
    if (status === 429) throw new CabinetError('Ozon ответил «слишком много запросов». Подождите несколько минут и повторите.', status)
    if (status >= 400) throw new CabinetError(`Кабинет Ozon не отдал «Отчёт по начислениям» (ошибка HTTP ${status}). Повторите позже.`, status)
    if (!reply.b64) throw new CabinetError('Кабинет Ozon вместо «Отчёта по начислениям» прислал не файл: Ozon изменил раздел «Экономика магазина».', status)
    const binary = atob(reply.b64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    this.log(`отчёт по начислениям ${from}…${to}: ${bytes.length} байт`)
    return bytes
  }

  /** Товары магазина: артикул, SKU, название, цена (вместе с архивными). */
  async products(companyId: string): Promise<unknown[]> {
    const all: unknown[] = []
    let cursor = ''
    const seen = new Set<string>()
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = {
        aggregate: { parts: ['PART_ITEM', 'PART_SOURCE', 'PART_STATUS', 'PART_PRICE', 'PART_ARCHIVE'], attribute_ids: [], human_texts: true },
        filters: { search: '', categories: [], price_color_indexes: [] },
        visibility: 'ALL',
        sort_by: 'SORT_BY_CREATED_AT',
        sort_dir: 'SORT_DIRECTION_DESC',
        company_id: String(companyId),
        return_total_items: true,
        offset: 0,
        limit: PAGE_LIMIT,
        cursor,
      }
      const data = await this.post(PRODUCTS_PATH, body, sellerUi(companyId))
      if (!isObj(data) || !Array.isArray(data.products)) throw new CabinetError('Кабинет Ozon ответил на запрос списка товаров в незнакомом виде: Ozon изменил раздел «Товары».')
      all.push(...data.products)
      cursor = String(data.cursor || '')
      if (data.products.length < PAGE_LIMIT || !cursor) return all
      if (seen.has(cursor)) throw new CabinetError('Кабинет Ozon вернул тот же курсор списка товаров дважды: список не прочитан до конца.')
      seen.add(cursor)
    }
    throw new CabinetError(`Список товаров длиннее ${MAX_PAGES} страниц: чтение остановлено.`)
  }

  /** Ждёт готовности отчёта Ozon: ask() отвечает «готов», «ещё готовится» или текст ошибки. */
  private async waitReport(what: string, ask: () => Promise<'ready' | 'wait' | string>): Promise<void> {
    for (let step = 0; step < REPORT_WAIT_STEPS; step++) {
      await this.wait(2000)
      const state = await ask()
      if (state === 'ready') return
      if (state !== 'wait') throw new CabinetError(`Ozon не смог подготовить отчёт «${what}»: ${state}. Повторите позже.`)
    }
    throw new CabinetError(`Ozon готовит отчёт «${what}» дольше трёх минут. Повторите позже.`)
  }

  /** «Заказы» одной схемы (CSV, как кнопка «Скачать отчёт» в «Аналитика → Отчёты») за время [from, to] (ISO, UTC). */
  async ordersReport(companyId: string, scheme: 'fbo' | 'fbs', from: string, to: string): Promise<string> {
    const headers = sellerUi(companyId, 'analytics_other_domain')
    const made = await this.post(ORDERS_REPORT_PATH, { filter: { processed_at_from: from, processed_at_to: to, delivery_schema: scheme }, lang: 'RU', with: { analytics_data: true, jewelry_codes: false, customer_data: false }, company_id: String(companyId), sort_dir: 'desc' }, headers)
    const code = isObj(made) && typeof made.code === 'string' ? made.code : ''
    if (!code) throw new CabinetError('Кабинет Ozon не начал готовить отчёт «Заказы»: Ozon изменил раздел «Аналитика → Отчёты».')
    await this.waitReport('Заказы', async () => {
      const state = await this.post(REPORT_STATUS_PATH, { code }, headers, true)
      const status = isObj(state) ? String(state.status ?? '') : ''
      if (status === 'success') return 'ready'
      if (['processing', 'waiting', 'pending', 'new', 'in_progress', ''].includes(status)) return 'wait'
      return isObj(state) && state.error ? String(state.error).slice(0, 120) : status
    })
    const got = await this.post(REPORT_DOWNLOAD_PATH, { company_id: String(companyId), code }, headers)
    const result = isObj(got) && isObj(got.result) ? got.result : null
    const content = result && typeof result.file_content === 'string' ? result.file_content : ''
    if (!content) throw new CabinetError('Кабинет Ozon прислал отчёт «Заказы» без файла: Ozon изменил раздел «Аналитика → Отчёты».')
    const binary = atob(content)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    this.log(`отчёт «Заказы» ${scheme.toUpperCase()} ${from}…${to}: ${bytes.length} байт`)
    return new TextDecoder('utf-8').decode(bytes)
  }

  /** «Управление остатками» (xlsx, как кнопка «Скачать отчёт» раздела «FBO → Управление остатками»). */
  async stockReport(companyId: string): Promise<Uint8Array> {
    if (!this.page.getBytes) throw new CabinetError('Эта вкладка не умеет читать отчёты кабинета.')
    const headers = sellerUi(companyId, 'fbo-stocks')
    const made = await this.post(STOCK_REPORT_PATH, { filters: {} }, headers)
    const job = isObj(made) && typeof made.reportJobId === 'string' ? made.reportJobId : ''
    if (!job) throw new CabinetError('Кабинет Ozon не начал готовить отчёт «Управление остатками»: Ozon изменил раздел.')
    await this.waitReport('Управление остатками', async () => {
      const state = await this.post(STOCK_STATUS_PATH, { reportJobId: job }, headers, true)
      const status = isObj(state) ? String(state.status ?? '') : ''
      return status === 'Completed' ? 'ready' : status === 'InProgress' || status === '' ? 'wait' : status
    })
    const link = await this.post(STOCK_DOWNLOAD_PATH, { reportJobId: job }, headers)
    const url = isObj(link) && typeof link.temporaryDownloadUrl === 'string' ? link.temporaryDownloadUrl : ''
    if (!ozonFileUrl(url)) throw new CabinetError('Кабинет Ozon прислал ссылку на отчёт «Управление остатками» не на свой сервер файлов: расширение её не открывает.')
    const reply = await this.page.getBytes(url, { Accept: '*/*' }, 'omit')
    const status = Number(reply.status || 0)
    if (status === 0) throw new CabinetError(`Нет связи с сервером файлов Ozon: ${String(reply.error ?? '').slice(0, 120)}. Повторите.`)
    if (status >= 400 || !reply.b64) throw new CabinetError(`Сервер файлов Ozon не отдал отчёт «Управление остатками» (HTTP ${status}). Повторите.`, status)
    const binary = atob(reply.b64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    this.log(`отчёт «Управление остатками»: ${bytes.length} байт`)
    return bytes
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
