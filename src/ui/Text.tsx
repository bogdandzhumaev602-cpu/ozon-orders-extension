import { Children, Fragment, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { usePresentation } from '../presentation'
import { safeHref } from './safeHref'

export type TextVariant = 'body' | 'small' | 'caption' | 'label' | 'lead' | 'title' | 'stat'
export type TextTone = 'default' | 'muted' | 'faint' | 'positive' | 'negative' | 'warning' | 'info' | 'accent' | 'pending'

export interface TextProps {
  variant?: TextVariant
  tone?: TextTone
  weight?: 'regular' | 'medium' | 'bold'
  align?: 'start' | 'center' | 'end'
  /** Обрезать длинный текст многоточием в одну строку. Если текст не поместился, при наведении показывается он целиком. */
  truncate?: boolean
  /** Подсказка при наведении для обрезанного текста, когда в children не строка (иначе подсказкой служит сам текст). */
  hint?: string
  mono?: boolean
  /**
   * Артикул, код, SKU: строка рвётся только после «/», «_» и «-» (или не рвётся вовсе, если вмещается), а не посреди слова
   * («pillow40/60/giraf|fe»). Работает для текста-строки в children.
   */
  sku?: boolean
  /** Не переносить на новую строку (цены, даты, числа с единицей). */
  nowrap?: boolean
  /** Цифры одинаковой ширины (для колонок чисел). */
  tabular?: boolean
  /** Чувствительный текст (название магазина, товара, артикул, логин): в режиме презентации размывается, подсказка не показывается. */
  sensitive?: boolean
  as?: 'p' | 'span' | 'div' | 'strong'
  children?: ReactNode
}

/** Текст из children, если там только строки и числа; иначе undefined (подсказку собрать не из чего). */
function plainText(children: ReactNode): string | undefined {
  let text = ''
  let ok = true
  Children.forEach(children, (child) => {
    if (typeof child === 'string' || typeof child === 'number') text += child
    else if (child !== null && child !== undefined && child !== false && child !== true) ok = false
  })
  return ok && text !== '' ? text : undefined
}

/**
 * Строка с местами мягкого переноса после «/», «_» и «-» (<wbr>). Остальные места, где браузер мог бы порвать «слово»,
 * не используются, поэтому код не ломается посреди имени.
 */
export function softBreaks(text: string): ReactNode {
  const parts = text.split(/(?<=[/_-])/)
  if (parts.length === 1) return text
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? <wbr /> : null}
      {part}
    </Fragment>
  ))
}

/** Код с точками переноса после «/», «_», «-» и «.»: длинный артикул переносится по смыслу, а не посреди слова. */
export function breakable(text: string): ReactNode {
  const parts = text.split(/(?<=[/_.-])/)
  if (parts.length < 2) return text
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 ? <wbr /> : null}
      {part}
    </Fragment>
  ))
}

/** Обрезанному многоточием тексту при наведении ставится подсказка с полным текстом; поместившемуся подсказка не нужна. */
function titleIfClipped(full: string | undefined) {
  return (e: MouseEvent<HTMLElement>) => {
    const node = e.currentTarget
    const clipped = node.scrollWidth > node.clientWidth + 1
    if (clipped && full) node.setAttribute('title', full)
    else node.removeAttribute('title')
  }
}

export function Text({ variant = 'body', tone = 'default', weight, align, truncate, hint, mono, sku, nowrap, tabular, sensitive, as: Tag = 'span', children }: TextProps) {
  const [presenting] = usePresentation()
  const masked = Boolean(sensitive) && presenting
  const full = truncate && !masked ? (hint ?? plainText(children)) : undefined
  return (
    <Tag
      className="ui-text"
      data-variant={variant}
      data-tone={tone}
      data-weight={weight}
      data-align={align}
      data-truncate={truncate || undefined}
      data-nowrap={nowrap || undefined}
      data-mono={mono || undefined}
      data-sku={sku || undefined}
      data-tabular={tabular || undefined}
      data-sensitive={sensitive ? true : undefined}
      data-masked={masked || undefined}
      onMouseEnter={truncate && !masked ? titleIfClipped(full) : undefined}
    >
      {sku && typeof children === 'string' ? softBreaks(children) : children}
    </Tag>
  )
}

export interface HeadingProps {
  level?: 1 | 2 | 3 | 4
  children?: ReactNode
}

/** Заголовок. Уровень задаёт и тег, и размер. */
export function Heading({ level = 2, children }: HeadingProps) {
  const Tag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4'
  return (
    <Tag className="ui-heading" data-level={level}>
      {children}
    </Tag>
  )
}

export interface TextLinkProps {
  to?: string
  href?: string
  newTab?: boolean
  download?: boolean | string
  /** Чувствительная ссылка (адрес кабинета, магазин): в режиме презентации текст размыт и ссылка не нажимается. */
  sensitive?: boolean
  children?: ReactNode
}

/** Ссылка в тексте: внутри приложения (to) или обычная (href). */
export function TextLink({ to, href, newTab, download, sensitive, children }: TextLinkProps) {
  const [presenting] = usePresentation()
  const masked = Boolean(sensitive) && presenting
  if (masked) {
    return (
      <span className="ui-link" data-masked>
        {children}
      </span>
    )
  }
  if (to) {
    return (
      <Link className="ui-link" to={to}>
        {children}
      </Link>
    )
  }
  return (
    <a className="ui-link" href={safeHref(href)} download={download} target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener noreferrer' : undefined}>
      {children}
    </a>
  )
}

export function Code({ children }: { children?: ReactNode }) {
  return <code className="ui-code">{children}</code>
}

export function CodeBlock({ children, maxHeight }: { children?: ReactNode; maxHeight?: 'sm' | 'md' | 'lg' }) {
  return (
    <pre className="ui-codeblock" data-max-height={maxHeight}>
      {children}
    </pre>
  )
}

/** Подсказка клавиши: ⌘K, Esc. */
export function Kbd({ children }: { children?: ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>
}
