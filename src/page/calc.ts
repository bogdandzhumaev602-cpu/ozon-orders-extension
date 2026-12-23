// Расчёты экрана (перенос ui/calc.ts из MP Hub): переключатель «С отменами / Без отмен» не обращается к серверу: сервер отдаёт «всего» и «из них
// отменённые», экран вычитает. Деньги приходят копейками, на экране — рубли.
import { formatDelta, formatMoney, formatNumber, formatPercent } from '@format'
import type { Compare, PreviousInfo, SpendInfo, Totals } from './types'

export type Cancels = 'with' | 'without'

export interface View {
  qty: number
  cancelledQty: number
  /** Предельная цена, ₽. */
  limit: number
  /** Цена реализации, ₽. */
  sold: number
}

export const rub = (kop: number): number => kop / 100

/** Показатели по переключателю: «с отменами» — всё как есть (так совпадает с главной Ozon), «без отмен» — минус отменённые. */
export function view(totals: Totals, cancels: Cancels): View {
  const net = cancels === 'without'
  return {
    qty: net ? totals.qty - totals.qty_c : totals.qty,
    cancelledQty: totals.qty_c,
    limit: rub(net ? totals.limit - totals.limit_c : totals.limit),
    sold: rub(net ? totals.sold - totals.sold_c : totals.sold),
  }
}

/** СПП — скидка Ozon покупателю: 1 − цена реализации / предельная цена. Нет выручки по предельной — null («—»). */
export function sppOf(limit: number, sold: number): number | null {
  return limit > 0 ? 1 - sold / limit : null
}

export function formatSpp(spp: number | null): string {
  return spp === null ? '—' : `${formatNumber(spp * 100, 1)} %`
}

export function dailyValues(daily: number[], dailyCancelled: number[], cancels: Cancels): number[] {
  return daily.map((value, i) => rub(cancels === 'without' ? value - dailyCancelled[i] : value))
}

/** ДРР, доля от выручки по предельной цене; нет расхода за весь период или нет выручки — null. */
export function drrFraction(spend: SpendInfo, limitRub: number): number | null {
  if (spend.kop === null || !spend.exact || limitRub <= 0) return null
  return rub(spend.kop) / limitRub
}

/**
 * ДРР блока (магазина или «Итого»). У «Итого» расход и выручка берутся только по магазинам с полным покрытием расходом
 * (так задаёт сервер: `spend.drr`), у остальных — расход и выручка самого блока.
 */
export function drrOf(spend: SpendInfo, totals: Totals, cancels: Cancels): number | null {
  if (spend.drr) {
    if (spend.drr.spend_kop === null) return null
    const base = view(spend.drr.totals, cancels).limit
    return base > 0 ? rub(spend.drr.spend_kop) / base : null
  }
  return drrFraction(spend, view(totals, cancels).limit)
}

/** Подпись под ДРР: у «Итого» — магазины, не вошедшие в расчёт («без: Восток»); у магазина — почему «—» или неполный расход. */
export function drrHint(spend: SpendInfo): string {
  if (spend.drr && spend.drr.excluded.length > 0) return `без: ${spend.drr.excluded.join(', ')}`
  if (spend.kop !== null && !spend.exact) return 'расход не за весь период'
  if (spend.kop === null && spend.note) return spend.note
  return 'расход / предельная'
}

export const formatDrr = (fraction: number | null): string => (fraction === null ? '—' : formatPercent(fraction, 1))

/** Изменение к прошлому такому же периоду: «+12,3 %»; в прошлом периоде было 0 — изменения нет. */
export function change(current: number, previous: number): { text: string; tone: 'positive' | 'negative' | 'neutral' } | null {
  if (previous <= 0) return null
  const fraction = current / previous - 1
  if (Math.abs(fraction) < 0.0005) return { text: formatDelta(0, 1), tone: 'neutral' }
  return { text: formatDelta(fraction, 1), tone: fraction > 0 ? 'positive' : 'negative' }
}

/** «20.11–26.11» или «20.11–26.11 до 14:30» (прошлый период до того же времени суток, что и сейчас). */
export function previousLabel(previous: PreviousInfo): string {
  const span = spanLabel(previous.from, previous.to)
  return previous.until ? `${span} до ${previous.until}` : span
}

/**
 * Изменение предельной выручки к прошлому периоду для карточки-показателя: либо изменение (delta + цвет), либо подпись, почему
 * его нет («нет данных за прошлый период», «данные с 20.11»): тогда сравнивать нечего, и число не показывается.
 */
export function limitComparison(
  nowLimit: number,
  prev: Totals,
  cancels: Cancels,
  compare: Compare,
  previous: PreviousInfo,
): { delta?: string; tone?: 'positive' | 'negative' | 'neutral'; hint?: string } {
  if (compare.state === 'since') return { hint: `данные с ${dayLabel(compare.since ?? '')}` }
  if (compare.state === 'partial') return { hint: 'загружены не все дни периода' }
  if (compare.state === 'no_prev') return { hint: 'нет данных за прошлый период' }
  const delta = change(nowLimit, view(prev, cancels).limit)
  return delta ? { delta: `${delta.text} к ${previousLabel(previous)}`, tone: delta.tone } : {}
}

export const money = (value: number): string => formatMoney(value)
/** Сумма, которая при округлении даёт ноль (в том числе −0 и −0,4 ₽), пишется «0 ₽», без минуса. */
const noMinusZero = (rubles: number, digits: number): number => (Math.abs(rubles) < 0.5 / 10 ** digits ? 0 : rubles)
export const moneyKop = (kop: number | null): string => (kop === null ? '—' : formatMoney(noMinusZero(rub(kop), 0), 0))
export const moneyKop2 = (kop: number | null): string => (kop === null ? '—' : formatMoney(noMinusZero(rub(kop), 2), 2))
export const pieces = (value: number): string => formatNumber(value)

export function sourceLabel(spend: SpendInfo): string {
  if (spend.source === 'cabinet') return spend.note || 'из кабинета'
  if (spend.source === 'file') return spend.note || 'из файла'
  return spend.note
}

/** «20.11» из «2026-11-20» без часовых поясов. */
export function dayLabel(iso: string): string {
  const [, month, day] = iso.split('-')
  return `${day}.${month}`
}

export function spanLabel(from: string, to: string): string {
  return from === to ? dayLabel(from) : `${dayLabel(from)}–${dayLabel(to)}`
}

export const SCHEME_NAMES: Record<string, string> = { fbo: 'FBO', fbs: 'FBS' }

export function schemesLabel(schemes: string[]): string {
  if (schemes.length === 0) return 'FBO'
  return schemes.map((s) => SCHEME_NAMES[s] ?? s.toUpperCase()).join(' + ')
}

/** Часовой пояс заказов: день заказа и даты расхода всегда по Москве (так считает Ozon), а не по поясу приложения. */
export const ORDERS_TIME_ZONE = 'Europe/Moscow'

/** Сегодняшняя дата по Москве (как день заказа на сервере), ГГГГ-ММ-ДД. */
const moscowTime = new Intl.DateTimeFormat('ru-RU', { timeZone: ORDERS_TIME_ZONE, hour: '2-digit', minute: '2-digit' })

/** «Данные на 03.12, 22:31 МСК»: день и время последнего сбора по Москве, как в кабинете Ozon. */
export function snapshotLabel(snapshot: { day: string; at: string }): string {
  return `Данные на ${dayLabel(snapshot.day)}, ${moscowTime.format(new Date(snapshot.at))} МСК`
}

export function todayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ORDERS_TIME_ZONE }).format(now)
}

export function shiftDay(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}
