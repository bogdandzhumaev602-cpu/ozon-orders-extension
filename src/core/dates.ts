// Даты и время. День заказа и даты расхода — всегда по Москве (так считает Ozon), а не по поясу компьютера.
// Дни хранятся строкой «ГГГГ-ММ-ДД» (сравниваются как строки), моменты — миллисекундами UTC или ISO-строкой UTC.

export const MSK = 'Europe/Moscow'
/** Москва без перехода на летнее время с 2014 года: UTC+3. Нужна для границ суток в запросах к кабинету. */
const MSK_OFFSET_MS = 3 * 60 * 60 * 1000

const dayFormats = new Map<string, Intl.DateTimeFormat>()

/** День момента в часовом поясе tz, «ГГГГ-ММ-ДД». */
export function dayIn(moment: number, tz: string = MSK): string {
  let format = dayFormats.get(tz)
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    dayFormats.set(tz, format)
  }
  return format.format(new Date(moment))
}

/** Сегодня по Москве. */
export const mskToday = (now: number = Date.now()): string => dayIn(now, MSK)

/** Часы и минуты момента по Москве. */
export function mskHourMinute(moment: number): { hour: number; minute: number } {
  const local = new Date(moment + MSK_OFFSET_MS)
  return { hour: local.getUTCHours(), minute: local.getUTCMinutes() }
}

/** Момент (мс UTC) для дня по Москве и времени суток по Москве. */
export function mskMoment(day: string, hour = 0, minute = 0, second = 0, ms = 0): number {
  const [y, m, d] = day.split('-').map(Number)
  return Date.UTC(y, m - 1, d, hour, minute, second, ms) - MSK_OFFSET_MS
}

/** Сдвиг дня «ГГГГ-ММ-ДД» на n дней. */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Сколько дней в отрезке [first, last] включительно. */
export function daysBetween(first: string, last: string): number {
  const a = Date.parse(`${first}T00:00:00Z`)
  const b = Date.parse(`${last}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000) + 1
}

/** Все дни отрезка по порядку. */
export function dayList(first: string, last: string): string[] {
  const out: string[] = []
  for (let day = first; day <= last; day = shiftDay(day, 1)) out.push(day)
  return out
}

/** Дни из [first, last], не прочитанные до конца: день прочитан, если его читали уже после его окончания (по Москве). */
export function unreadDays(loaded: Record<string, string>, first: string, last: string): string[] {
  return dayList(first, last).filter((day) => !loaded[day] || Date.parse(loaded[day]) < mskMoment(shiftDay(day, 1)))
}

/** Дни -> сплошные отрезки не длиннее size дней, от поздних к ранним. */
export function daySpans(days: string[], size: number): [string, string][] {
  const out: [string, string][] = []
  for (const day of [...days].sort().reverse()) {
    const span = out[out.length - 1]
    if (span && shiftDay(span[0], -1) === day && daysBetween(day, span[1]) <= size) span[0] = day
    else out.push([day, day])
  }
  return out
}

/** ISO-время с поясом Москвы без долей секунды: «2026-12-08T00:00:00+03:00» (так его ждёт «Продвижение»). */
export function mskIso(day: string, end: boolean): string {
  return `${day}T${end ? '23:59:59' : '00:00:00'}+03:00`
}

/** UTC-время для тела запроса: «2026-11-19T21:00:00.000Z» (FBO) или «2026-11-03T21:00:00Z» (FBS). */
export function isoUtc(moment: number, millis: boolean): string {
  const iso = new Date(moment).toISOString()
  return millis ? iso : `${iso.slice(0, 19)}Z`
}
