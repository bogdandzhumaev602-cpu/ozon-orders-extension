// Обновление заказов и расхода из кабинета Ozon (перенос backend/refresh.py из MP Hub): магазин, открытый сейчас во вкладке
// кабинета, — FBO + FBS (что есть) + расход на рекламу по дням.
//
// При сбое: страница входа или проверка «не робот» — обновление останавливается, нули не записываются никогда; магазин
// получает итог с ошибкой. Нет доступа к заказам FBS или к «Продвижению» (HTTP 403) — мягкий пропуск с предупреждением.
// Уже записанные страницы остаются (запись повторяема). Только чтение: ничего в кабинете не меняется.
import { CabinetClient, CabinetError, LoginRequired, type CabinetPage } from './cabinet'
import { dayList, daySpans, mskIso, mskMoment, mskToday, shiftDay, unreadDays } from './dates'
import * as store from './db'
import { ParseError, pagePostingNumbers, parseAdStats, parsePostings, type Scheme } from './parse'
import type { Settings } from './settings'
import type { ShopRecord } from './views'

export const ADS_MAX_DAYS = 90 // предел периода запроса «Продвижения» в кабинете
export const DAILY_DAYS = 7 // первое обновление нового дня перечитывает неделю: отмены задним числом за 7 дней

/** Дочитывание выбранного периода идёт кусками не длиннее стольких дней. */
export const FILL_DAYS = 14

export class Cancelled extends Error {
  constructor() {
    super('Отменено пользователем')
    this.name = 'Cancelled'
  }
}

export interface Progress {
  fraction: number
  text: string
}

export interface RefreshResult {
  shops: { id: string; name: string; rows: number; pages: number; schemes: string[] }[]
  failed: { id: string; name: string; error: string }[]
  warnings: string[]
  updated: number
  total: number
}

export interface RefreshDeps {
  page: CabinetPage
  settings: Settings
  /** Пауза между запросами (в проверках — сразу). */
  sleep: (ms: number) => Promise<void>
  progress: (p: Progress) => void
  cancelled: () => boolean
  now?: () => number
  log?: (message: string) => void
  /** Какой магазин открыт в кабинете (узнаётся в начале обновления). */
  onCompany?: (company: { id: string; name: string }) => void
}

/** Что прочитано за один заход: строки, страницы, схемы, предупреждения. */
interface Tally {
  rows: number
  pages: number
  schemes: string[]
  notes: string[]
  adsDenied: boolean
}
const newTally = (): Tally => ({ rows: 0, pages: 0, schemes: [], notes: [], adsDenied: false })

/** Начало окна: первое за день успешное обновление магазина перечитывает DAILY_DAYS дней — так за неделю подтягиваются
 * отмены задним числом и хвост вчерашнего дня. Остальные обновления дня — только окно из настроек. */
export function dailyFirst(first: string, last: string, lastOkTo: string | null): string {
  if (lastOkTo !== null && lastOkTo >= last) return first
  const week = shiftDay(last, -(DAILY_DAYS - 1))
  return week < first ? week : first
}

export function errorText(exc: unknown): string {
  if (exc instanceof CabinetError || exc instanceof ParseError) return exc.message
  if (exc instanceof Error) return `Непредвиденная ошибка: ${exc.name}: ${exc.message}`
  return `Непредвиденная ошибка: ${String(exc)}`
}

export class Refresher {
  private client: CabinetClient
  private warnings: string[] = []
  private now: () => number

  constructor(private deps: RefreshDeps) {
    this.now = deps.now ?? Date.now
    this.client = new CabinetClient(deps.page, () => this.pause(), deps.log)
  }

  private check(): void {
    if (this.deps.cancelled()) throw new Cancelled()
  }

  private async pause(): Promise<void> {
    this.check()
    const { pauseMin, pauseMax } = this.deps.settings
    const seconds = pauseMin + Math.random() * Math.max(0, pauseMax - pauseMin)
    if (seconds > 0) await this.deps.sleep(seconds * 1000)
    this.check()
  }

  async refreshShop(shop: ShopRecord, share: [number, number]): Promise<RefreshResult['shops'][number]> {
    const name = shop.name
    const last = mskToday(this.now())
    let first = shiftDay(last, -(this.deps.settings.windowDays - 1))
    const lastOk = (await store.lastRuns([shop.company_id]))[shop.company_id]?.ok ?? null
    first = dailyFirst(first, last, lastOk?.period_to ?? null)
    const stamp = () => new Date(this.now()).toISOString()
    const started = stamp()
    const runId = await store.startRun(shop.company_id, first, last, started)
    const tally = newTally()
    const [low, high] = share
    const step = (fraction: number, text: string) => this.deps.progress({ fraction: low + (high - low) * fraction, text: `${name}: ${text}` })
    try {
      await this.readDays(shop, first, last, step, tally)
    } catch (exc) {
      const error = exc instanceof Cancelled ? 'Отменено пользователем' : errorText(exc)
      await store.finishRun(runId, { ok: false, rows: tally.rows, pages: tally.pages, error, schemes: tally.schemes }, stamp())
      throw exc
    }
    await store.markDaysLoaded(shop.company_id, first, last, started)
    await store.finishRun(runId, { ok: true, rows: tally.rows, pages: tally.pages, error: tally.notes.join(' '), schemes: tally.schemes, ads_denied: tally.adsDenied }, stamp())
    return { id: shop.company_id, name, rows: tally.rows, pages: tally.pages, schemes: tally.schemes }
  }

