import { formatBytes, formatDateTime, formatDateTimeFull, formatDuration, formatMoney, formatNumber, formatPercent, formatRelative, getTimeZone } from '../format'
import { usePresentation } from '../presentation'

// Значения с единым видом по всему приложению. Числа и даты форматирует src/format.ts.
// `sensitive` у денег, чисел и процентов: в режиме презентации значение размывается (суммы, маржа, выручка, себестоимость).

/** true, если значение помечено чувствительным и включён режим презентации. */
function useMasked(sensitive: boolean | undefined): true | undefined {
  const [presenting] = usePresentation()
  return sensitive && presenting ? true : undefined
}

export function FileSize({ bytes }: { bytes: number | null | undefined }) {
  return <span className="ui-value" data-numeric>{formatBytes(bytes)}</span>
}

export function Money({ value, digits = 0, sensitive }: { value: number | null | undefined; digits?: number; sensitive?: boolean }) {
  const masked = useMasked(sensitive)
  return <span className="ui-value" data-numeric data-masked={masked}>{formatMoney(value, digits)}</span>
}

export function NumberValue({ value, digits = 0, sensitive }: { value: number | null | undefined; digits?: number; sensitive?: boolean }) {
  const masked = useMasked(sensitive)
  return <span className="ui-value" data-numeric data-masked={masked}>{formatNumber(value, digits)}</span>
}

export function Percent({ fraction, digits = 0, sensitive }: { fraction: number | null | undefined; digits?: number; sensitive?: boolean }) {
  const masked = useMasked(sensitive)
  return <span className="ui-value" data-numeric data-masked={masked}>{formatPercent(fraction, digits)}</span>
}

export function Duration({ ms }: { ms: number | null | undefined }) {
  return <span className="ui-value" data-numeric>{formatDuration(ms)}</span>
}

export interface DateTimeProps {
  value: string | null | undefined
  /** «5 минут назад» вместо даты; полная дата остаётся в подсказке. */
  relative?: boolean
}

/** Дата и время в часовом поясе приложения: «22 окт, 14:05». */
export function DateTime({ value, relative }: DateTimeProps) {
  if (!value) return <span className="ui-value" data-muted>—</span>
  const full = `${formatDateTimeFull(value)} (${getTimeZone()})`
  return (
    <time className="ui-value" data-numeric dateTime={value} title={full}>
      {relative ? formatRelative(value) : formatDateTime(value)}
    </time>
  )
}
