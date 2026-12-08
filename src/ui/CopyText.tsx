import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { usePresentation } from '../presentation'
import { breakable } from './Text'
import { useToast } from './Toast'

export interface CopyTextProps {
  /** Что попадёт в буфер обмена. Пустое значение: обычный текст, без копирования. */
  value: string
  /** Что показать; по умолчанию само значение. */
  children?: ReactNode
}

/** Запасной путь, когда у страницы нет доступа к буферу обмена (http, старый браузер): временное поле и execCommand. */
function copyViaTextarea(text: string): boolean {
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.setAttribute('aria-hidden', 'true')
  field.tabIndex = -1
  document.body.appendChild(field)
  try {
    field.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(field)
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // нет разрешения на буфер: пробуем запасной путь
  }
  return copyViaTextarea(text)
}

/**
 * Текст, который копируется по нажатию (SKU, артикул): выглядит как обычный текст, наследует шрифт и цвет,
 * отличается только указателем и подсказкой. Нажатие не доходит до строки таблицы (она не раскрывается и не выделяется).
 * В режиме презентации в сообщении значения нет. Клавиатура: Enter и пробел.
 */
export function CopyText({ value, children }: CopyTextProps) {
  const toast = useToast()
  const [presenting] = usePresentation()
  const shown = children ?? value
  if (!value) return <>{shown}</>

  async function copy() {
    const done = await copyToClipboard(value)
    if (!done) toast.error('Не удалось скопировать')
    else toast.success(presenting ? 'Скопировано' : `Скопировано: ${value}`)
  }

  function onClick(e: MouseEvent<HTMLElement>) {
    e.stopPropagation()
    void copy()
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    void copy()
  }

  return (
    <span className="ui-copy" role="button" tabIndex={0} title="Нажмите, чтобы скопировать" onClick={onClick} onKeyDown={onKeyDown}>
      {typeof shown === 'string' ? breakable(shown) : shown}
    </span>
  )
}
