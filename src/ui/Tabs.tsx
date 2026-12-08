import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { withViewTransition } from './transition'

export interface TabItem<V extends string = string> {
  value: V
  label: string
  icon?: IconName
  /** Число рядом с названием. */
  count?: number
}

export interface TabsProps<V extends string = string> {
  items: TabItem<V>[]
  value: V
  onChange: (value: V) => void
  /** Подпись ленты вкладок для читалок экрана. */
  label?: string
}

/** Вкладки: переключают содержимое на странице. Стрелки, Home и End переходят по вкладкам, Tab идёт дальше по странице. */
export function Tabs<V extends string = string>({ items, value, onChange, label }: TabsProps<V>) {
  const list = useRef<HTMLDivElement>(null)
  // Смена вкладки растворяется (если браузер умеет и движение не отключено); повторный выбор текущей — без перехода.
  const select = (next: V) => {
    if (next === value) onChange(next)
    else withViewTransition(() => onChange(next))
  }

  const onKey = (e: KeyboardEvent) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
    if (!keys.includes(e.key) || items.length === 0) return
    e.preventDefault()
    const current = Math.max(0, items.findIndex((item) => item.value === value))
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (current + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length
    select(items[next].value)
    // Фокус идёт за выбранной вкладкой: кнопки вкладок при переключении не пересоздаются, поэтому фокусируем сразу.
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <div className="ui-tabs" role="tablist" aria-label={label} ref={list} onKeyDown={onKey}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          className="ui-tabs__tab"
          aria-selected={item.value === value}
          tabIndex={item.value === value ? 0 : -1}
          data-active={item.value === value || undefined}
          onClick={() => select(item.value)}
        >
          {item.icon ? <Icon name={item.icon} size="sm" /> : null}
          {item.label}
          {item.count !== undefined ? <span className="ui-tabs__count">{item.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

export interface SegmentedProps<V extends string | number = string> {
  options: { value: V; label: ReactNode; title?: string }[]
  value: V
  onChange: (value: V) => void
  size?: 'sm' | 'md'
  /** Подпись группы для читалок экрана: что именно переключается. */
  label?: string
}

/** Переключатель из нескольких кнопок в одной плашке: «6M / 12M», «День / Неделя». */
export function SegmentedControl<V extends string | number = string>({ options, value, onChange, size = 'md', label }: SegmentedProps<V>) {
  return (
    <div className="ui-segmented" role="group" aria-label={label} data-size={size}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" className="ui-segmented__item" data-active={o.value === value || undefined} aria-pressed={o.value === value} title={o.title} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
