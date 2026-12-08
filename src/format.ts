// Форматирование для людей: числа, деньги, размеры, даты. Всё по-русски.
// Деньги везде — цена продавца (сумма на баланс кабинета); цену на витрине, если она нужна, пишут в скобках рядом.
//
// Быстродействие: конструкторы Intl.NumberFormat / Intl.DateTimeFormat / Intl.Collator дорогие, а форматировать приходится
// тысячи ячеек таблиц. Поэтому экземпляры создаются один раз на (язык, параметры, часовой пояс) и дальше переиспользуются.

const LOCALE = 'ru-RU'

/** Часовой пояс этого компьютера (так его знает браузер): в нём показываются даты, если в настройках выбрано «Как на компьютере». */
export function computerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

// Пока настройки не загрузились, показываем по умолчанию, то есть по Москве.
let timeZone = 'Europe/Moscow'

/**
 * Часовой пояс из настроек («Часовой пояс», GET /api/system -> timezone_configured): по умолчанию Москва. Пусто — пояс
 * компьютера (браузера). Все даты показываются в выбранном поясе.
 */
export function setTimeZone(configured: string | undefined | null): void {
  const wanted = configured?.trim() || computerTimeZone()
  if (wanted === timeZone) return
  try {
    new Intl.DateTimeFormat(LOCALE, { timeZone: wanted })
    timeZone = wanted
  } catch {
    // неизвестный пояс: остаёмся на прежнем
  }
}

export function getTimeZone(): string {
  return timeZone
}

const NBSP = ' '

// ---------- Кэш форматировщиков ----------

const numberFormats = new Map<string, Intl.NumberFormat>()

/** Кэшированный Intl.NumberFormat для параметров. Для горячих мест держите объект параметров константой. */
export function getNumberFormat(options: Intl.NumberFormatOptions = {}): Intl.NumberFormat {
  const key = JSON.stringify(options)
  let format = numberFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(LOCALE, options)
    numberFormats.set(key, format)
  }
  return format
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()

/** Кэшированный Intl.DateTimeFormat для (параметры, часовой пояс). Пояс по умолчанию — пояс приложения. */
export function getDateFormat(options: Intl.DateTimeFormatOptions, zone: string = timeZone): Intl.DateTimeFormat {
  const key = `${zone}|${JSON.stringify(options)}`
  let format = dateFormats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone: zone })
    dateFormats.set(key, format)
  }
  return format
}

/** Фабрика для горячих путей: параметры сериализуются один раз, дальше формат берётся по текущему поясу без JSON.stringify. */
function dateFormatter(options: Intl.DateTimeFormatOptions): () => Intl.DateTimeFormat {
  const byZone = new Map<string, Intl.DateTimeFormat>()
  return () => {
    let format = byZone.get(timeZone)
    if (!format) {
      format = getDateFormat(options, timeZone)
      byZone.set(timeZone, format)
    }
    return format
  }
}

const digitsFormats = new Map<number, Intl.NumberFormat>()
function digitsFormat(digits: number): Intl.NumberFormat {
  let format = digitsFormats.get(digits)
  if (!format) {
    format = getNumberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits })
    digitsFormats.set(digits, format)
  }
  return format
}

// ---------- Сравнение текста ----------

/** Один Collator на всё приложение: русский порядок букв, числа внутри строки сравниваются как числа («Товар 2» раньше «Товар 10»). */
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })

/** Сравнение двух строк по-русски (для сортировки). */
export function compareText(a: string, b: string): number {
  return collator.compare(a, b)
}

// ---------- Числа ----------

/** 1234567.8 -> «1 234 567,8» (разряды неразрывным пробелом). */
export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  // Настоящий минус «−» (U+2212), а не дефис: так отрицательное число читается как число, а не как тире. Только показ; в файлы и запросы это не попадает.
  return digitsFormat(digits).format(value).replace('-', '−')
}

/** 1234567 -> «1 234 567 ₽». */
export function formatMoney(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return `${formatNumber(value, digits)}${NBSP}₽`
}

/** 0.1234 -> «12,3 %». */
export function formatPercent(fraction: number | null | undefined, digits = 0): string {
  if (fraction === null || fraction === undefined || Number.isNaN(fraction)) return '—'
  return `${formatNumber(fraction * 100, digits)}${NBSP}%`
}

/** Изменение со знаком: +12,3 % / -4 %. */
export function formatDelta(fraction: number, digits = 1): string {
  const sign = fraction > 0 ? '+' : ''
  return `${sign}${formatPercent(fraction, digits)}`
}

const UNITS = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ', 'ПБ']

