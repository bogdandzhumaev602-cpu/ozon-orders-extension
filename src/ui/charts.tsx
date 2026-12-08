import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { CategoryIcon, type CategoryTone } from './status'
import type { IconName } from './Icon'

// Графики нарисованы вручную на SVG: без библиотек, цвета берутся из токенов через CSS.

export type ChartTone = 'accent' | 'ink' | 'positive' | 'negative' | 'warning' | 'info'

/** Ширина элемента в пикселях (следит за изменением размера окна). */
export function useElementWidth<T extends HTMLElement>(fallback = 320): [RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setWidth(Math.max(120, Math.round(el.getBoundingClientRect().width)))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

export interface ProgressBarProps {
  /** От 0 до 1. */
  value: number
  tone?: ChartTone
  size?: 'sm' | 'md'
  /** Подпись для читалок экрана. */
  label?: string
  /** Неизвестная длительность: бегущая полоска. */
  indeterminate?: boolean
}

export function ProgressBar({ value, tone = 'ink', size = 'md', label, indeterminate }: ProgressBarProps) {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
  return (
    <div
      className="ui-progress"
      data-tone={tone}
      data-size={size}
      data-indeterminate={indeterminate || undefined}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(clamped * 100)}
    >
      <div className="ui-progress__fill" style={indeterminate ? undefined : { width: `${clamped * 100}%` }} />
    </div>
  )
}

export interface RingProps {
  /** От 0 до 1. */
  value: number
  tone?: ChartTone
  size?: 'sm' | 'md' | 'lg'
  /** Текст в центре; по умолчанию процент. */
  children?: ReactNode
  label?: string
}

const RING_SIZE = { sm: 56, md: 96, lg: 132 }

