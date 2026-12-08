import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { usePresentation } from '../presentation'
import { Icon } from './Icon'
import { useFieldProps, type FieldWidth } from './forms'

// Поиск терпит раскладку и алфавит: «ам», «am» и «фь» (латиница, набранная в русской раскладке) находят «AMATO».
const RU = 'йцукенгшщзхъфывапролджэячсмитьбю'
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,."
const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '',
  ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}
const swapLayout = (s: string) =>
  [...s].map((ch) => (RU.includes(ch) ? EN[RU.indexOf(ch)] : EN.includes(ch) ? RU[EN.indexOf(ch)] : ch)).join('')
const translit = (s: string) => [...s].map((ch) => TRANSLIT[ch] ?? ch).join('')

/** Варианты запроса для поиска: как набрано, в другой раскладке, латиницей. */
export function searchVariants(query: string): string[] {
  const q = query.trim().toLowerCase()
  return q ? [...new Set([q, swapLayout(q), translit(q), translit(swapLayout(q))])] : []
}

/** Подходит ли название под запрос с учётом раскладки и алфавита. */
export function matchesSearch(label: string, query: string): boolean {
  const variants = searchVariants(query)
  if (variants.length === 0) return true
  const low = label.toLowerCase()
  const lowLatin = translit(low)
  return variants.some((v) => low.includes(v) || lowLatin.includes(v))
}

export interface SearchSelectOption<V extends string | number = string> {
  value: V
  label: string
  /** Серая подсказка справа от названия. */
  hint?: string
}

export interface SearchSelectProps<V extends string | number = string> {
  value: V | ''
  options: SearchSelectOption<V>[]
  onChange: (value: V) => void
  /** Пустой пункт сверху: «Все магазины», «Не выбрано». Его выбор отдаёт пустую строку. */
  placeholder?: string
  size?: 'sm' | 'md' | 'lg'
  /** Ширина поля. По умолчанию 320 px, как у обычного списка. */
  width?: FieldWidth
  /** Названия чувствительные (магазины, файлы): в режиме презентации показываются как «Магазин 1»… Строка — слово, `true` — «Вариант». */
  sensitive?: boolean | string
  disabled?: boolean
  'aria-label'?: string
  /** Показывать ли поле поиска. По умолчанию — когда вариантов больше пяти. */
  searchable?: boolean
  /** Подсказка в поле поиска. */
  searchPlaceholder?: string
}

const SEARCH_FROM = 5

