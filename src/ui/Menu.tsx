import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon'
import { Sensitive } from './Sensitive'

export type MenuItem =
  | { type?: 'item'; label: string; icon?: IconName; onSelect: () => void; tone?: 'danger'; disabled?: boolean; hint?: string }
  | { type: 'divider' }
  | { type: 'label'; label: string; sensitive?: boolean }

export interface MenuProps {
  items: MenuItem[]
  /** Подпись кнопки-меню для читалок экрана. */
  label: string
  /** Значок на кнопке (по умолчанию три точки). */
  icon?: IconName
  /** Своё содержимое кнопки (например, аватар). Тогда значок не показывается. */
  trigger?: ReactNode
  /** Подпись на кнопке: кнопка выглядит как обычная `Button` (значок слева, стрелка вниз справа). */
  text?: string
  align?: 'start' | 'end'
  placement?: 'down' | 'up'
}

/** Выпадающее меню действий. Открывается над страницей, не обрезается таблицами. */
export function Menu({ items, label, icon = 'more', trigger, text, align = 'end', placement = 'down' }: MenuProps) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left?: number; right?: number }>({})
  const button = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)

  const toggle = () => {
    if (!open && button.current) {
      const r = button.current.getBoundingClientRect()
      setPos({
        top: placement === 'down' ? r.bottom + 6 : undefined,
        bottom: placement === 'up' ? window.innerHeight - r.top + 6 : undefined,
        left: align === 'start' ? r.left : undefined,
        right: align === 'end' ? window.innerWidth - r.right : undefined,
      })
    }
    setOpen(!open)
  }

  const close = useCallback(() => setOpen(false), [])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!popup.current?.contains(t) && !button.current?.contains(t)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation() // окно вокруг меню по этому Esc не закрывается: слушатель меню идёт первым (capture)
        close()
        button.current?.focus()
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open, close])

  // Меню не помещается снизу (или сверху): переворачиваем к другому краю кнопки, чтобы оно не уходило за экран.
  useLayoutEffect(() => {
    if (!open || !popup.current || !button.current) return
    const menu = popup.current.getBoundingClientRect()
    const anchor = button.current.getBoundingClientRect()
    if (placement === 'down' && menu.bottom > window.innerHeight - 8 && anchor.top > menu.height + 14) {
      setPos((p) => ({ ...p, top: undefined, bottom: window.innerHeight - anchor.top + 6 }))
    } else if (placement === 'up' && menu.top < 8 && window.innerHeight - anchor.bottom > menu.height + 14) {
      setPos((p) => ({ ...p, bottom: undefined, top: anchor.bottom + 6 }))
    }
    // Ширина меню по самому длинному пункту: если оно выходит за край окна, сдвигаем его внутрь, а не сжимаем.
    if (menu.right > window.innerWidth - 8) setPos((p) => ({ ...p, right: undefined, left: Math.max(8, window.innerWidth - menu.width - 8) }))
    else if (menu.left < 8) setPos((p) => ({ ...p, right: undefined, left: 8 }))
  }, [open, placement])

  useEffect(() => {
    if (open) popup.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus()
  }, [open])

  return (
    <>
      <button
        ref={button}
        type="button"
        className={text ? 'ui-button' : trigger ? 'ui-menu-trigger' : 'ui-icon-button'}
        data-variant={text ? 'default' : trigger ? undefined : 'ghost'}
        data-size="md"
        data-active={open || undefined}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        {text ? (
          <>
            {icon !== 'more' ? <Icon name={icon} size="sm" /> : null}
            <span className="ui-button__label">{text}</span>
            <Icon name="chevron-down" size="sm" />
          </>
        ) : (
          (trigger ?? <Icon name={icon} size="md" />)
        )}
      </button>
      {open
        ? createPortal(
            <div
              className="ui-menu"
              role="menu"
              ref={popup}
              style={pos}
              onKeyDown={(e) => {
                // Tab уводит из меню: оно закрывается, а фокус идёт дальше по странице.
                if (e.key === 'Tab') return close()
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
                e.preventDefault()
                const nodes = [...(popup.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])]
                if (nodes.length === 0) return
                const i = nodes.indexOf(document.activeElement as HTMLElement)
                const next = e.key === 'Home' ? 0 : e.key === 'End' ? nodes.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + nodes.length) % nodes.length
                nodes[next]?.focus()
              }}
            >
              {items.map((item, index) => {
                if (item.type === 'divider') return <div className="ui-menu__divider" role="separator" key={index} />
                if (item.type === 'label')
                  return (
                    <div className="ui-menu__label" key={index}>
                      {item.sensitive ? <Sensitive>{item.label}</Sensitive> : item.label}
                    </div>
                  )
                return (
                  <button
                    type="button"
                    role="menuitem"
                    className="ui-menu__item"
                    data-tone={item.tone}
                    disabled={item.disabled}
                    key={index}
                    onClick={() => {
                      close()
                      // Фокус возвращается на кнопку меню: действие, которое откроет окно, запомнит её и вернёт фокус сюда при закрытии.
                      button.current?.focus()
                      item.onSelect()
                    }}
                  >
                    {item.icon ? <Icon name={item.icon} size="sm" /> : null}
                    <span className="ui-menu__text">{item.label}</span>
                    {item.hint ? <span className="ui-menu__hint">{item.hint}</span> : null}
                  </button>
                )
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
