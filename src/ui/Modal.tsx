import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { IconButton } from './Button'

// Стек открытых окон: Esc и Tab обрабатывает только верхнее (вложенное окно подтверждения не закрывает внешнее).
const openModals: object[] = []

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export interface ModalProps {
  open: boolean
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** Кнопки внизу: главная справа. */
  footer?: ReactNode
  /** Запретить закрытие по Esc и клику мимо (идёт сохранение). */
  locked?: boolean
  children?: ReactNode
}

/** Окно поверх страницы. Esc и клик мимо закрывают; Tab не уходит за пределы окна. */
export function Modal({ open, title, description, onClose, size = 'md', footer, locked, children }: ModalProps) {
  const panel = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const titleId = useId()
  const descriptionId = useId()
  const lockedRef = useRef(locked)
  lockedRef.current = locked
  // Откуда окно открыли: запоминается до появления окна (поле с autoFocus забирает фокус при показе, раньше эффекта).
  // Идущее сохранение (locked) окно не перестраивает: фокус и прокрутка страницы живут, пока окно открыто.
  const previousFocus = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current) previousFocus.current = document.activeElement as HTMLElement | null
  wasOpen.current = open

  useEffect(() => {
    if (!open) return
    const root = panel.current
    const first = root?.querySelector<HTMLElement>('[data-autofocus], input, textarea, select') ?? root?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const me = {}
    openModals.push(me)
    const onKey = (e: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== me) return
      if (e.key === 'Escape' && !lockedRef.current) {
        e.stopPropagation()
        closeRef.current()
      }
      if (e.key === 'Tab' && root) {
        const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null)
        if (items.length === 0) return
        const firstEl = items[0]
        const lastEl = items[items.length - 1]
        if (!root.contains(document.activeElement)) {
          // Фокус каким-то образом оказался за окном (клик по фону, закрылся элемент): возвращаем внутрь.
          e.preventDefault()
          firstEl.focus()
        } else if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault()
          lastEl.focus()
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault()
          firstEl.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const at = openModals.indexOf(me)
      if (at >= 0) openModals.splice(at, 1)
      document.body.style.overflow = overflow
      previousFocus.current?.focus?.()
    }
  }, [open])

  if (!open) return null
  return createPortal(
    <div className="ui-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !locked && onClose()}>
      <div className="ui-modal" data-size={size} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined} ref={panel}>
        <header className="ui-modal__head">
          <div className="ui-modal__titles">
            <h2 className="ui-modal__title" id={titleId}>
              {title}
            </h2>
            {description ? (
              <p className="ui-modal__description" id={descriptionId}>
                {description}
              </p>
            ) : null}
          </div>
          <IconButton icon="x" label="Закрыть" onClick={onClose} disabled={locked} />
        </header>
        <div className="ui-modal__body">{children}</div>
        {footer ? <footer className="ui-modal__foot">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  )
}

export interface ConfirmDialogProps {
  open: boolean
  title: string
  /** Что произойдёт, простыми словами. Для необратимых действий скажите об этом прямо. */
  children?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** danger — красная кнопка для необратимого. */
  tone?: 'danger' | 'primary'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Подтверждение необратимого действия. */
export function ConfirmDialog({ open, title, children, confirmLabel = 'Подтвердить', cancelLabel = 'Отмена', tone = 'primary', loading, onConfirm, onCancel }: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      title={title}
      size="sm"
      onClose={onCancel}
      locked={loading}
      footer={
        <>
          <Button onClick={onCancel} disabled={loading} data-autofocus>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="ui-confirm-text">{children}</div>
    </Modal>
  )
}
