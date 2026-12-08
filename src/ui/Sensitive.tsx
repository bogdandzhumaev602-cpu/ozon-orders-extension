import type { ReactNode } from 'react'
import { usePresentation } from '../presentation'

export { usePresentation } from '../presentation'

export interface SensitiveProps {
  /** Блок (график, карточка, таблица) вместо строки текста. */
  block?: boolean
  children?: ReactNode
}

/**
 * Чувствительное значение: пока включён режим презентации (меню профиля), показывается размытым, без изменения вёрстки;
 * выделить и скопировать его нельзя. Выключен режим — ничего не меняется. Оборачивать названия магазинов, логины,
 * артикулы и названия товаров, деньги, ссылки на кабинет. Подписи, даты, статусы и публичные цены не оборачивать.
 * Для таблиц проще пометить колонку (`sensitive` у Column), для чисел — `sensitive` у Money/NumberValue/StatCard.
 */
export function Sensitive({ block, children }: SensitiveProps) {
  const [masked] = usePresentation()
  const Tag = block ? 'div' : 'span'
  return (
    <Tag className="ui-sensitive" data-block={block || undefined} data-masked={masked || undefined} aria-hidden={masked || undefined}>
      {children}
    </Tag>
  )
}
