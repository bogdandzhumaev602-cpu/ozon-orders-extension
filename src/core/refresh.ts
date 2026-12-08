// Обновление заказов и расхода из кабинета Ozon (перенос backend/refresh.py из MP Hub): магазин, открытый сейчас во вкладке
// кабинета, — FBO + FBS (что есть) + расход на рекламу по дням.
//
// При сбое: страница входа или проверка «не робот» — обновление останавливается, нули не записываются никогда; магазин
// получает итог с ошибкой. Нет доступа к заказам FBS или к «Продвижению» (HTTP 403) — мягкий пропуск с предупреждением.
// Уже записанные страницы остаются (запись повторяема). Только чтение: ничего в кабинете не меняется.
import { CabinetClient, CabinetError, LoginRequired, type CabinetPage } from './cabinet'
import { dayList, mskIso, mskMoment, mskToday, shiftDay } from './dates'
import * as store from './db'
import { ParseError, buyerCurrencyOf, fbsNumbersNeedingCurrency, pagePostingNumbers, parseAdStats, parsePostings, type Scheme } from './parse'
import type { Settings } from './settings'
import type { ShopRecord } from './views'

export const ADS_MAX_DAYS = 90 // предел периода запроса «Продвижения» в кабинете
export const DAILY_DAYS = 7 // первое обновление нового дня перечитывает неделю: отмены задним числом за 7 дней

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

  /** Валюта покупателя отправлений FBS страницы, ушедших в обработку после 16.11: в ленте FBS страны нет, она есть
   * только в подробностях отправления. Известные берутся из базы, остальные — по одному запросу на отправление. */
  private async fbsCurrencies(shop: ShopRecord, result: unknown): Promise<Record<string, string>> {
    const numbers = fbsNumbersNeedingCurrency(result)
    if (!numbers.length) return {}
    const known = await store.knownCurrencies(shop.company_id, numbers)
    for (const number of numbers) {
      if (number in known) continue
      this.check()
      known[number] = buyerCurrencyOf(await this.client.fbsDetail(shop.company_id, number))
    }
    return known
  }

  async refreshShop(shop: ShopRecord, share: [number, number]): Promise<RefreshResult['shops'][number]> {
    const name = shop.name
    const last = mskToday(this.now())
    let first = shiftDay(last, -(this.deps.settings.windowDays - 1))
    const lastOk = (await store.lastRuns([shop.company_id]))[shop.company_id]?.ok ?? null
    first = dailyFirst(first, last, lastOk?.period_to ?? null)
    const start = mskMoment(first)
    const end = mskMoment(last, 23, 59, 59, 999)
    const stamp = () => new Date(this.now()).toISOString()
    const runId = await store.startRun(shop.company_id, first, last, stamp())
    let rowsTotal = 0
    let pages = 0
    const schemes: string[] = []
    const notes: string[] = []
    let adsDenied = false
    const [low, high] = share
    const step = (fraction: number, text: string) => this.deps.progress({ fraction: low + (high - low) * fraction, text: `${name}: ${text}` })
    try {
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
            const currencies = scheme === 'fbs' ? await this.fbsCurrencies(shop, result) : undefined
            const [rows] = parsePostings(result, { scheme, lookup, currencies })
            this.check()
            await store.replacePostings(shop.company_id, rows, pagePostingNumbers(result)) // одна транзакция на страницу
            schemeRows += rows.length
            pages += 1
            step(lo + (hi - lo) * Math.min(0.9, number / (number + 1)), `${scheme.toUpperCase()}, страница ${number}`)
          }
        } catch (exc) {
          if (scheme === 'fbs' && exc instanceof CabinetError && exc.status === 403 && !(exc instanceof LoginRequired)) {
            const note = 'FBS: у магазина нет доступа к заказам FBS (HTTP 403), схема пропущена.'
            notes.push(note)
            this.warnings.push(`${name}: ${note}`)
            continue
          }
          throw exc
        }
        rowsTotal += schemeRows
        if (scheme === 'fbo' || schemeRows) schemes.push(scheme)
      }
      step(0.85, 'расход на рекламу')
      const week = shiftDay(last, -(ADS_MAX_DAYS - 1))
      const adFirst = first > week ? first : week
      let data: unknown = null
      try {
        data = await this.client.adStats(shop.company_id, mskIso(adFirst, false), mskIso(last, true))
      } catch (exc) {
        if (!(exc instanceof CabinetError) || exc.status !== 403 || exc instanceof LoginRequired) throw exc
        adsDenied = true // мягкий пропуск: расход за этот запуск не пишется, ДРР магазина — «—»
        const note = 'Продвижение: нет доступа к рекламе (HTTP 403), расход не записан.'
        notes.push(note)
        this.warnings.push(`${name}: ${note}`)
      }
      if (!adsDenied) {
        const days = parseAdStats(data)
        // дней без расхода Ozon не перечисляет: нулевой расход
        const filled = Object.fromEntries(dayList(adFirst, last).map((d) => [d, days[d] ?? 0]))
        this.check()
        await store.putSpend(shop.company_id, filled)
      }
    } catch (exc) {
      const error = exc instanceof Cancelled ? 'Отменено пользователем' : errorText(exc)
      await store.finishRun(runId, { ok: false, rows: rowsTotal, pages, error, schemes }, stamp())
      throw exc
    }
    await store.finishRun(runId, { ok: true, rows: rowsTotal, pages, error: notes.join(' '), schemes, ads_denied: adsDenied }, stamp())
    return { id: shop.company_id, name, rows: rowsTotal, pages, schemes }
  }

  /** Обновление магазина, открытого сейчас во вкладке кабинета. LoginRequired и Cancelled уходят наверх. */
  async run(): Promise<RefreshResult> {
    this.deps.progress({ fraction: 0, text: 'Проверяю кабинет Ozon…' })
    await this.client.checkPage()
    const company = await this.client.currentCompany()
    this.deps.onCompany?.(company)
    const shop = await store.ensureShop(company)
    const done = await this.refreshShop(shop, [0, 1])
    this.deps.progress({ fraction: 1, text: `${shop.name}: обновлено` })
    return { shops: [done], failed: [], warnings: this.warnings, updated: 1, total: 1 }
  }
}
