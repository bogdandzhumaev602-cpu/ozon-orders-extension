import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'

export interface PeriodPickerProps {
  /** Начало периода, ГГГГ-ММ-ДД. */
  from: string
  /** Конец периода, ГГГГ-ММ-ДД. */
  to: string
  onChange: (range: { from: string; to: string }) => void
  /** Крайние доступные дни (например, сегодня). */
  min?: string
  max?: string
  /** Подпись для читалок экрана. */
  label?: string
  disabled?: boolean
}

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь']
const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const DAY = /^\d{4}-\d{2}-\d{2}$/

const iso = (y: number, m: number, d: number): string => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
const ru = (day: string): string => (DAY.test(day) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : '…')
/** Месяц как число: год × 12 + номер месяца (с нуля). */
const monthOf = (day: string): number => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1

/** Дни месяца сеткой по неделям (с понедельника); пустые клетки — null. */
function monthGrid(month: number): (string | null)[] {
  const y = Math.floor(month / 12)
  const m = month % 12
  const first = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  const cells: (string | null)[] = Array(first).fill(null)
  for (let d = 1; d <= days; d++) cells.push(iso(y, m, d))
  while (cells.length % 7) cells.push(null)
  return cells
}

/**
 * Выбор периода в одном окне: кнопка с датами открывает календарь на два месяца. Первое нажатие — начало периода,
 * второе — конец (если раньше начала — даты меняются местами); промежуток подсвечивается под курсором.
 */
export function PeriodPicker({ from, to, onChange, min, max, label = 'Период', disabled }: PeriodPickerProps) {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  // правый из двух месяцев на экране
  const [right, setRight] = useState(() => monthOf(DAY.test(to) ? to : (max ?? new Date().toISOString().slice(0, 10))))
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left?: number }>({})
  const button = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)

  const close = useCallback(() => {
    setOpen(false)
    setStart(null)
    setHover(null)
  }, [])

  const toggle = () => {
    if (open) return close()
    if (button.current) {
      const r = button.current.getBoundingClientRect()
      setPos({ top: r.bottom + 6, left: r.left })
    }
    setRight(monthOf(DAY.test(to) ? to : (max ?? new Date().toISOString().slice(0, 10))))
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!popup.current?.contains(t) && !button.current?.contains(t)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        close()
        button.current?.focus()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
    }
  }, [open, close])

  // окно не помещается снизу — открывается над кнопкой; за правый край не выходит
  useLayoutEffect(() => {
    if (!open || !popup.current || !button.current) return
    const box = popup.current.getBoundingClientRect()
    const anchor = button.current.getBoundingClientRect()
    if (box.bottom > window.innerHeight - 8 && anchor.top > box.height + 14) setPos((p) => ({ ...p, top: undefined, bottom: window.innerHeight - anchor.top + 6 }))
    if (box.right > window.innerWidth - 8) setPos((p) => ({ ...p, left: Math.max(8, window.innerWidth - box.width - 8) }))
  }, [open])

  const allowed = (day: string): boolean => (!min || day >= min) && (!max || day <= max)
  const pickDay = (day: string) => {
    if (!start) {
      setStart(day)
      return
    }
    const [a, b] = day < start ? [day, start] : [start, day]
    onChange({ from: a, to: b })
    close()
  }

  // что подсвечивать: при выборе — от начала до дня под курсором, иначе — выбранный период
  const [lo, hi] = start ? [start, hover ?? start].sort() : [from, to]

  const month = (m: number) => (
    <div className="ui-period__month" key={m}>
      <div className="ui-period__title">{`${MONTHS[m % 12]} ${Math.floor(m / 12)}`}</div>
      <div className="ui-period__grid" role="grid">
        {WEEKDAYS.map((w) => (
          <span key={w} className="ui-period__weekday">
            {w}
          </span>
        ))}
        {monthGrid(m).map((day, i) =>
          day === null ? (
            <span key={`e${i}`} />
          ) : (
            <button
              key={day}
              type="button"
              className="ui-period__day"
              disabled={!allowed(day)}
              data-edge={day === lo || day === hi || undefined}
              data-inside={(day > lo && day < hi) || undefined}
              data-today={day === max || undefined}
              aria-label={ru(day)}
              aria-pressed={day === lo || day === hi}
              onClick={() => pickDay(day)}
              onMouseEnter={() => start && setHover(day)}
            >
              {Number(day.slice(8, 10))}
            </button>
          ),
        )}
      </div>
    </div>
  )

  const canNext = !max || right < monthOf(max)
  return (
    <>
      <button ref={button} type="button" className="ui-button ui-period" data-variant="default" data-size="md" aria-label={`${label}: ${ru(from)} – ${ru(to)}`} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} data-active={open || undefined} onClick={toggle}>
        <Icon name="calendar" size="sm" />
        <span className="ui-period__value">
          {ru(from)} – {ru(to)}
        </span>
        <Icon name="chevron-down" size="sm" />
      </button>
      {open
        ? createPortal(
            <div className="ui-period__popup" role="dialog" aria-label={label} ref={popup} style={pos} onMouseLeave={() => setHover(null)}>
              <div className="ui-period__nav">
                <button type="button" className="ui-icon-button" data-variant="ghost" data-size="sm" aria-label="Предыдущий месяц" onClick={() => setRight(right - 1)}>
                  <Icon name="chevron-left" size="sm" />
                </button>
                <button type="button" className="ui-icon-button" data-variant="ghost" data-size="sm" aria-label="Следующий месяц" disabled={!canNext} onClick={() => setRight(right + 1)}>
                  <Icon name="chevron-right" size="sm" />
                </button>
              </div>
              <div className="ui-period__months">{[right - 1, right].map(month)}</div>
              <div className="ui-period__hint">{start ? `С ${ru(start)} — выберите последний день` : 'Выберите первый и последний день периода'}</div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