/** 1288490189 -> «1,2 ГБ». Приставки по 1024, как показывает проводник. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return '—'
  const negative = bytes < 0
  let value = Math.abs(bytes)
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit === 0 ? 0 : value >= 10 ? 0 : 1
  const text = digitsFormat(digits).format(unit === 0 ? Math.round(value) : value)
  return `${negative ? '−' : ''}${text}${NBSP}${UNITS[unit]}`
}

/** Слово в нужной форме: plural(2, 'задача', 'задачи', 'задач') -> «задачи». */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100
  const b = a % 10
  if (a > 10 && a < 20) return many
  if (b > 1 && b < 5) return few
  if (b === 1) return one
  return many
}

/** «3 задачи» */
export function countWord(n: number, one: string, few: string, many: string): string {
  return `${formatNumber(n)}${NBSP}${plural(n, one, few, many)}`
}

// ---------- Даты ----------

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

function partsOf(format: Intl.DateTimeFormat, d: Date): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of format.formatToParts(d)) out[p.type] = p.value
  return out
}

const dayMonthYear = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' })
const hourMinute = dateFormatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const weekdayShort = dateFormatter({ weekday: 'short' })
const hourOnly = dateFormatter({ hour: 'numeric', hourCycle: 'h23' })
const yearOnly = dateFormatter({ year: 'numeric' })
const fullStamp = dateFormatter({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })

// Текущий год в поясе приложения: пересчитываем раз в минуту, а не на каждую ячейку таблицы.
let yearMemo = { at: 0, zone: '', year: 0 }
function currentYear(): number {
  const now = Date.now()
  if (now - yearMemo.at > 60_000 || yearMemo.zone !== timeZone) {
    yearMemo = { at: now, zone: timeZone, year: Number(partsOf(yearOnly(), new Date(now)).year) }
  }
  return yearMemo.year
}

/** «22 окт» (с годом, если он не текущий: «22 окт 2025»). */
export function formatDate(value: string | number | Date | null | undefined): string {
  const d = toDate(value)
  if (!d) return '—'
  const p = partsOf(dayMonthYear(), d)
  const month = (p.month ?? '').replace('.', '')
  const year = Number(p.year) !== currentYear() ? `${NBSP}${p.year}` : ''
  return `${p.day}${NBSP}${month}${year}`
}

/** «14:05» */
export function formatTime(value: string | number | Date | null | undefined): string {
  const d = toDate(value)
  if (!d) return '—'
  const p = partsOf(hourMinute(), d)
  return `${p.hour}:${p.minute}`
}

/** «22 окт, 14:05» */
export function formatDateTime(value: string | number | Date | null | undefined): string {
  const d = toDate(value)
  if (!d) return '—'
  return `${formatDate(d)}, ${formatTime(d)}`
}

/** «22.10.2026, 14:05:09» — полная отметка времени в поясе приложения (для подсказок). */
export function formatDateTimeFull(value: string | number | Date | null | undefined): string {
  const d = toDate(value)
  if (!d) return '—'
  return fullStamp().format(d)
}

/** «Ср, 22 окт» — для чипа с датой в верхней строке. */
export function formatToday(now: Date = new Date()): string {
  const wd = partsOf(weekdayShort(), now).weekday ?? ''
  const label = `${wd.charAt(0).toUpperCase()}${wd.slice(1)}`
  return `${label}, ${formatDate(now)}`
}

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' })

/** «5 минут назад», «вчера»; старше недели — обычная дата. */
export function formatRelative(value: string | number | Date | null | undefined, now: number = Date.now()): string {
  const d = toDate(value)
  if (!d) return '—'
  const diff = (d.getTime() - now) / 1000
  const abs = Math.abs(diff)
  if (abs < 45) return 'только что'
  if (abs < 3600) return relative.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return relative.format(Math.round(diff / 3600), 'hour')
  if (abs < 7 * 86400) return relative.format(Math.round(diff / 86400), 'day')
  return formatDate(d)
}

/** 125000 мс -> «2 мин 5 с». */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms) || ms < 0) return '—'
  const total = Math.round(ms / 1000)
  if (total < 60) return `${total}${NBSP}с`
  const m = Math.floor(total / 60)
  const s = total % 60
  if (m < 60) return s ? `${m}${NBSP}мин ${s}${NBSP}с` : `${m}${NBSP}мин`
  const h = Math.floor(m / 60)
  return `${h}${NBSP}ч ${m % 60}${NBSP}мин`
}

/** Час суток (0–23) в часовом поясе приложения. */
export function hourNow(now: Date = new Date()): number {
  return Number(partsOf(hourOnly(), now).hour)
}

/** Приветствие по времени суток. */
export function greeting(now: Date = new Date()): string {
  const h = hourNow(now)
  if (h >= 5 && h < 12) return 'Доброе утро'
  if (h >= 12 && h < 18) return 'Добрый день'
  if (h >= 18 && h < 23) return 'Добрый вечер'
  return 'Доброй ночи'
}

/** Инициалы для аватара: «ivan» -> «I», «Иван Петров» -> «ИП». */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/[\s._-]+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase()
  return `${words[0].slice(0, 1)}${words[1].slice(0, 1)}`.toUpperCase()
}
