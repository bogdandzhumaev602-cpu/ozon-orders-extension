import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { HelpTip } from './HelpTip'
import { Icon } from './Icon'
import { Text } from './Text'

export type Gap = 'none' | 'xs' | 'sm' | 'md' | 'lg' | 'xl'

export interface StackProps {
  gap?: Gap
  align?: 'start' | 'center' | 'end' | 'stretch'
  children?: ReactNode
}

/** Вертикальная стопка. */
export function Stack({ gap = 'md', align, children }: StackProps) {
  return (
    <div className="ui-stack" data-gap={gap} data-align={align}>
      {children}
    </div>
  )
}

export interface RowProps {
  gap?: Gap
  align?: 'start' | 'center' | 'end' | 'baseline' | 'stretch'
  justify?: 'start' | 'between' | 'end' | 'center'
  wrap?: boolean
  children?: ReactNode
}

/** Горизонтальный ряд. */
export function Row({ gap = 'sm', align = 'center', justify, wrap, children }: RowProps) {
  return (
    <div className="ui-row" data-gap={gap} data-align={align} data-justify={justify} data-wrap={wrap || undefined}>
      {children}
    </div>
  )
}

export interface GridProps {
  /** Число колонок или 'auto' (сколько поместится по минимальной ширине). */
  columns?: 'auto' | 1 | 2 | 3 | 4
  /** Минимальная ширина колонки при 'auto'. */
  min?: 'sm' | 'md' | 'lg'
  /** Готовая раскладка: основная колонка + боковая и т.п. Перекрывает columns. */
  template?: 'main-side' | 'side-main' | 'halves' | 'thirds'
  gap?: Gap
  align?: 'start' | 'stretch'
  children?: ReactNode
}

/** Сетка карточек. На узком экране колонки встают друг под друга. */
export function Grid({ columns = 'auto', min = 'md', template, gap = 'md', align = 'stretch', children }: GridProps) {
  return (
    <div className="ui-grid" data-columns={columns} data-min={min} data-template={template} data-gap={gap} data-align={align}>
      {children}
    </div>
  )
}

/** Раздвигает соседей в Row: всё после него уходит вправо. */
export function Spacer() {
  return <span className="ui-spacer" aria-hidden />
}

export function Divider() {
  return <hr className="ui-divider" />
}

/** Узкая колонка по центру (формы, одиночные карточки). */
export function Narrow({ children }: { children?: ReactNode }) {
  return <div className="ui-narrow">{children}</div>
}

export interface SectionProps {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}

/** Блок страницы с заголовком и кнопками справа. */
export function Section({ title, description, actions, children }: SectionProps) {
  return (
    <section className="ui-section">
      <header className="ui-section__head">
        <div className="ui-section__titles">
          <h2 className="ui-section__title">{title}</h2>
          {description ? <Text variant="small" tone="muted">{description}</Text> : null}
        </div>
        {actions ? <div className="ui-section__actions">{actions}</div> : null}
      </header>
      {children}
    </section>
  )
}

export interface Crumb {
  label: string
  to?: string
}

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav className="ui-breadcrumbs" aria-label="Путь по разделам">
      {items.map((item, index) => (
        <span className="ui-breadcrumbs__item" key={`${item.label}-${index}`}>
          {index > 0 ? <Icon name="chevron-right" size="sm" /> : null}
          {item.to ? <Link to={item.to}>{item.label}</Link> : <span aria-current="page">{item.label}</span>}
        </span>
      ))}
    </nav>
  )
}

export interface ScrollTargetProps {
  /** Метка результата. Появилась или сменилась непустая — страница прокручивается к блоку (при показе блока тоже). null — не трогать. */
  when: string | number | null | undefined
  /** Название блока для читалок экрана: объявляется, когда фокус переходит на блок. */
  label: string
  children?: ReactNode
}

/** Блок, к которому страница сама прокручивается и на который переводит фокус: результат только что законченного расчёта. */
export function ScrollTarget({ when, label, children }: ScrollTargetProps) {
  const ref = useRef<HTMLDivElement>(null)
  const seen = useRef<ScrollTargetProps['when']>(null)
  useEffect(() => {
    if (when === seen.current) return
    seen.current = when
    const node = ref.current
    if (when === null || when === undefined || !node) return
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    node.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' })
    node.focus({ preventScroll: true })
  }, [when])
  return (
    <div className="ui-scroll-target" ref={ref} tabIndex={-1} role="region" aria-label={label}>
      {children}
    </div>
  )
}

export interface PageHeaderProps {
  title: ReactNode
  /** Строка-сводка под заголовком: главные факты страницы. Одна строка: длинная обрезается многоточием, полный текст в подсказке. */
  summary?: ReactNode
  /** Что справа в одну строку с заголовком: выбор магазина, переключатель площадки, кнопки. Не помещается — переносится под заголовок. */
  actions?: ReactNode
  breadcrumbs?: Crumb[]
  /** Пояснение к странице: значок «?» рядом с заголовком. */
  help?: ReactNode
}

/** Сводка в одну строку: обрезается многоточием, а если обрезана — полный текст виден во всплывающей подсказке браузера. */
function PageSummary({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (node.scrollWidth > node.clientWidth + 1) node.title = node.textContent ?? ''
    else node.removeAttribute('title')
  })
  return (
    <p className="ui-page-header__summary" ref={ref} title={typeof children === 'string' ? children : undefined}>
      {children}
    </p>
  )
}

export function PageHeader({ title, summary, actions, breadcrumbs, help }: PageHeaderProps) {
  return (
    <header className="ui-page-header">
      {breadcrumbs && breadcrumbs.length > 0 ? <Breadcrumbs items={breadcrumbs} /> : null}
      <div className="ui-page-header__row">
        <div className="ui-page-header__heading">
          <h1 className="ui-page-header__title">{title}</h1>
          {help ? <HelpTip>{help}</HelpTip> : null}
        </div>
        {actions ? <div className="ui-page-header__actions">{actions}</div> : null}
      </div>
      {summary ? <PageSummary>{summary}</PageSummary> : null}
    </header>
  )
}
