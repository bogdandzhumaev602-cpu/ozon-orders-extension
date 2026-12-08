import type { ReactNode } from 'react'
import { initials } from '../format'
import { usePresentation } from '../presentation'
import { Icon, type IconName } from './Icon'

/** `pending` — «ожидает действия» (нужно загрузить файл, положить документ): жёлтое, не красное; красный только для ошибок. */
export type Tone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info' | 'accent' | 'pending'
export type CategoryTone = 'yellow' | 'green' | 'blue' | 'rose' | 'violet' | 'sand'

export interface BadgeProps {
  tone?: Tone
  /** Цветная точка перед текстом. */
  dot?: boolean
  icon?: IconName
  size?: 'sm' | 'md'
  children?: ReactNode
}

/** Небольшая плашка: статус, вид, счётчик. */
export function Badge({ tone = 'neutral', dot, icon, size = 'md', children }: BadgeProps) {
  return (
    <span className="ui-badge" data-tone={tone} data-size={size}>
      {dot ? <span className="ui-badge__dot" aria-hidden /> : null}
      {icon ? <Icon name={icon} size="sm" /> : null}
      {children}
    </span>
  )
}

type StatusKind = 'connection' | 'job' | 'login' | 'severity' | 'marketplace' | 'ready' | 'dataset'

interface StatusDef {
  label: string
  tone: Tone
}

const STATUS: Record<StatusKind, Record<string, StatusDef>> = {
  connection: {
    new: { label: 'Не входили', tone: 'neutral' },
    active: { label: 'Вход жив', tone: 'positive' },
    expired: { label: 'Нужен вход', tone: 'warning' },
    error: { label: 'Ошибка', tone: 'negative' },
  },
  job: {
    queued: { label: 'В очереди', tone: 'neutral' },
    running: { label: 'Идёт', tone: 'accent' },
    done: { label: 'Готово', tone: 'positive' },
    failed: { label: 'Ошибка', tone: 'negative' },
    cancelled: { label: 'Отменена', tone: 'neutral' },
  },
  login: {
    idle: { label: 'Не начат', tone: 'neutral' },
    starting: { label: 'Открываем окно', tone: 'accent' },
    waiting: { label: 'Ждём вход', tone: 'accent' },
    done: { label: 'Вошли', tone: 'positive' },
    cancelled: { label: 'Отменён', tone: 'neutral' },
    failed: { label: 'Не получилось', tone: 'negative' },
    timeout: { label: 'Время вышло', tone: 'warning' },
  },
  severity: {
    info: { label: 'Сведения', tone: 'info' },
    success: { label: 'Успех', tone: 'positive' },
    warning: { label: 'Внимание', tone: 'warning' },
    error: { label: 'Ошибка', tone: 'negative' },
  },
  marketplace: {
    ozon: { label: 'Ozon', tone: 'info' },
    wb: { label: 'Wildberries', tone: 'warning' },
    ym: { label: 'Яндекс Маркет', tone: 'accent' },
  },
  ready: {
    ready: { label: 'Готов', tone: 'positive' },
    notReady: { label: 'Нужно подключение', tone: 'warning' },
  },
  // Выгрузки: queued — ждёт разбора; replaced — все строки перекрыты более новой загрузкой; no_source — исходный файл удалён по сроку.
  dataset: {
    queued: { label: 'Разбирается', tone: 'accent' },
    parsed: { label: 'Разобрана', tone: 'positive' },
    error: { label: 'Ошибка', tone: 'negative' },
    replaced: { label: 'Заменена новой', tone: 'neutral' },
    no_source: { label: 'Файла нет', tone: 'neutral' },
  },
}

export interface StatusPillProps {
  kind: StatusKind
  value: string
  /** Свой текст вместо стандартного. */
  label?: string
}

/** Статус словами и цветом: «Вход жив», «Идёт», «Ошибка». Состав слов и цветов задан здесь, на страницах его нет. */
export function StatusPill({ kind, value, label }: StatusPillProps) {
  const def = STATUS[kind][value] ?? { label: value, tone: 'neutral' as Tone }
  return (
    <Badge tone={def.tone} dot>
      {label ?? def.label}
    </Badge>
  )
}

/** Число в кружке (меню, вкладки). */
export function CountBadge({ value, tone = 'neutral' }: { value: number; tone?: 'neutral' | 'accent' | 'negative' }) {
  return (
    <span className="ui-count" data-tone={tone}>
      {value > 99 ? '99+' : value}
    </span>
  )
}

/** Круглая метка с инициалами. */
export function Avatar({ name, size = 'md', sensitive }: { name: string; size?: 'sm' | 'md' | 'lg'; sensitive?: boolean }) {
  const [presenting] = usePresentation()
  return (
    <span className="ui-avatar" data-size={size} aria-hidden>
      {sensitive && presenting ? '•' : initials(name)}
    </span>
  )
}

/** Значок категории в кружке (списки с полосками, плитки): по умолчанию нейтральный, цветной тон только по смыслу (info, успех, внимание, ошибка). */
export function CategoryIcon({ icon, tone = 'sand', size = 'md' }: { icon: IconName | (string & {}); tone?: CategoryTone; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className="ui-category-icon" data-tone={tone} data-size={size} aria-hidden>
      <Icon name={icon} size={size === 'lg' ? 'lg' : 'md'} />
    </span>
  )
}

/**
 * Тон кружка для значка модуля или вида подключения. Раньше подбирался по тексту из шести цветов («радуга»);
 * теперь значки разделов нейтральные, поэтому всегда sand. Цветной тон задают явно, только когда он несёт смысл.
 */
export function toneFor(_text: string): CategoryTone {
  return 'sand'
}

/** Маленькая цветная точка статуса. */
export function StatusDot({ tone = 'neutral' }: { tone?: Tone }) {
  return <span className="ui-status-dot" data-tone={tone} aria-hidden />
}
