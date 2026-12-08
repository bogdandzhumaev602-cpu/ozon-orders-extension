import { useEffect, useRef } from 'react'
import { Button, IconButton } from './Button'
import type { IconName } from './Icon'

export interface SelectionAction {
  /** Подпись кнопки (у кнопки только со значком — подсказка и название для читалок экрана). */
  label: string
  icon?: IconName
  /** Кнопка только со значком, без текста (нужен icon): для привычных значков вроде замочка. */
  iconOnly?: boolean
  /** danger — красная кнопка для необратимого («Удалить»). */
  tone?: 'default' | 'danger'
  onClick: () => void
  disabled?: boolean
  loading?: boolean
}

export interface SelectionBarProps {
  /** Сколько выбрано. 0 — плашки нет. */
  count: number
  /** Что можно сделать с выбранным: кнопки слева направо. */
  actions: SelectionAction[]
  /** «Снять выбор» (✕) и клавиша Esc. */
  onClear: () => void
}

/**
 * Плавающая плашка действий над выбранным: появляется, когда что-то выбрано в таблице, и держится по центру у нижнего края окна
 * поверх содержимого. Список действий приходит снаружи: «Удалить» можно дополнить другими кнопками, а плашку поставить в любую таблицу
 * (`<SelectionBar count={selected.size} actions={[…]} onClear={() => setSelected(new Set())} />`).
 * Esc снимает выбор, но не мешает открытому окну и полю ввода (там Esc принадлежит им).
 */
export function SelectionBar({ count, actions, onClear }: SelectionBarProps) {
  const clearRef = useRef(onClear)
  clearRef.current = onClear
  const active = count > 0

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // В поле ввода (цена в таблице) Esc отменяет ввод, а не выбор; галочка и кнопка — не поле ввода.
      const target = e.target as HTMLElement | null
      const typing =
        target !== null &&
        (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit'].includes(target.type)))
      if (typing) return
      if (document.querySelector('[aria-modal="true"]')) return
      clearRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])

  if (!active) return null
  return (
    <div className="ui-selection-bar" role="toolbar" aria-label="Действия над выбранным">
      <div className="ui-selection-bar__panel">
        <span className="ui-selection-bar__count" aria-live="polite">
          Выбрано: {count}
        </span>
        <div className="ui-selection-bar__actions">
          {actions.map((a) =>
            a.iconOnly && a.icon ? (
              <IconButton key={a.label} size="sm" icon={a.icon} label={a.label} disabled={a.disabled || a.loading} onClick={a.onClick} />
            ) : (
              <Button key={a.label} size="sm" variant={a.tone === 'danger' ? 'danger' : 'default'} icon={a.icon} disabled={a.disabled} loading={a.loading} onClick={a.onClick}>
                {a.label}
              </Button>
            ),
          )}
        </div>
        <IconButton icon="x" size="sm" label="Снять выбор (Esc)" onClick={onClear} />
      </div>
    </div>
  )
}