/** Выпадающий список с поиском: вместо системного списка браузера. Контракт как у `Select`. */
export function SearchSelect<V extends string | number = string>({
  value,
  options,
  onChange,
  placeholder,
  size = 'md',
  width = 'md',
  sensitive,
  disabled,
  searchable,
  searchPlaceholder = 'Поиск магазина…',
  'aria-label': ariaLabel,
}: SearchSelectProps<V>) {
  const field = useFieldProps()
  const [presenting] = usePresentation()
  const noun = typeof sensitive === 'string' ? sensitive : 'Вариант'
  const hide = Boolean(sensitive) && presenting
  const uid = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; minWidth: number }>({ left: 0, minWidth: 0 })
  const button = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const showSearch = searchable ?? options.length > SEARCH_FROM

  // В режиме презентации подпись не выдаёт настоящее название; номер берётся по месту в полном списке.
  const rows = useMemo(() => {
    const all = options.map((o, i) => ({ value: o.value as V | '', label: hide ? `${noun} ${i + 1}` : o.label, hint: hide ? undefined : o.hint }))
    const withEmpty = placeholder !== undefined ? [{ value: '' as V | '', label: placeholder, hint: undefined }, ...all] : all
    return query.trim() ? withEmpty.filter((r) => r.value !== '' && matchesSearch(r.label, query)) : withEmpty
  }, [options, placeholder, query, hide, noun])

  const selectedIndex = options.findIndex((o) => o.value === value)
  const current = selectedIndex >= 0 ? (hide ? `${noun} ${selectedIndex + 1}` : options[selectedIndex].label) : undefined

  const close = useCallback(() => {
    setOpen(false)
    setQuery('')
  }, [])

  const choose = (v: V | '') => {
    close()
    button.current?.focus()
    onChange(v as V)
  }

  const toggle = () => {
    if (disabled) return
    if (open) return close()
    if (button.current) {
      const r = button.current.getBoundingClientRect()
      const idx = rows.findIndex((x) => x.value === value)
      setActive(idx >= 0 ? idx : 0)
      setPos({ top: r.bottom + 6, left: r.left, minWidth: r.width })
    }
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (!popup.current?.contains(t) && !button.current?.contains(t)) close()
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation() // окно вокруг списка по этому Esc не закрывается: слушатель идёт первым (capture)
        close()
        button.current?.focus()
      }
    }
    const onScroll = (e: Event) => {
      if (!popup.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, close])

  // Не помещается снизу — открываем вверх; выходит за правый край окна — сдвигаем влево.
  useLayoutEffect(() => {
    if (!open || !popup.current || !button.current) return
    const menu = popup.current.getBoundingClientRect()
    const anchor = button.current.getBoundingClientRect()
    setPos((p) => {
      const left = Math.max(8, Math.min(p.left, window.innerWidth - menu.width - 8))
      if (menu.bottom > window.innerHeight - 8 && anchor.top > menu.height + 14) {
        return { ...p, left, top: undefined, bottom: window.innerHeight - anchor.top + 6 }
      }
      return left === p.left ? p : { ...p, left }
    })
  }, [open])

  useEffect(() => {
    if (!open) return
    if (showSearch) search.current?.focus()
    else list.current?.focus()
  }, [open, showSearch])

  useEffect(() => {
    if (open) list.current?.querySelector('[data-active]')?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active])

  const activeIndex = Math.min(active, Math.max(rows.length - 1, 0))

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Tab') return close()
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      if (rows.length === 0) return
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive(e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (activeIndex + step + rows.length) % rows.length)
    } else if (e.key === 'Enter') {
      e.preventDefault() // Enter внутри формы не отправляет её
      const row = rows[activeIndex]
      if (row) choose(row.value)
    }
  }

  const listId = `${uid}-list`
  const activeId = rows.length > 0 ? `${uid}-opt-${activeIndex}` : undefined

  return (
    <span
      className="ui-select ui-searchselect"
      data-size={size}
      data-width={width === 'full' ? undefined : width}
      data-invalid={field['aria-invalid'] || undefined}
      data-disabled={disabled || undefined}
    >
      <button
        ref={button}
        type="button"
        id={field.id}
        className="ui-searchselect__button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-describedby={field['aria-describedby']}
        aria-invalid={field['aria-invalid']}
        aria-required={field['aria-required']}
        disabled={disabled}
        onClick={toggle}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            toggle()
          }
        }}
      >
        <span className="ui-searchselect__value" data-placeholder={current === undefined ? true : undefined}>
          {current ?? placeholder ?? ''}
        </span>
      </button>
      <Icon name="chevron-down" size="sm" />
      {open
        ? createPortal(
            <div className="ui-menu ui-searchselect__panel" ref={popup} style={pos} onKeyDown={onKeyDown}>
              {showSearch ? (
                <span className="ui-searchselect__search">
                  <Icon name="search" size="sm" />
                  <input
                    ref={search}
                    type="text"
                    role="searchbox"
                    value={query}
                    placeholder={searchPlaceholder}
                    aria-label={searchPlaceholder}
                    aria-controls={listId}
                    aria-activedescendant={activeId}
                    autoComplete="off"
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setActive(0)
                    }}
                  />
                </span>
              ) : null}
              <div
                ref={list}
                id={listId}
                className="ui-searchselect__list"
                role="listbox"
                tabIndex={-1}
                aria-label={ariaLabel ?? 'Варианты'}
                aria-activedescendant={showSearch ? undefined : activeId}
              >
                {rows.length === 0 ? (
                  <div className="ui-searchselect__empty">Ничего не найдено</div>
                ) : (
                  rows.map((r, i) => {
                    const selected = r.value === value
                    return (
                      <div
                        key={`${String(r.value)}-${i}`}
                        id={`${uid}-opt-${i}`}
                        role="option"
                        aria-selected={selected}
                        className="ui-menu__item ui-searchselect__option"
                        data-active={i === activeIndex ? true : undefined}
                        data-selected={selected || undefined}
                        onMouseMove={() => i !== activeIndex && setActive(i)}
                        onClick={() => choose(r.value)}
                      >
                        <span className="ui-menu__text">{r.label}</span>
                        {r.hint ? <span className="ui-menu__hint">{r.hint}</span> : null}
                        <span className="ui-searchselect__check" aria-hidden>
                          {selected ? <Icon name="check" size="sm" /> : null}
                        </span>
                      </div>
                    )
                  })
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </span>
  )
}
