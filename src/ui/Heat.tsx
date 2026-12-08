import type { CSSProperties, ReactNode } from 'react'
import { formatNumber } from '../format'

export interface HeatCellProps {
  /** Значение, по которому выбирается цвет. */
  value: number
  /** Значение, с которого шкала начинается (самый «низкий» цвет). По умолчанию 0. */
  min?: number
  /** Значение, на котором шкала доходит до «высокого» цвета; всё выше окрашено так же. */
  max?: number
  /**
   * Опорные значения шкалы по возрастанию вместо min и max: между соседними опорами цвет меняется плавно, а на каждый
   * промежуток приходится одинаковый кусок шкалы. Так перекошенные данные (много малых значений, мало больших) не
   * сливаются в один цвет: например, [0, 40, 90, 160] — три равные ступени от красного к зелёному.
   */
  stops?: number[]
  /** Что написано в ячейке; по умолчанию само значение. Число в ячейке может быть другим, чем то, по которому красят. */
  children?: ReactNode
  /** Что означает цвет словами («на складе 12 шт»): читают экранные дикторы и видна подсказка при наведении. Цвет один смысла не несёт. */
  label?: string
  /** Шкала наоборот: чем больше, тем хуже (красный сверху). По умолчанию больше = лучше (зелёный сверху). */
  reverse?: boolean
}

/**
 * Доля шкалы от 0 до 1. Шкала задана опорами (по возрастанию); между опорами значение интерполируется линейно, каждый промежуток
 * занимает равную долю. Меньше первой опоры — 0, не меньше последней — 1. Вырожденная шкала (одна опора): либо ноль, либо вершина.
 */
export function heatFraction(value: number, stops: number[]): number {
  if (!Number.isFinite(value) || stops.length === 0) return 0
  if (stops.length === 1) return value > stops[0] ? 1 : 0
  if (value <= stops[0]) return 0
  const last = stops.length - 1
  if (value >= stops[last]) return 1
  for (let i = 0; i < last; i += 1) {
    const lo = stops[i]
    const hi = stops[i + 1]
    if (value >= lo && value < hi) return (i + (hi > lo ? (value - lo) / (hi - lo) : 0)) / last
  }
  return 1
}

/**
 * Ячейка тепловой карты: значение плавно окрашивается по шкале «мало → середина → много» из токенов темы
 * (`--color-heat-*`, у светлой и тёмной темы свои). Число всегда написано текстом, цвет только подсказывает.
 * Нужна для таблиц, где важно с одного взгляда увидеть провалы и избыток (обеспеченность склада, остатки).
 */
export function HeatCell({ value, min = 0, max, stops, children, label, reverse }: HeatCellProps) {
  const raw = heatFraction(value, stops ?? [min, max ?? min])
  const fraction = reverse ? 1 - raw : raw
  // Две половины шкалы: от «мало» к «середине» и от «середины» к «много»; внутри половины цвета смешиваются по проценту.
  const upper = fraction >= 0.5
  const share = (upper ? fraction - 0.5 : fraction) * 2
  const style = { '--heat-pct': `${Math.round(share * 100)}%` } as CSSProperties
  return (
    <span className="ui-heat" data-half={upper ? 'upper' : 'lower'} style={style} title={label}>
      {children ?? formatNumber(value)}
      {label ? <span className="ui-sr-only">{`, ${label}`}</span> : null}
    </span>
  )
}

export interface HeatLegendProps {
  /** Подпись нижнего края шкалы («0»). */
  from: string
  /** Подпись верхнего края шкалы («90 и больше»). */
  to: string
  /** Что измеряет цвет («Сколько уже лежит в кластере, шт»). */
  label: string
  reverse?: boolean
}

/** Легенда к тепловой карте: непрерывная полоска с подписями краёв. */
export function HeatLegend({ from, to, label, reverse }: HeatLegendProps) {
  return (
    <div className="ui-heat-legend" role="img" aria-label={`${label}: от ${from} до ${to}`} data-reverse={reverse || undefined}>
      <span className="ui-heat-legend__label">{label}</span>
      <span className="ui-heat-legend__end">{from}</span>
      <span className="ui-heat-legend__bar" aria-hidden />
      <span className="ui-heat-legend__end">{to}</span>
    </div>
  )
}
