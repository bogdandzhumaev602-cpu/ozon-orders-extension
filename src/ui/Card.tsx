import type { KeyboardEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { usePresentation } from '../presentation'
import { HelpTip } from './HelpTip'
import { Icon, type IconName } from './Icon'
import { Text } from './Text'

export interface CardProps {
  tone?: 'default' | 'accent' | 'sunken' | 'inverse'
  padding?: 'none' | 'sm' | 'md' | 'lg'
  /** Карточка-кнопка: подсвечивается при наведении и нажимается. */
  onClick?: () => void
  selected?: boolean
  /** Карточка-ссылка внутри приложения (плитка инструмента): целиком нажимается, открывается как обычная ссылка. */
  to?: string
  children?: ReactNode
}

export function Card({ tone = 'default', padding = 'md', onClick, selected, to, children }: CardProps) {
  if (to) {
    return (
      <Link className="ui-card" data-tone={tone} data-padding={padding} data-interactive data-selected={selected || undefined} to={to}>
        {children}
      </Link>
    )
  }
  const onKey = (e: KeyboardEvent) => {
    if (onClick && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      onClick()
    }
  }
  return (
    <div
      className="ui-card"
      data-tone={tone}
      data-padding={padding}
      data-interactive={onClick ? true : undefined}
      data-selected={selected || undefined}
      onClick={onClick}
      onKeyDown={onClick ? onKey : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      {children}
    </div>
  )
}

export interface CardHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  /** Кнопки и переключатели справа (например, «6M / 12M»). */
  actions?: ReactNode
  icon?: ReactNode
  /** Пояснение к карточке: значок «?» рядом с заголовком. */
  help?: ReactNode
}

export function CardHeader({ title, subtitle, actions, icon, help }: CardHeaderProps) {
  return (
    <div className="ui-card-header">
      {icon ? <div className="ui-card-header__icon">{icon}</div> : null}
      <div className="ui-card-header__titles">
        {help ? (
          <div className="ui-card-header__heading">
            <h3 className="ui-card-header__title">{title}</h3>
            <HelpTip>{help}</HelpTip>
          </div>
        ) : (
          <h3 className="ui-card-header__title">{title}</h3>
        )}
        {subtitle ? <Text variant="small" tone="muted">{subtitle}</Text> : null}
      </div>
      {actions ? <div className="ui-card-header__actions">{actions}</div> : null}
    </div>
  )
}

export interface CollapsibleProps {
  title: ReactNode
  subtitle?: ReactNode
  /** Короткая сводка справа от заголовка: видна всегда, особенно когда блок свёрнут (например, плашки статусов). */
  summary?: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Длинная страница с многими блоками: открытый блок вне экрана не рисуется, пока не подъедет (content-visibility). Поиск по странице и якоря работают. */
  deferRender?: boolean
  children?: ReactNode
}

/** Карточка со сворачиваемым содержимым: заголовок-кнопка и сводка остаются на виду, остальное прячется. */
export function Collapsible({ title, subtitle, summary, open, onOpenChange, deferRender, children }: CollapsibleProps) {
  return (
    <div className="ui-card ui-collapsible" data-tone="default" data-padding="md" data-open={open || undefined} data-defer={deferRender || undefined}>
      <div className="ui-collapsible__head">
        <button type="button" className="ui-collapsible__toggle" aria-expanded={open} onClick={() => onOpenChange(!open)}>
          <span className="ui-collapsible__chevron">
            <Icon name="chevron-down" size="sm" />
          </span>
          <span className="ui-collapsible__titles">
            <span className="ui-card-header__title">{title}</span>
            {subtitle ? <Text variant="small" tone="muted">{subtitle}</Text> : null}
          </span>
        </button>
        {summary ? <div className="ui-collapsible__summary">{summary}</div> : null}
      </div>
      {open ? <div className="ui-collapsible__body">{children}</div> : null}
    </div>
  )
}

export function CardFooter({ children }: { children?: ReactNode }) {
  return <div className="ui-card-footer">{children}</div>
}

export interface StatCardProps {
  /** Подпись сверху; без неё карточка со строками (lines) ставит их по центру по высоте. */
  label?: string
  value: ReactNode
  /** Изменение: «+12 %» или «нужен вход: 2». */
  delta?: ReactNode
  deltaTone?: 'positive' | 'negative' | 'warning' | 'pending' | 'neutral'
  /** Мелкая подпись под числом. */
  hint?: ReactNode
  /** Больше не рисуется (значок в углу карточки ничего не сообщал). Принимается, чтобы старые экраны собирались; новым его не передавать. */
  icon?: IconName
  /** Выделить фоном (текущее значение). */
  highlighted?: boolean
  /** Число показать красным (отрицательное). */
  negative?: boolean
  /** Карточка-ссылка. */
  to?: string
  /** Что-то справа от числа: Sparkline, Ring. */
  aside?: ReactNode
  /** Число — деньги или другое чувствительное значение: в режиме презентации размывается. */
  sensitive?: boolean
  /** Несколько показателей в одной карточке: строки «подпись — число — доля» вместо одного крупного числа. */
  lines?: { label: string; value: ReactNode; note?: ReactNode; tone?: 'warning' | 'negative' }[]
}

/** Карточка-показатель: подпись мелко, число крупно, изменение цветом. */
export function StatCard({ label, value, delta, deltaTone = 'neutral', hint, highlighted, negative, to, aside, sensitive, lines }: StatCardProps) {
  const [presenting] = usePresentation()
  const centered = Boolean(lines && !label && !delta && !hint)
  const body = (
    <>
      {label ? <span className="ui-stat__label">{label}</span> : null}
      {lines ? (
        <div className="ui-stat__lines">
          {lines.map((line) => (
            <div className="ui-stat__line" key={line.label} data-tone={line.tone}>
              <span className="ui-stat__line-label">{line.label}</span>
              <span className="ui-stat__line-right">
                <span className="ui-stat__line-value" data-masked={sensitive && presenting ? true : undefined}>
                  {line.value}
                </span>
                {line.note ? <span className="ui-stat__line-note">{line.note}</span> : null}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="ui-stat__main">
          <span className="ui-stat__value" data-negative={negative || undefined} data-masked={sensitive && presenting ? true : undefined}>
            {value}
          </span>
          {aside ? <span className="ui-stat__aside">{aside}</span> : null}
        </div>
      )}
      {delta || hint ? (
        <div className="ui-stat__bottom">
          {delta ? (
            <span className="ui-stat__delta" data-tone={deltaTone}>
              {delta}
            </span>
          ) : null}
          {hint ? <span className="ui-stat__hint">{hint}</span> : null}
        </div>
      ) : null}
    </>
  )
  if (to) {
    return (
      <Link className="ui-card ui-stat" data-tone={highlighted ? 'accent' : 'default'} data-padding="md" data-centered={centered || undefined} data-interactive to={to}>
        {body}
      </Link>
    )
  }
  return (
    <div className="ui-card ui-stat" data-tone={highlighted ? 'accent' : 'default'} data-padding="md" data-centered={centered || undefined}>
      {body}
    </div>
  )
}

export interface TileProps {
  title: string
  description?: string
  icon?: IconName
  selected?: boolean
  disabled?: boolean
  onSelect: () => void
}

/** Плитка выбора: вариант «откуда / куда / какой». Выбранная обведена цветом. */
export function Tile({ title, description, icon, selected, disabled, onSelect }: TileProps) {
  return (
    <button type="button" className="ui-tile" data-selected={selected || undefined} disabled={disabled} onClick={onSelect} aria-pressed={selected}>
      {icon ? (
        <span className="ui-tile__icon">
          <Icon name={icon} size="lg" />
        </span>
      ) : null}
      <span className="ui-tile__title">{title}</span>
      {description ? <span className="ui-tile__description">{description}</span> : null}
      {selected ? (
        <span className="ui-tile__check">
          <Icon name="check" size="sm" />
        </span>
      ) : null}
    </button>
  )
}
