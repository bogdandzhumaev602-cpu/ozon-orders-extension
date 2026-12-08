import { useState, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { Button } from './Button'
import { Text } from './Text'

export interface SkeletonProps {
  variant?: 'line' | 'title' | 'block' | 'stat' | 'circle'
  /** Для variant="line": сколько строк. */
  lines?: number
  width?: 'sm' | 'md' | 'lg' | 'full'
}

/** Заглушка на время загрузки: сероватые блоки с плавной подсветкой. */
export function Skeleton({ variant = 'line', lines = 1, width = 'full' }: SkeletonProps) {
  if (variant === 'line' && lines > 1) {
    return (
      <div className="ui-skeleton-lines" aria-hidden>
        {Array.from({ length: lines }, (_, i) => (
          <span className="ui-skeleton" data-variant="line" data-width={i === lines - 1 ? 'md' : width} key={i} />
        ))}
      </div>
    )
  }
  return <span className="ui-skeleton" data-variant={variant} data-width={width} aria-hidden />
}

export function Spinner({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  return <span className="ui-spinner" data-size={size} role="status" aria-label="Загрузка" />
}

/** Загрузка по центру блока. */
export function Loading({ text = 'Загружаем…' }: { text?: string }) {
  return (
    <div className="ui-loading">
      <Spinner />
      <Text tone="muted">{text}</Text>
    </div>
  )
}

export interface EmptyStateProps {
  icon?: IconName
  title: string
  text?: ReactNode
  action?: ReactNode
}

export function EmptyState({ icon = 'box', title, text, action }: EmptyStateProps) {
  return (
    <div className="ui-empty">
      <span className="ui-empty__icon">
        <Icon name={icon} size="lg" />
      </span>
      <h3 className="ui-empty__title">{title}</h3>
      {text ? <p className="ui-empty__text">{text}</p> : null}
      {action ? <div className="ui-empty__action">{action}</div> : null}
    </div>
  )
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error
  if (error instanceof Error) return error.message
  return 'Что-то пошло не так. Обновите страницу; если повторится, загляните в «Журнал».'
}

export interface ErrorNoteProps {
  error: unknown
  title?: string
  /** Если вернуть промис (например, query.refetch()), кнопка показывает ход и не нажимается, пока запрос не закончится. */
  onRetry?: () => void | Promise<unknown>
}

/** Ошибка загрузки или действия: понятный текст и «Повторить». */
export function ErrorNote({ error, title = 'Не получилось', onRetry }: ErrorNoteProps) {
  const [retrying, setRetrying] = useState(false)
  const retry = () => {
    const result = onRetry?.()
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      setRetrying(true)
      void (result as Promise<unknown>).finally(() => setRetrying(false))
    }
  }
  return (
    <div className="ui-error-note" role="alert">
      <span className="ui-error-note__icon">
        <Icon name="alert" size="md" />
      </span>
      <div className="ui-error-note__body">
        <strong>{title}</strong>
        <span>{errorText(error)}</span>
      </div>
      {onRetry ? (
        <Button size="sm" icon="refresh" loading={retrying} onClick={retry}>
          Повторить
        </Button>
      ) : null}
    </div>
  )
}

export interface BannerProps {
  tone?: 'info' | 'warning' | 'negative' | 'positive'
  title?: ReactNode
  icon?: IconName
  actions?: ReactNode
  children?: ReactNode
}

/** Заметное сообщение на странице: «Нужно подключение», «Перезапустите приложение». */
export function Banner({ tone = 'info', title, icon, actions, children }: BannerProps) {
  const defaultIcon: IconName = tone === 'positive' ? 'check' : tone === 'info' ? 'info' : 'alert'
  return (
    <div className="ui-banner" data-tone={tone} role={tone === 'negative' ? 'alert' : 'status'}>
      <span className="ui-banner__icon">
        <Icon name={icon ?? defaultIcon} size="md" />
      </span>
      <div className="ui-banner__body">
        {title ? <strong className="ui-banner__title">{title}</strong> : null}
        {children ? <div className="ui-banner__text">{children}</div> : null}
      </div>
      {actions ? <div className="ui-banner__actions">{actions}</div> : null}
    </div>
  )
}