/** Кольцо прогресса с процентом в центре. */
export function Ring({ value, tone = 'accent', size = 'md', children, label }: RingProps) {
  const px = RING_SIZE[size]
  const stroke = size === 'sm' ? 6 : 10
  const radius = (px - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))
  return (
    <div className="ui-ring" data-size={size} data-tone={tone} role="img" aria-label={label ?? `${Math.round(clamped * 100)}%`}>
      <svg width={px} height={px} viewBox={`0 0 ${px} ${px}`}>
        <circle className="ui-ring__track" cx={px / 2} cy={px / 2} r={radius} strokeWidth={stroke} fill="none" />
        <circle
          className="ui-ring__arc"
          cx={px / 2}
          cy={px / 2}
          r={radius}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference * clamped} ${circumference}`}
          transform={`rotate(-90 ${px / 2} ${px / 2})`}
        />
      </svg>
      <span className="ui-ring__center">{children ?? `${Math.round(clamped * 100)}%`}</span>
    </div>
  )
}

export interface SparklineProps {
  values: number[]
  tone?: ChartTone
  width?: number
  height?: number
  label?: string
}

/** Маленький график-линия без осей: тенденция рядом с числом. */
export function Sparkline({ values, tone = 'ink', width = 96, height = 32, label }: SparklineProps) {
  if (values.length < 2) return <svg className="ui-sparkline" width={width} height={height} aria-hidden />
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pad = 3
  const step = (width - pad * 2) / (values.length - 1)
  const points = values.map((v, i) => [pad + i * step, pad + (1 - (v - min) / span) * (height - pad * 2)] as const)
  const line = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  const area = `${line} L${points[points.length - 1][0].toFixed(1)} ${height} L${points[0][0].toFixed(1)} ${height} Z`
  const last = points[points.length - 1]
  return (
    <svg className="ui-sparkline" data-tone={tone} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path className="ui-sparkline__area" d={area} />
      <path className="ui-sparkline__line" d={line} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle className="ui-sparkline__dot" cx={last[0]} cy={last[1]} r={2.5} />
    </svg>
  )
}

export interface BarDatum {
  label: string
  /** Верх столбика. Для «водопада»: значение на конец периода. */
  value: number
  /** Низ столбика (по умолчанию 0). Для «водопада»: значение на начало периода. */
  from?: number
  /** Подпись над столбиком (по умолчанию изменение value - from). */
  note?: string
  /** Цвет подписи над столбиком. */
  noteTone?: 'positive' | 'negative'
  /** Выделить столбец (текущий месяц). */
  highlight?: boolean
  /** Строки подсказки при наведении. */
  tooltip?: { title?: string; rows: { label: string; value: string }[] }
}

export interface BarChartProps {
  data: BarDatum[]
  height?: number
  /** Как писать числа в подсказках по умолчанию. */
  formatValue?: (value: number) => string
  /** Показывать подписи над столбиками. */
  showNotes?: boolean
}

/** Столбики с подписями над ними и подсказкой при наведении; при заданных from выглядят как «водопад». */
export function BarChart({ data, height = 220, formatValue = String, showNotes = true }: BarChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>(480)
  const [hover, setHover] = useState<number | null>(null)
  const top = showNotes ? 26 : 8
  const bottom = 30
  const plotHeight = height - top - bottom
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.from ?? 0)))
  // «Водопад» (столбики плавают между началом и концом периода): шкала начинается не с нуля, иначе столбики станут тонкими.
  const floating = data.some((d) => d.from !== undefined)
  const lowest = Math.min(...data.map((d) => Math.min(d.value, d.from ?? d.value)))
  const base = floating ? Math.max(0, lowest - (max - lowest) * 0.3) : 0
  const step = width / Math.max(1, data.length)
  const barWidth = Math.min(44, step * 0.62)
  const y = (v: number) => top + plotHeight * (1 - (v - base) / (max - base || 1))

  const active = hover !== null ? data[hover] : null
  // подсказка встаёт рядом со столбиком внутри графика (справа, у правого края — слева): не закрывает соседние блоки
  const center = hover !== null ? hover * step + step / 2 : 0
  const side = center > width / 2 ? 'left' : 'right'
  const tooltipLeft = side === 'right' ? center + barWidth / 2 + 8 : center - barWidth / 2 - 8

  return (
    <div className="ui-barchart" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Столбчатая диаграмма">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line className="ui-barchart__grid" key={f} x1={0} x2={width} y1={y(base + (max - base) * f)} y2={y(base + (max - base) * f)} />
        ))}
        <line className="ui-barchart__axis" x1={0} x2={width} y1={y(base)} y2={y(base)} />
        {data.map((d, i) => {
          const x = i * step + (step - barWidth) / 2
          const lo = d.from ?? 0
          const yTop = y(Math.max(d.value, lo))
          const yBottom = y(Math.min(d.value, lo))
          const note = d.note ?? (d.from !== undefined ? signed(d.value - d.from, formatValue) : '')
          const noteTone = d.noteTone ?? (d.from !== undefined ? (d.value - d.from >= 0 ? 'positive' : 'negative') : undefined)
          return (
            <g key={`${d.label}-${i}`} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${d.label}: ${formatValue(d.value)}`}>
              <rect className="ui-barchart__hit" x={i * step} y={0} width={step} height={height} />
              <rect className="ui-barchart__bar" data-highlight={d.highlight || undefined} data-hover={hover === i || undefined} x={x} y={yTop} width={barWidth} height={Math.max(2, yBottom - yTop)} rx={8} />
              {showNotes && note ? (
                <text className="ui-barchart__note" data-tone={noteTone} x={i * step + step / 2} y={yTop - 8} textAnchor="middle">
                  {note}
                </text>
              ) : null}
              <text className="ui-barchart__label" data-highlight={d.highlight || undefined} x={i * step + step / 2} y={height - 9} textAnchor="middle">
                {d.label}
              </text>
            </g>
          )
        })}
      </svg>
      {active && active.tooltip ? (
        <div className="ui-barchart__tooltip" data-side={side} style={{ left: tooltipLeft }}>
          {active.tooltip.title ? <strong>{active.tooltip.title}</strong> : null}
          {active.tooltip.rows.map((r) => (
            <div className="ui-barchart__tooltip-row" key={r.label}>
              <span>{r.label}</span>
              <span>{r.value}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function signed(value: number, format: (v: number) => string): string {
  if (value === 0) return format(0)
  return `${value > 0 ? '+' : '−'}${format(Math.abs(value))}`
}

export interface BarListItem {
  key: string
  title: string
  subtitle?: string
  icon?: IconName | (string & {})
  tone?: CategoryTone
  /** Доля от 0 до 1 для полоски. */
  ratio: number
  barTone?: ChartTone
  /** Значение справа: сумма, размер. */
  value: ReactNode
}

/** Список с полосками: значок в цветном кружке, название, тонкая полоска, значение справа. */
export function BarList({ items }: { items: BarListItem[] }) {
  return (
    <ul className="ui-barlist">
      {items.map((item) => (
        <li className="ui-barlist__item" key={item.key}>
          {item.icon ? <CategoryIcon icon={item.icon} tone={item.tone} /> : null}
          <div className="ui-barlist__main">
            <div className="ui-barlist__head">
              <span className="ui-barlist__title">{item.title}</span>
              <span className="ui-barlist__value">{item.value}</span>
            </div>
            <ProgressBar value={item.ratio} tone={item.barTone ?? 'ink'} size="sm" label={item.title} />
            {item.subtitle ? <span className="ui-barlist__subtitle">{item.subtitle}</span> : null}
          </div>
        </li>
      ))}
    </ul>
  )
}

export interface LineSeries {
  key: string
  label: string
  /** Значения по подписям оси X; null — замера нет, линия в этом месте обрывается. */
  values: (number | null)[]
  /** Пунктир (например, цена по карте, когда основная линия — обычная цена). */
  dashed?: boolean
  /** Полное название ряда: показывается во всплывающей подсказке пункта легенды (label может быть коротким артикулом). */
  hint?: string
}


export interface LineChartProps {
  /** Подписи оси X (даты сборов), по одной на каждое значение. */
  labels: string[]
  /**
   * Моменты замеров в миллисекундах, по одному на подпись, от старых к новым. С ними ось идёт по реальному времени: точки
   * стоят там, где случились, а долгий перерыв в сборе (намного длиннее обычного шага) схлопывается в узкую штрихованную
   * полосу, и линия в этом месте рвётся. Длительность перерыва видна в подсказке при наведении на полосу; подпись на самой
   * полосе — только когда полос одна-две. Короткие перерывы на часы полос не создают: если перерывов много, полосами остаются
   * только самые длинные (не больше MAX_GAPS). Без них точки стоят через равные промежутки.
   */
  times?: number[]
  series: LineSeries[]
  height?: number
  /** Как писать числа на оси и в подсказке. */
  formatValue?: (value: number) => string
  /**
   * Легенда управляет линиями: щелчок по пункту прячет или показывает линию, а при многих рядах появляются
   * кнопки «Показать все» и «Скрыть все». Скрытые линии не влияют на шкалу. Состояние хранит сам график.
   */
  toggleable?: boolean
  /**
   * Сколько рядов показано сразу (первые по порядку series); остальные включаются в легенде. Нужно, когда рядов десятки и
   * линии слипаются: порядок рядов задаёт страница (например, сначала те, что изменились сильнее всего).
   */
  initialVisible?: number
}

/** Цветов в палитре; ряды дальше по номеру повторяют цвета, но меняют начертание линии (сплошная, пунктир, точки). */
const SERIES_COUNT = 12
/** Сколько рядов считается «многими»: у них тоньше линии, нет точек на каждом замере, а подсказка короче. */
const MANY_SERIES = 8
const TOOLTIP_ROWS = 10
/** Ширина полосы-разрыва на оси времени, пикселей. */
const GAP_WIDTH = 28
/** Сколько полос-разрывов рисуется самое большее: если перерывов больше, остаются самые длинные. */
export const MAX_GAPS = 6
/** Подпись «перерыв N дн.» на самой полосе — только когда полос не больше этого числа (иначе подписи слипаются). */
const GAP_LABELS_MAX = 2
/** Точки на каждом замере — только у ряда короче этого числа замеров: на длинном ряду они превращают линию в «бусы». */
const DOTS_MAX_POINTS = 60
/** Заливка под линией первого ряда рисуется, пока показано не больше стольких рядов. */
const AREA_MAX_SERIES = 4
const HOUR = 3_600_000
const DAY = 24 * HOUR

const seriesAttr = (index: number) => (index % SERIES_COUNT) + 1
const variantAttr = (index: number) => Math.floor(index / SERIES_COUNT) % 3

/**
 * Круглая шкала: шаг 1, 2, 5 или 10 × степень десяти, границы кратны шагу. Для неотрицательных данных шкала не уходит ниже
 * нуля (цена не бывает −182 ₽). Одинаковые значения получают небольшой запас с обеих сторон.
 */
export function niceScale(rawMin: number, rawMax: number): { min: number; max: number; ticks: number[] } {
  let lo = rawMin
  let hi = rawMax
  if (hi === lo) {
    const d = Math.abs(hi) * 0.05 || 1
    lo -= d
    hi += d
  }
  const pad = (hi - lo) * 0.05
  lo -= pad
  hi += pad
  if (rawMin >= 0 && lo < 0) lo = 0
  const rough = (hi - lo) / 4
  const pow = 10 ** Math.floor(Math.log10(rough))
  const frac = rough / pow
  const step = (frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10) * pow
  let min = Math.floor(lo / step) * step
  if (rawMin >= 0 && min < 0) min = 0
  const max = Math.ceil(hi / step) * step
  const ticks: number[] = []
  const decimals = Math.max(0, -Math.floor(Math.log10(step)))
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Number(v.toFixed(decimals)))
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks }
}

interface AxisGap {
  /** Индекс первой точки после разрыва. */
  index: number
  /** Сколько времени прошло между замерами, миллисекунд. */
  ms: number
}

/** Положение точек по горизонтали: по реальному времени, а долгие перерывы стянуты в полосы фиксированной ширины. */
export function buildTimeAxis(count: number, times: number[] | undefined, left: number, width: number): { xs: number[]; gaps: AxisGap[] } {
  const evenly = () => Array.from({ length: count }, (_, i) => left + (count === 1 ? width / 2 : (width * i) / (count - 1)))
  if (!times || times.length !== count || count < 2) return { xs: evenly(), gaps: [] }
  const deltas: number[] = []
  for (let i = 1; i < count; i += 1) if (times[i] - times[i - 1] > 0) deltas.push(times[i] - times[i - 1])
  if (deltas.length === 0) return { xs: evenly(), gaps: [] }
  const sorted = [...deltas].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  // Перерыв — шаг, намного длиннее обычного (не меньше 6 часов). Когда таких много (замеры идут пачками с перерывами на ночь),
  // полосы слипаются в сплошную штриховку: остаются только MAX_GAPS самых длинных, остальные стоят по реальному времени.
  let threshold = Math.max(median * 6, 6 * HOUR)
  const longest = deltas.filter((d) => d > threshold).sort((a, b) => b - a)
  if (longest.length > MAX_GAPS) threshold = longest[MAX_GAPS]
  const gaps: AxisGap[] = []
  let total = 0
  for (let i = 1; i < count; i += 1) {
    const d = times[i] - times[i - 1]
    if (d > threshold) gaps.push({ index: i, ms: d })
    else total += d
  }
  if (total <= 0) return { xs: evenly(), gaps: [] }
  const gapWidth = gaps.length > 0 ? Math.min(GAP_WIDTH, (width * 0.6) / gaps.length) : 0
  const unit = (width - gaps.length * gapWidth) / total
  const xs = [left]
  for (let i = 1; i < count; i += 1) {
    const d = times[i] - times[i - 1]
    xs.push(xs[i - 1] + (d > threshold ? gapWidth : d * unit))
  }
  return { xs, gaps }
}

const gapText = (ms: number) => (ms >= 2 * DAY ? `перерыв ${Math.round(ms / DAY)} дн.` : `перерыв ${Math.max(1, Math.round(ms / HOUR))} ч`)

/** Сколько замеров у ряда (пустые места не считаются). */
const measured = (values: (number | null)[]) => values.reduce<number>((n, v) => (v === null ? n : n + 1), 0)

/**
 * Линии нескольких рядов по общим подписям: цена товара и цены конкурентов во времени, а при многих рядах — общий график
 * по всем товарам. Цвет ряда зависит от его номера. Наведение на линию или пункт легенды выделяет ряд.
 */
export function LineChart({ labels, times, series, height = 300, formatValue = String, toggleable, initialVisible }: LineChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>(640)
  const hatchId = useId()
  const [hover, setHover] = useState<number | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  // Скрытые ряды. При смене набора рядов (другой магазин, другой период) выбор начинается заново: первые initialVisible рядов.
  const signature = series.map((s) => s.key).join('\u0001')
  const initialHidden = () => new Set(initialVisible === undefined ? [] : series.slice(initialVisible).map((s) => s.key))
  const [hiddenState, setHiddenState] = useState<{ signature: string; hidden: ReadonlySet<string> }>(() => ({ signature, hidden: initialHidden() }))
  let hidden = hiddenState.hidden
  if (hiddenState.signature !== signature) {
    hidden = initialHidden()
    setHiddenState({ signature, hidden })
  }
  const margin = { top: 14, right: 16, bottom: 34, left: 58 }
  const plotWidth = Math.max(40, width - margin.left - margin.right)
  const plotHeight = height - margin.top - margin.bottom

  // Номер ряда (цвет) берётся по общему списку, а не по видимым: скрытие линии не перекрашивает остальные.
  const shown = series.map((s, index) => ({ s, index })).filter(({ s }) => !hidden.has(s.key))
  const many = shown.length > MANY_SERIES
  const numbers = shown.flatMap(({ s }) => s.values.filter((v): v is number => v !== null))
  const toggle = (key: string) => {
    const next = new Set(hidden)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setHiddenState({ signature, hidden: next })
  }

  const legend = (
    <>
      {toggleable && series.length > MANY_SERIES ? (
        <div className="ui-linechart__bulk">
          <button type="button" className="ui-linechart__bulk-button" onClick={() => setHiddenState({ signature, hidden: new Set() })} disabled={hidden.size === 0}>
            Показать все
          </button>
          <button type="button" className="ui-linechart__bulk-button" onClick={() => setHiddenState({ signature, hidden: new Set(series.map((s) => s.key)) })} disabled={hidden.size === series.length}>
            Скрыть все
          </button>
          <span className="ui-linechart__bulk-note">{`Показано ${series.length - hidden.size} из ${series.length}`}</span>
        </div>
      ) : null}
      <ul className="ui-linechart__legend" data-many={series.length > MANY_SERIES || undefined}>
        {series.map((s, index) => {
          const off = hidden.has(s.key)
          const inner = (
            <>
              <span className="ui-linechart__swatch" data-dashed={s.dashed || undefined} />
              {s.label}
            </>
          )
          return (
            <li className="ui-linechart__legend-item" key={s.key} data-series={seriesAttr(index)} data-variant={variantAttr(index)} data-off={off || undefined} data-focus={focus === s.key || undefined}>
              {toggleable ? (
                <button
                  type="button"
                  className="ui-linechart__legend-button"
                  aria-pressed={!off}
                  title={s.hint ?? s.label}
                  onClick={() => toggle(s.key)}
                  onMouseEnter={() => setFocus(s.key)}
                  onMouseLeave={() => setFocus(null)}
                  onFocus={() => setFocus(s.key)}
                  onBlur={() => setFocus(null)}
                >
                  {inner}
                </button>
              ) : (
                <span className="ui-linechart__legend-text" title={s.hint} onMouseEnter={() => setFocus(s.key)} onMouseLeave={() => setFocus(null)}>
                  {inner}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )

  if (labels.length === 0 || numbers.length === 0) {
    return (
      <div className="ui-linechart" ref={ref} style={{ '--series-color': 'var(--color-chart-2)' } as CSSProperties}>
        {numbers.length === 0 && series.length > 0 ? <div className="ui-linechart__empty">Все линии скрыты: включите нужные в легенде.</div> : null}
        {legend}
      </div>
    )
  }
  const scale = niceScale(Math.min(...numbers), Math.max(...numbers))
  const { min, max, ticks: yTicks } = scale
  const { xs, gaps } = buildTimeAxis(labels.length, times, margin.left, plotWidth)
  const x = (i: number) => xs[i]
  const y = (v: number) => margin.top + plotHeight * (1 - (v - min) / (max - min))
  const gapBefore = new Set(gaps.map((g) => g.index))

  // Подписи оси: подряд идущие замеры не ближе чем на 90 px друг от друга, подпись — настоящая дата замера.
  const tickIndexes: number[] = []
  let lastX = -Infinity
  xs.forEach((px, i) => {
    if (px - lastX >= 90) {
      tickIndexes.push(i)
      lastX = px
    }
  })

  const pathOf = (values: (number | null)[]) => {
    let d = ''
    let open = false
    values.forEach((v, i) => {
      if (v === null) {
        open = false
        return
      }
      if (gapBefore.has(i)) open = false
      d += `${open ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)} `
      open = true
    })
    return d.trim()
  }
  // Заливка под линией (~8 %) — только у первого ряда и только когда рядов мало: иначе заливки наслаиваются в кашу.
  const areaOf = (values: (number | null)[]) => {
    const base = y(min)
    let d = ''
    let start = -1
    let last = -1
    const close = () => {
      if (start >= 0 && last > start) d += `L${x(last).toFixed(1)} ${base.toFixed(1)} L${x(start).toFixed(1)} ${base.toFixed(1)} Z `
      start = -1
    }
    values.forEach((v, i) => {
      if (v === null || (gapBefore.has(i) && start >= 0)) close()
      if (v === null) return
      d += `${start < 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(v).toFixed(1)} `
      if (start < 0) start = i
      last = i
    })
    close()
    return d.trim()
  }
  // Одинокая точка (до и после неё нет замера или перерыв) линией не рисуется, поэтому ей нужен кружок всегда.
  const isolated = (values: (number | null)[], i: number) => {
    const prev = i > 0 && values[i - 1] !== null && !gapBefore.has(i)
    const next = i < values.length - 1 && values[i + 1] !== null && !gapBefore.has(i + 1)
    return !prev && !next
  }
  // подсказка рядом с точкой внутри графика: справа от неё, у правого края — слева
  const pointX = hover !== null ? x(hover) : 0
  const side = pointX > width / 2 ? 'left' : 'right'
  const tooltipLeft = side === 'right' ? pointX + 12 : pointX - 12

  // Ближайший замер к курсору: считаем по положению мыши, поэтому подсказка работает и над линиями.
  const moveTo = (clientX: number, element: SVGSVGElement) => {
    const box = element.getBoundingClientRect()
    const px = clientX - box.left
    let best = 0
    for (let i = 1; i < xs.length; i += 1) if (Math.abs(xs[i] - px) < Math.abs(xs[best] - px)) best = i
    setHover(best)
  }

  const rows =
    hover === null
      ? []
      : shown
          .map(({ s, index }) => ({ s, index, value: s.values[hover] }))
          .filter((r): r is { s: LineSeries; index: number; value: number } => r.value !== null && r.value !== undefined)
          .sort((a, b) => (a.s.key === focus ? -1 : b.s.key === focus ? 1 : many ? b.value - a.value : a.index - b.index))
  const rowsShown = rows.slice(0, TOOLTIP_ROWS)

  return (
    <div className="ui-linechart" ref={ref} onMouseLeave={() => setHover(null)} style={{ '--series-color': 'var(--color-chart-2)' } as CSSProperties}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="График цен"
        data-focus={focus !== null || undefined}
        onMouseMove={(e) => moveTo(e.clientX, e.currentTarget)}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line className="ui-linechart__grid" x1={margin.left} x2={width - margin.right} y1={y(v)} y2={y(v)} />
            <text className="ui-linechart__tick" x={margin.left - 8} y={y(v) + 4} textAnchor="end">
              {formatValue(v)}
            </text>
          </g>
        ))}
        <defs>
          <pattern id={hatchId} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect className="ui-linechart__gap-back" width={6} height={6} />
            <line className="ui-linechart__gap-hatch" x1={0} y1={0} x2={0} y2={6} />
          </pattern>
        </defs>
        {gaps.map((g) => {
          const from = x(g.index - 1) + 4
          const to = x(g.index) - 4
          const middle = (from + to) / 2
          // Подпись на полосе — только если полос одна-две: сотни вертикальных подписей слипаются в нечитаемую полосу.
          const labeled = gaps.length <= GAP_LABELS_MAX && plotHeight >= 90
          return (
            <g key={g.index}>
              <rect className="ui-linechart__gap" x={from} y={margin.top} width={Math.max(2, to - from)} height={plotHeight} fill={`url(#${hatchId})`}>
                <title>{gapText(g.ms)}</title>
              </rect>
              {labeled ? (
                <text className="ui-linechart__gap-label" x={middle} y={margin.top + plotHeight / 2} textAnchor="middle" transform={`rotate(-90 ${middle} ${margin.top + plotHeight / 2})`}>
                  {gapText(g.ms)}
                </text>
              ) : null}
            </g>
          )
        })}
        {tickIndexes.map((i) => (
          <text className="ui-linechart__tick" key={`${labels[i]}-${i}`} x={x(i)} y={height - 10} textAnchor="middle">
            {labels[i]}
          </text>
        ))}
        {hover !== null ? <line className="ui-linechart__cursor" x1={x(hover)} x2={x(hover)} y1={margin.top} y2={margin.top + plotHeight} /> : null}
        {shown.map(({ s, index }, order) => {
          const path = pathOf(s.values)
          // Длинный ряд: линия тоньше, а точки видны только у наведённого замера (и у одиноких, которых линия не рисует).
          const dense = many || measured(s.values) >= DOTS_MAX_POINTS
          return (
            <g key={s.key} data-series={seriesAttr(index)} data-variant={variantAttr(index)} data-many={many || undefined} data-dense={dense || undefined} data-focus={focus === s.key || undefined}>
              {order === 0 && shown.length <= AREA_MAX_SERIES ? <path className="ui-linechart__area" d={areaOf(s.values)} /> : null}
              <path className="ui-linechart__line" data-dashed={s.dashed || undefined} d={path} fill="none" strokeLinecap="round" strokeLinejoin="round" />
              <path className="ui-linechart__lane" d={path} fill="none" onMouseEnter={() => setFocus(s.key)} onMouseLeave={() => setFocus(null)} />
              {s.values.map((v, i) =>
                v === null || (dense && focus !== s.key && hover !== i && !isolated(s.values, i)) ? null : (
                  <circle className="ui-linechart__dot" key={i} cx={x(i)} cy={y(v)} r={hover === i ? 4.5 : 3} />
                ),
              )}
            </g>
          )
        })}
      </svg>
      {legend}
      {hover !== null && rowsShown.length > 0 ? (
        <div className="ui-barchart__tooltip" data-side={side} style={{ left: tooltipLeft }}>
          <strong>{labels[hover]}</strong>
          {rowsShown.map(({ s, index, value }) => (
            <div className="ui-barchart__tooltip-row" key={s.key} data-series={seriesAttr(index)}>
              <span className="ui-linechart__tooltip-name">
                <span className="ui-linechart__tooltip-dot" />
                {s.label}
              </span>
              <span>{formatValue(value)}</span>
            </div>
          ))}
          {rows.length > rowsShown.length ? <div className="ui-barchart__tooltip-row"><span>{`и ещё ${rows.length - rowsShown.length}`}</span><span /></div> : null}
        </div>
      ) : null}
    </div>
  )
}
