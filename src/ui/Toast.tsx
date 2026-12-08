import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'

export interface ToastOptions {
  text: string
  tone?: 'default' | 'success' | 'error'
  /** Кнопка «Отменить» и т.п. Только для действий со своими данными, которые можно вернуть. */
  action?: { label: string; onClick: () => void }
  /** Сколько показывать, мс. По умолчанию 4 с, с кнопкой 8 с; сообщение об ошибке висит, пока его не закроют. */
  duration?: number
}

interface ToastItem extends ToastOptions {
  id: number
}

interface ToastApi {
  show: (options: ToastOptions) => void
  success: (text: string) => void
  error: (text: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

/** Всплывающие сообщения снизу по центру: useToast().success('Сохранено'). */
export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (!api) throw new Error('useToast нужно вызывать внутри ToastProvider')
  return api
}

export function ToastProvider({ children }: { children?: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const nextId = useRef(1)
  const timers = useRef(new Map<number, number>())
  const itemsRef = useRef<ToastItem[]>([])
  itemsRef.current = items

  const clearTimer = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer) window.clearTimeout(timer)
    timers.current.delete(id)
  }, [])

  const dismiss = useCallback(
    (id: number) => {
      setItems((list) => list.filter((t) => t.id !== id))
      clearTimer(id)
    },
    [clearTimer],
  )

  /** Время жизни: ошибка висит, пока её не прочитали и не закрыли; остальное уходит само. */
  const lifetime = (t: ToastOptions): number | null => t.duration ?? (t.tone === 'error' ? null : t.action ? 8000 : 4000)

  const arm = useCallback(
    (t: ToastItem) => {
      clearTimer(t.id)
      const ms = lifetime(t)
      if (ms !== null) timers.current.set(t.id, window.setTimeout(() => dismiss(t.id), ms))
    },
    [clearTimer, dismiss],
  )

  const show = useCallback(
    (options: ToastOptions) => {
      const id = nextId.current++
      const item: ToastItem = { ...options, id }
      // Повторное такое же сообщение не множится в стопку: старое заменяется новым.
      for (const old of itemsRef.current) if (old.text === options.text && old.tone === options.tone) clearTimer(old.id)
      setItems((list) => [...list.filter((t) => !(t.text === options.text && t.tone === options.tone)).slice(-3), item])
      arm(item)
    },
    [arm, clearTimer],
  )

  useEffect(() => {
    const live = timers.current
    return () => live.forEach((t) => window.clearTimeout(t))
  }, [])

  const api = useMemo<ToastApi>(
    () => ({ show, success: (text) => show({ text, tone: 'success' }), error: (text) => show({ text, tone: 'error' }) }),
    [show],
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div className="ui-toasts" aria-live="polite" aria-atomic="false">
          {items.map((t) => (
            // Пока на сообщение наведена мышь или в нём фокус, оно не исчезает: его можно дочитать и нажать «Отменить».
            <div
              className="ui-toast"
              data-tone={t.tone ?? 'default'}
              key={t.id}
              role={t.tone === 'error' ? 'alert' : 'status'}
              onMouseEnter={() => clearTimer(t.id)}
              onMouseLeave={() => arm(t)}
              onFocus={() => clearTimer(t.id)}
              onBlur={() => arm(t)}
            >
              <Icon name={t.tone === 'error' ? 'alert' : t.tone === 'success' ? 'check' : 'info'} size="sm" />
              <span className="ui-toast__text">{t.text}</span>
              {t.action ? (
                <button
                  type="button"
                  className="ui-toast__action"
                  onClick={() => {
                    t.action?.onClick()
                    dismiss(t.id)
                  }}
                >
                  {t.action.label}
                </button>
              ) : null}
              <button type="button" className="ui-toast__close" aria-label="Закрыть сообщение" onClick={() => dismiss(t.id)}>
                <Icon name="x" size="sm" />
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}
