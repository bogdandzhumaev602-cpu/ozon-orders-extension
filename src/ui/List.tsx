import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from './Icon'
import { Sensitive } from './Sensitive'
import { CategoryIcon, type CategoryTone } from './status'

export function List({ children }: { children?: ReactNode }) {
  return <ul className="ui-list">{children}</ul>
}

export interface ListItemProps {
  icon?: IconName | (string & {})
  tone?: CategoryTone
  title: ReactNode
  subtitle?: ReactNode
  /** Справа: время, размер, кнопки. */
  aside?: ReactNode
  /** Под текстом: полоска прогресса и т.п. */
  children?: ReactNode
  /** Строка-ссылка внутри приложения. */
  to?: string
  onClick?: () => void
  /** Непрочитанное: точка слева. */
  unread?: boolean
  /** Приглушить (прочитанное, архивное). */
  muted?: boolean
  /** Выбранная строка (список слева на странице настроек). */
  active?: boolean
}

/** Строка списка: значок в кружке, название, пояснение, справа значение или кнопки. */
export function ListItem({ icon, tone = 'sand', title, subtitle, aside, children, to, onClick, unread, muted, active }: ListItemProps) {
  const inner = (
    <>
      {unread ? <span className="ui-list__unread" aria-label="Не прочитано" /> : null}
      {icon ? <CategoryIcon icon={icon} tone={tone} /> : null}
      <div className="ui-list__main">
        <div className="ui-list__title">{title}</div>
        {subtitle ? <div className="ui-list__subtitle">{subtitle}</div> : null}
        {children ? <div className="ui-list__extra">{children}</div> : null}
      </div>
      {aside ? <div className="ui-list__aside">{aside}</div> : null}
      {to ? <Icon name="chevron-right" size="sm" /> : null}
    </>
  )
  if (to) {
    return (
      <li className="ui-list__item" data-muted={muted || undefined} data-active={active || undefined}>
        <Link className="ui-list__link" to={to}>
          {inner}
        </Link>
      </li>
    )
  }
  return (
    <li className="ui-list__item" data-muted={muted || undefined} data-active={active || undefined} data-clickable={onClick ? true : undefined} onClick={onClick}>
      <div
        className="ui-list__link"
        role={onClick ? 'button' : undefined}
        aria-pressed={onClick && active !== undefined ? active : undefined}
        tabIndex={onClick ? 0 : undefined}
        onKeyDown={
          onClick
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onClick()
                }
              }
            : undefined
        }
      >
        {inner}
      </div>
    </li>
  )
}

export interface FactItem {
  label: string
  value: ReactNode
  /** Значение чувствительное (логин, адрес, путь): в режиме презентации размывается. */
  sensitive?: boolean
}

/** Пары «подпись: значение» (подробности подключения, записи журнала). */
export function Facts({ items, columns = 1 }: { items: FactItem[]; columns?: 1 | 2 }) {
  return (
    <dl className="ui-facts" data-columns={columns}>
      {items.map((item) => (
        <div className="ui-facts__row" key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.sensitive ? <Sensitive>{item.value}</Sensitive> : item.value}</dd>
        </div>
      ))}
    </dl>
  )
}
