import { useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { IconButton } from './Button'

export interface SortableProps<T> {
  items: T[]
  getKey: (item: T) => string | number
  /** Новый порядок ключей сверху вниз: вызывается, когда элемент отпустили на новом месте (мышью или стрелками). */
  onReorder: (keys: (string | number)[]) => void
  /** Подпись ручки для экранного диктора и подсказки, например «Переместить карточку». */
  handleLabel?: string
  gap?: 'sm' | 'md' | 'lg'
  /** Элемент списка; `handle` — ручка ⠿, её ставят в заголовок элемента (тянуть мышью или ↑/↓ с клавиатуры). */
  children: (item: T, handle: ReactNode) => ReactNode
}

function moved<K>(keys: K[], from: K, to: K): K[] {
  const next = keys.filter((k) => k !== from)
  const at = next.indexOf(to)
  next.splice(keys.indexOf(from) < keys.indexOf(to) ? at + 1 : at, 0, from)
  return next
}

/** Список, который пользователь переставляет: тянуть за ручку ⠿ или стрелками ↑/↓, когда ручка в фокусе.
 *  Пока тянут, элементы меняются местами на лету; порядок отдаётся наружу, когда элемент отпустили. */
export function Sortable<T>({ items, getKey, onReorder, handleLabel = 'Переместить', gap = 'lg', children }: SortableProps<T>) {
  const keys = items.map(getKey)
  const [drag, setDrag] = useState<{ key: string | number; order: (string | number)[] } | null>(null)
  const order = drag?.order ?? keys
  const byKey = new Map(items.map((item) => [getKey(item), item]))

  const finish = () => {
    if (drag && drag.order.some((k, i) => k !== keys[i])) onReorder(drag.order)
    setDrag(null)
  }
  const onKey = (key: string | number) => (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const i = keys.indexOf(key)
    const j = e.key === 'ArrowUp' ? i - 1 : i + 1
    if (j < 0 || j >= keys.length) return
    onReorder(moved(keys, key, keys[j]))
  }

  return (
    <div className="ui-sortable" data-gap={gap}>
      {order.map((key) => {
        const item = byKey.get(key)
        if (item === undefined) return null
        const handle = (
          <IconButton
            icon="grip"
            size="sm"
            label={`${handleLabel} (тянуть мышью или ↑/↓)`}
            data-sortable-handle
            draggable
            onDragStart={(e: DragEvent<HTMLButtonElement>) => {
              // тянут ручку, а под указателем едет вся карточка
              const box = e.currentTarget.closest('.ui-sortable__item')
              if (box) {
                const r = box.getBoundingClientRect()
                e.dataTransfer.setDragImage(box, e.clientX - r.left, e.clientY - r.top)
              }
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', String(key))
              setDrag({ key, order: keys })
            }}
            onDragEnd={finish}
            onKeyDown={onKey(key)}
          />
        )
        return (
          <div
            key={key}
            className="ui-sortable__item"
            data-dragging={drag?.key === key || undefined}
            onDragOver={(e: DragEvent) => {
              if (!drag) return
              e.preventDefault()
              if (drag.key === key) return
              // меняемся местами, только когда указатель перешёл середину соседа: иначе карточки разной высоты дрожат
              const box = e.currentTarget.getBoundingClientRect()
              const middle = box.top + box.height / 2
              const fromAbove = drag.order.indexOf(drag.key) < drag.order.indexOf(key)
              if (fromAbove ? e.clientY < middle : e.clientY > middle) return
              setDrag({ key: drag.key, order: moved(drag.order, drag.key, key) })
            }}
            onDrop={(e: DragEvent) => {
              e.preventDefault()
              finish()
            }}
          >
            {children(item, handle)}
          </div>
        )
      })}
    </div>
  )
}
