import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface HelpTipProps {
  /** Текст подсказки (можно разметкой: абзацы, ссылки). Показывается по наведению и фокусу, по клику закрепляется. */
  children: ReactNode
  /** Подпись кнопки для читалок экрана. */
  label?: string
}

const GAP = 8 // зазор между значком и подсказкой, он же отступ подсказки от края окна
const LEAVE_DELAY = 120 // мс: курсор успевает дойти от значка до подсказки, не закрывая её

/**
 * Значок «?» с всплывающим пояснением. Наведение или фокус показывают подсказку, клик закрепляет её открытой,
 * Esc и щелчок мимо закрывают. Подсказка рисуется поверх страницы и не обрезается краем карточки или таблицы:
 * у края окна она переворачивается вверх и сдвигается внутрь.
 */
export function HelpTip({ children, label = 'Подробнее' }: HelpTipProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const bubble = useRef<HTMLDivElement>(null)
  const leaveTimer = useRef<number | undefined>(undefined)

  const cancelLeave = () => window.clearTimeout(leaveTimer.current)
  const show = () => {
    cancelLeave()
    setOpen(true)
  }
  const hideSoon = () => {
    cancelLeave()
    leaveTimer.current = window.setTimeout(() => setOpen(false), LEAVE_DELAY)
  }
  const close = useCallback(() => {
    window.clearTimeout(leaveTimer.current)
    setOpen(false)
    setPinned(false)
  }, [])

  useEffect(() => () => window.clearTimeout(leaveTimer.current), [])

  const place = useCallback(() => {
    if (!button.current || !bubble.current) return
    const anchor = button.current.getBoundingClientRect()
    const tip = bubble.current.getBoundingClientRect()
    const vw = document.documentElement.clientWidth
    const vh = window.innerHeight
    let left = anchor.left + anchor.width / 2 - tip.width / 2
    left = Math.max(GAP, Math.min(left, vw - tip.width - GAP))
    // По умолчанию под значком; не помещается снизу, а сверху место есть — над значком.
    let top = anchor.bottom + GAP
    if (top + tip.height > vh - GAP && anchor.top - GAP - tip.height >= GAP) top = anchor.top - GAP - tip.height
    // Не помещается ни снизу, ни сверху (длинный текст, значок посередине окна) — прижимаем внутрь окна.
    else if (top + tip.height > vh - GAP) top = Math.max(GAP, vh - tip.height - GAP)
    // Положение пишем прямо в элемент: подсказка двигается вместе с прокруткой без лишних перерисовок.
    const el = bubble.current
    el.style.top = `${top}px`
    el.style.left = `${left}px`
    el.dataset.ready = 'true'
  }, [])

  // Измеряем и ставим подсказку до отрисовки: без мигания в углу окна.
  useLayoutEffect(() => {
    if (open) place()
  }, [open, place, children])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!bubble.current?.contains(t) && !button.current?.contains(t)) close()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation() // окно вокруг по этому Esc не закрывается: закрывается только подсказка
      close()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, close, place])

  const onClick = () => {
    if (pinned) {
      close()
    } else {
      cancelLeave()
      setPinned(true)
      setOpen(true)
    }
  }

  return (
    <span className="ui-helptip">
      <button
        ref={button}
        type="button"
        className="ui-helptip__button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        data-open={open || undefined}
        onMouseEnter={show}
        onMouseLeave={() => {
          if (!pinned) hideSoon()
        }}
        onFocus={show}
        onBlur={() => {
          if (!pinned) hideSoon()
        }}
        onClick={onClick}
      >
        <span aria-hidden>?</span>
      </button>
      {open
        ? createPortal(
            <div
              ref={bubble}
              id={id}
              role="tooltip"
              className="ui-helptip__bubble"
              onMouseEnter={cancelLeave}
              onMouseLeave={() => {
                if (!pinned) hideSoon()
              }}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </span>
  )
}