  /** Заказы FBO и FBS и расход на рекламу за дни [first, last] -> база. */
  private async readDays(shop: ShopRecord, first: string, last: string, step: (fraction: number, text: string) => void, tally: Tally): Promise<void> {
    const name = shop.name
    const start = mskMoment(first)
    const end = mskMoment(last, 23, 59, 59, 999)
    const sources: [Scheme, (id: string, a: number, b: number, l: string) => AsyncGenerator<unknown>, number, number][] = [
      ['fbo', (...a) => this.client.fboPages(...a), 0.0, 0.4],
      ['fbs', (...a) => this.client.fbsPages(...a), 0.4, 0.8],
    ]
    for (const [scheme, source, lo, hi] of sources) {
      let schemeRows = 0
      try {
        let number = 0
        const lookup = scheme === 'fbs' ? await store.skuLookup(shop.company_id) : undefined
        for await (const result of source(shop.company_id, start, end, name)) {
          number += 1
          const [rows] = parsePostings(result, { scheme, lookup })
          this.check()
          await store.replacePostings(shop.company_id, rows, pagePostingNumbers(result)) // одна транзакция на страницу
          schemeRows += rows.length
          tally.pages += 1
          step(lo + (hi - lo) * Math.min(0.9, number / (number + 1)), `${scheme.toUpperCase()}, страница ${number}`)
        }
      } catch (exc) {
        if (scheme === 'fbs' && exc instanceof CabinetError && exc.status === 403 && !(exc instanceof LoginRequired)) {
          this.note(name, 'FBS: у магазина нет доступа к заказам FBS (HTTP 403), схема пропущена.', tally)
          continue
        }
        throw exc
      }
      tally.rows += schemeRows
      if (scheme === 'fbo' || schemeRows) tally.schemes.push(scheme)
    }
    step(0.85, 'расход на рекламу')
    const week = shiftDay(last, -(ADS_MAX_DAYS - 1))
    const adFirst = first > week ? first : week
    let data: unknown = null
    try {
      data = await this.client.adStats(shop.company_id, mskIso(adFirst, false), mskIso(last, true))
    } catch (exc) {
      if (!(exc instanceof CabinetError) || exc.status !== 403 || exc instanceof LoginRequired) throw exc
      tally.adsDenied = true // мягкий пропуск: расход за этот запуск не пишется, ДРР магазина — «—»
      this.note(name, 'Продвижение: нет доступа к рекламе (HTTP 403), расход не записан.', tally)
    }
    if (!tally.adsDenied) {
      const days = parseAdStats(data)
      // дней без расхода Ozon не перечисляет: нулевой расход
      const filled = Object.fromEntries(dayList(adFirst, last).map((d) => [d, days[d] ?? 0]))
      this.check()
      await store.putSpend(shop.company_id, filled)
    }
  }

  private note(name: string, text: string, tally: Tally): void {
    tally.notes.push(text)
    if (!this.warnings.includes(`${name}: ${text}`)) this.warnings.push(`${name}: ${text}`)
  }

  /** Дочитать выбранный период: дни [from, to] до сегодняшнего, которых в базе ещё нет или которые прочитаны не до конца.
   * Читается кусками от поздних к ранним, каждый кусок сразу отмечается прочитанным: прерванное продолжается с того же
   * места. Итогом обновления это не считается: «Сейчас» и время последнего сбора не меняются. */
  async fill(ids: string[], from: string, to: string, saved: (companyId: string) => Promise<void> = async () => {}): Promise<RefreshResult> {
    this.deps.progress({ fraction: 0, text: 'Проверяю кабинет Ozon…' })
    await this.client.checkPage()
    const yesterday = shiftDay(mskToday(this.now()), -1)
    const last = to < yesterday ? to : yesterday
    const all = await store.listShops()
    const work: { shop: ShopRecord; span: [string, string] }[] = []
    for (const id of ids) {
      const shop = all.find((s) => s.company_id === id)
      if (!shop) continue
      for (const span of daySpans(unreadDays(await store.loadedDays(id), from, last), FILL_DAYS)) work.push({ shop, span })
    }
    const tallies = new Map<string, Tally>()
    for (const [index, { shop, span: [first, end] }] of work.entries()) {
      this.check()
      this.deps.onCompany?.({ id: shop.company_id, name: shop.name })
      const tally = tallies.get(shop.company_id) ?? newTally()
      tallies.set(shop.company_id, tally)
      const started = new Date(this.now()).toISOString()
      const label = `${first.slice(8)}.${first.slice(5, 7)}–${end.slice(8)}.${end.slice(5, 7)}`
      await this.readDays(shop, first, end, (fraction, text) => this.deps.progress({ fraction: (index + fraction) / work.length, text: `${shop.name}, ${label}: ${text}` }), tally)
      await store.markDaysLoaded(shop.company_id, first, end, started)
      await saved(shop.company_id)
    }
    const shops = [...tallies].map(([id, t]) => ({ id, name: all.find((s) => s.company_id === id)!.name, rows: t.rows, pages: t.pages, schemes: [...new Set(t.schemes)] }))
    return { shops, failed: [], warnings: this.warnings, updated: shops.length, total: shops.length }
  }

  /** Обновление магазина: заданного (target) или открытого сейчас во вкладке кабинета. Заказы и расход другого магазина
   * того же входа читаются по его id — в кабинете ничего не переключается. LoginRequired и Cancelled уходят наверх. */
  async run(target?: { id: string; name: string }): Promise<RefreshResult> {
    this.deps.progress({ fraction: 0, text: 'Проверяю кабинет Ozon…' })
    await this.client.checkPage()
    const company = target ?? (await this.client.currentCompany())
    this.deps.onCompany?.(company)
    const shop = await store.ensureShop(company)
    const done = await this.refreshShop(shop, [0, 1])
    this.deps.progress({ fraction: 1, text: `${shop.name}: обновлено` })
    return { shops: [done], failed: [], warnings: this.warnings, updated: 1, total: 1 }
  }
}
