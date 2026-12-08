import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon, type IconName } from './Icon'
import { safeHref } from './safeHref'

export type ButtonVariant = 'primary' | 'default' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

interface ButtonLook {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: IconName
  iconRight?: IconName
  /** Растянуть на всю ширину. */
  block?: boolean
}

export interface ButtonProps extends ButtonLook, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'> {
  /** Идёт действие: кнопка не нажимается и показывает вращающийся значок; размер кнопки не меняется. */
  loading?: boolean
}

function Content({ icon, iconRight, loading, children }: Pick<ButtonProps, 'icon' | 'iconRight' | 'loading' | 'children'>) {
  return (
    <>
      {/* При loading подпись остаётся в разметке (для читалок) и в раскладке (ширина не прыгает), но не видна: поверх неё крутится значок. */}
      {loading ? <span className="ui-spinner" data-size="sm" aria-hidden /> : null}
      {icon ? <Icon name={icon} size="sm" /> : null}
      {children !== undefined && children !== null && children !== false ? <span className="ui-button__label">{children}</span> : null}
      {iconRight ? <Icon name={iconRight} size="sm" /> : null}
    </>
  )
}

export function Button({ variant = 'default', size = 'md', icon, iconRight, block, loading, disabled, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className="ui-button"
      data-variant={variant}
      data-size={size}
      data-block={block || undefined}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
    >
      <Content icon={icon} iconRight={iconRight} loading={loading}>
        {children}
      </Content>
    </button>
  )
}

export interface ButtonLinkProps extends ButtonLook {
  /** Переход внутри приложения. */
  to?: string
  /** Обычная ссылка (скачивание, другой сайт). */
  href?: string
  download?: boolean | string
  newTab?: boolean
  children?: ReactNode
}

export function ButtonLink({ variant = 'default', size = 'md', icon, iconRight, block, to, href, download, newTab, children }: ButtonLinkProps) {
  const common = { className: 'ui-button', 'data-variant': variant, 'data-size': size, 'data-block': block || undefined }
  const content = (
    <Content icon={icon} iconRight={iconRight}>
      {children}
    </Content>
  )
  if (to) {
    return (
      <Link {...common} to={to}>
        {content}
      </Link>
    )
  }
  return (
    <a {...common} href={safeHref(href)} download={download} target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener noreferrer' : undefined}>
      {content}
    </a>
  )
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style' | 'children'> {
  icon: IconName
  /** Что делает кнопка (для подсказки и читалок экрана). Обязательно: у кнопки нет текста. */
  label: string
  variant?: 'default' | 'ghost' | 'primary' | 'danger'
  size?: ButtonSize
  /** Число в кружке (например, непрочитанные). */
  badge?: number
  active?: boolean
}

export function IconButton({ icon, label, variant = 'ghost', size = 'md', badge, active, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button {...rest} type={type} className="ui-icon-button" data-variant={variant} data-size={size} data-active={active || undefined} aria-label={label} title={label}>
      <Icon name={icon} size={size === 'lg' ? 'lg' : 'md'} />
      {badge ? <span className="ui-icon-button__badge">{badge > 99 ? '99+' : badge}</span> : null}
    </button>
  )
}

export interface IconLinkProps {
  icon: IconName
  label: string
  to?: string
  href?: string
  download?: boolean | string
  newTab?: boolean
  size?: ButtonSize
  variant?: 'default' | 'ghost' | 'primary'
}

/** Ссылка в виде круглой кнопки со значком: скачать, открыть в новой вкладке, перейти. */
export function IconLink({ icon, label, to, href, download, newTab, size = 'md', variant = 'ghost' }: IconLinkProps) {
  const common = { className: 'ui-icon-button', 'data-variant': variant, 'data-size': size, 'aria-label': label, title: label }
  const content = <Icon name={icon} size={size === 'lg' ? 'lg' : 'md'} />
  if (to) {
    return (
      <Link {...common} to={to}>
        {content}
      </Link>
    )
  }
  return (
    <a {...common} href={safeHref(href)} download={download} target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener noreferrer' : undefined}>
      {content}
    </a>
  )
}
