// Расход на рекламу (перенос backend/spend.py из MP Hub): ОДНА функция-источник spendFor.
// Источник — расход магазина по дням из «Продвижения» кабинета Ozon. Если данные есть на каждый день выбранного
// периода — расход точный (по нему считается ДРР); если на часть дней — сумма по имеющимся с подписью «N из M дн.».
// Загрузки файлов «Аналитика продвижения», как в MP Hub, в расширении нет: оно читает только кабинет.
import { daysBetween, shiftDay } from './dates'

export const SOURCE_CABINET = 'cabinet'
export const DENIED_NOTE = 'нет доступа к рекламе'

/** Расход за период. kop=null — показать «—»; exact — покрывает весь период (ДРР только тогда); byDay — по дням. */
export interface Spend {
  kop: number | null
  byDay: Record<string, number> | null
  exact: boolean
  source: string
  note: string
}

export const noSpend = (note = ''): Spend => ({ kop: null, byDay: null, exact: false, source: '', note })

/** Для экрана: без разбивки по дням. */
export const spendJson = (s: Spend) => ({ kop: s.kop, exact: s.exact, source: s.source, note: s.note })

/** Если у последнего обновления магазина не было доступа к «Продвижению» (HTTP 403), расход неизвестен: «—». */
export function applyDenied(spend: Spend, denied: boolean): Spend {
  return denied ? noSpend(DENIED_NOTE) : spend
}

/** Расход за [first, last] по дням магазина из базы (day -> копейки). */
export function spendFor(days: Record<string, number>, first: string, last: string): Spend {
  const need = daysBetween(first, last)
  const inside = Object.entries(days).filter(([day]) => day >= first && day <= last)
  if (inside.length === 0) return noSpend()
  const byDay = Object.fromEntries(inside)
  const total = inside.reduce((sum, [, kop]) => sum + kop, 0)
  if (inside.length >= need) return { kop: total, byDay, exact: true, source: SOURCE_CABINET, note: '' }
  return { kop: total, byDay, exact: false, source: SOURCE_CABINET, note: `расход из кабинета за ${inside.length} из ${need} дн.` }
}

/** Прошлый такой же период: той же длины, сразу перед выбранным. */
export function previousPeriod(first: string, last: string): [string, string] {
  const length = daysBetween(first, last)
  const prevLast = shiftDay(first, -1)
  return [shiftDay(prevLast, -(length - 1)), prevLast]
}
