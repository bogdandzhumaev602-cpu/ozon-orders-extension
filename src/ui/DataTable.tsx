import { useVirtualizer } from '@tanstack/react-virtual'
import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { compareText } from '../format'
import { Button } from './Button'
import { Checkbox, SearchInput, Select } from './forms'
import { Icon, type IconName } from './Icon'
import { EmptyState, ErrorNote, Skeleton } from './feedback'
import { usePresentation } from '../presentation'
import { Sensitive } from './Sensitive'
import { Text, breakable } from './Text'

export type RowKey = string | number
export type SortDir = 'asc' | 'desc'

/** Выбранная сортировка: ключ колонки (в серверном режиме — её sortKey) и направление. */
export interface SortState {
  key: string
  dir: SortDir
}

/**
 * Ширина колонки по смыслу: страницы не пишут размеры сами. Плотные таблицы (товары, цены) берут по смыслу значения:
 * xs — короткое число или процент; price — цена с изменением под ней; date — дата и время в одну строку; status — значок
 * статуса; code — артикул; text — название (получает основной запас ширины, переносится на вторую строку); detail — ячейка
 * из трёх коротких строк (цена с изменением, вторая цена, СПП со временем), например «Сравнение регионов».
 */
export type ColumnWidth = 'check' | 'narrow' | 'xs' | 'price' | 'date' | 'status' | 'code' | 'text' | 'detail' | 'sm' | 'md' | 'lg' | 'grow' | 'wide'

const WIDTHS: Record<ColumnWidth, { track: string; min: number }> = {
  check: { track: '2.75rem', min: 2.75 },
  narrow: { track: '4.5rem', min: 4.5 },
  xs: { track: 'minmax(5rem, 0.5fr)', min: 5 },
  price: { track: 'minmax(6rem, 0.8fr)', min: 6 },
  date: { track: 'minmax(6rem, 0.8fr)', min: 6 },
  status: { track: 'minmax(7rem, 0.8fr)', min: 7 },
  code: { track: 'minmax(9rem, 1.2fr)', min: 9 },
  text: { track: 'minmax(10rem, 2.4fr)', min: 10 },
  detail: { track: 'minmax(13.25rem, 1.6fr)', min: 13.25 },
  sm: { track: 'minmax(6rem, 0.8fr)', min: 6 },
  md: { track: 'minmax(8rem, 1fr)', min: 8 },
  lg: { track: 'minmax(11rem, 1.4fr)', min: 11 },
  grow: { track: 'minmax(9rem, 1.2fr)', min: 9 },
  wide: { track: 'minmax(13rem, 2fr)', min: 13 },
}

/**
 * Заголовок колонки-строка: не больше двух строк, остальное скрыто многоточием, а полный текст при наведении виден в подсказке.
 * Длинное название (регион, «цена по карте Ozon 26.10.2026») не раздувает шапку и не налезает на соседние колонки.
 */
function HeaderText({ children }: { children: string }) {
  return (
    <span
      className="ui-table__htext"
      onMouseEnter={(e) => {
        const node = e.currentTarget
        if (node.scrollHeight > node.clientHeight + 1) node.setAttribute('title', children)
        else node.removeAttribute('title')
      }}
    >
      {children}
    </span>
  )
}

/** Значение атрибута закрепления колонки: у левого края, у правого или без закрепления. */
const stickyOf = (sticky: boolean | 'end' | undefined) => (sticky === 'end' ? 'end' : sticky ? 'start' : undefined)

export interface Column<T> {
  key: string
  header: ReactNode
  /** Что показать в ячейке; по умолчанию row[key]. */
  render?: (row: T, index: number) => ReactNode
  /** Значение для сортировки в браузере. Нет — колонка не сортируется (в обычном режиме). */
  sort?: (row: T) => string | number | null | undefined
  /**
   * Серверная сортировка (режим onSortChange): имя поля, которое страница отправит серверу в параметре `sort`.
   * Нет sortKey — по этой колонке сервер сортировать не умеет, заголовок остаётся без стрелок.
   */
  sortKey?: string
  width?: ColumnWidth
  align?: 'start' | 'end' | 'center'
  /** Как ячейка выглядит в режиме правки таблицы (editing). Нет — остаётся обычной. */
  edit?: (row: T) => ReactNode
  /**
   * Фильтр по значениям колонки: выпадающий список над таблицей.
   * get — как узнать значение у строки (нужен, когда фильтрует сама таблица); в серверном режиме (onFilterChange) отбор делает сервер, get не нужен.
   */
  filter?: { label: string; options: { value: string; label: string }[]; get?: (row: T) => string }
  /** Цифры одинаковой ширины и моноширинный вид (суммы, размеры). */
  numeric?: boolean
  /**
   * Колонка остаётся на месте при прокрутке вбок: `true` — у левого края (артикул и название в широкой таблице; можно
   * закрепить несколько колонок подряд, они встают друг за другом, а галочки выбора и кнопка «подробности» закрепляются
   * вместе с ними), `'end'` — у правого (кнопки действий строки, которые не должны прятаться за прокруткой, годится одной, последней).
   */
  sticky?: boolean | 'end'
  /**
   * Одна строка с многоточием, полный текст — во всплывающей подсказке (название товара, длинный статус). Для ячейки с текстом
   * подсказка берётся из него; если ячейка — элемент, текст подсказки отдаёт `tooltip`. Число (2 или 3) — не одна строка,
   * а столько строк: длинное название товара видно почти целиком, не раздувая строку таблицы.
   */
  truncate?: boolean | 2 | 3
  /** Всплывающая подсказка над ячейкой: полный текст, пояснение к короткому значению (статус «нет в наличии» и причина). */
  tooltip?: (row: T) => string | undefined
  /**
   * Код (артикул, SKU): длинное значение переносится только после «/», «_», «-» и «.», а не посреди слова
   * («pillow40/60/giraffe», а не «giraf» и «fe»). Работает для ячейки с текстом.
   */
  code?: boolean
  /**
   * Колонка с чувствительными данными (название магазина или товара, артикул, деньги): в режиме презентации ячейки
   * размыты, подсказка не показывается. Заголовок виден; итог в `footer` размывается только у числовой колонки (`numeric`).
   * В режиме правки ячейка остаётся как есть.
   */
  sensitive?: boolean
}

export interface DataTableProps<T> {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => RowKey
  loading?: boolean
  error?: unknown
  onRetry?: () => void | Promise<unknown>
  /** Поиск по строкам прямо в браузере: text() — по чему искать. Без text ищется по значениям сортируемых колонок. */
  search?: { placeholder?: string; text?: (row: T) => string }
  /** Поиск на сервере: таблица ждёт паузы в наборе и вызывает onSearch; сама строки не отбирает. */
  onSearch?: (query: string) => void
  searchValue?: string
  searchPlaceholder?: string
  /** Кнопки и фильтры справа от поиска. */
  toolbar?: ReactNode
  /** Выбор строк галочками. actions — кнопки, которые видны, пока что-то выбрано. */
  selection?: {
    selected: ReadonlySet<RowKey>
    onChange: (selected: Set<RowKey>) => void
    actions?: ReactNode
    /** 'none' — таблица не рисует свою панель «Выбрано: N», страница ставит плавающую SelectionBar. */
    bar?: 'inline' | 'none'
    /**
     * Выбранными остаются только строки, которые сейчас видны (после поиска и фильтров): скрытая строка снимается с выбора,
     * поэтому действие над выбранным никогда не заденет то, чего пользователь не видит.
     */
    visibleOnly?: boolean
  }
  /**
   * 'client' — страницы по pageSize, 'virtual' — все строки в одной прокручиваемой области (рисуются только видимые, годится для тысяч;
   * высота области обязательна, без заданной берётся 'md'), объект — страницы с сервера.
   */
  paging?: 'client' | 'virtual' | { total: number; offset: number; limit: number; onChange: (offset: number) => void }
  pageSize?: number
  /**
   * Высота области таблицы: при заданной шапка остаётся на месте при прокрутке. Для paging="virtual" без высоты берётся 'md'.
   * 'sm' и 'md' — фиксированные потолки. 'lg' — «на всё свободное место окна»: потолок считается от верха таблицы до низа окна
   * (если до низа окна меньше 35 % его высоты — таблица стоит низко и страницу всё равно листать, тогда 60 % высоты окна),
   * поэтому таблица не прокручивается дважды, а горизонтальная полоса прокрутки видна на экране. Короткая таблица остаётся короткой.
   */
  height?: 'auto' | 'sm' | 'md' | 'lg'
  /**
   * Плотность строк. 'compact' (по умолчанию) — рабочие таблицы, строка от 2,5 rem (40 px); 'comfortable' — просторные строки
   * (3,25 rem), когда в ячейках кнопки и несколько строк текста.
   */
  density?: 'compact' | 'comfortable'
  empty?: { icon?: IconName; title: string; text?: ReactNode; action?: ReactNode }
  /** Итоговая строка: значения по ключам колонок. */
  footer?: Record<string, ReactNode>
  /** Раскрывающаяся подробность под строкой. */
  expand?: (row: T) => ReactNode
  /** У каких строк есть что раскрывать (по умолчанию у всех). У остальных кнопки «подробности» нет. */
  expandable?: (row: T) => boolean
  /** Какие строки раскрыты при первом показе таблицы (ключи строк): переход «к конкурентам этого товара» сразу открывает его строку. */
  initialExpanded?: readonly RowKey[]
  onRowClick?: (row: T) => void
  /** Окраска строки: цветная полоса слева (negative, warning, accent) или muted — строка приглушена (выключена, но на месте). */
  rowTone?: (row: T) => 'negative' | 'warning' | 'accent' | 'muted' | undefined
  /** Режим правки: колонки с edit показывают поля ввода. Кнопки «Изменить / Отмена / Сохранить» — EditToolbar. */
  editing?: boolean
  initialSort?: SortState
  /**
   * Серверная сортировка. Таблица со страницами с сервера не может честно сортировать всё сама: страница видит лишь часть строк.
   * Если задан onSortChange, таблица строки не переставляет: она сообщает выбор (ключ sortKey колонки и направление, либо null — сброс),
   * а страница запрашивает у сервера нужный порядок. sort — управляемое состояние (стрелка в заголовке); без него таблица помнит выбор сама.
   * Без onSortChange сортировка идёт в браузере и для таблицы со страницами с сервера действует только в пределах страницы (таблица это подписывает).
   */
  sort?: SortState | null
  onSortChange?: (sort: SortState | null) => void
  /**
   * Серверные фильтры колонок (по ключам колонок, пустая строка — «все»). С onFilterChange таблица строки не отбирает,
   * а сообщает выбор; страница передаёт его серверу. filters — управляемое состояние.
   */
  filters?: Record<string, string>
  onFilterChange?: (filters: Record<string, string>) => void
  /** Подпись для читалок экрана. */
  label?: string
}

function compare(a: string | number | null | undefined, b: string | number | null | undefined): number {
  const aNull = a === null || a === undefined || a === ''
  const bNull = b === null || b === undefined || b === ''
  if (aNull && bNull) return 0
  if (aNull) return 1
  if (bNull) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return compareText(String(a), String(b))
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  onRetry,
  search,
  onSearch,
  searchValue,
  searchPlaceholder,
  toolbar,
  selection,
  paging = 'client',
  pageSize = 25,
  height = 'auto',
  density = 'compact',
  empty = { icon: 'box', title: 'Пока пусто' },
  footer,
  expand,
  expandable,
  initialExpanded,
  onRowClick,
  rowTone,
  editing,
  initialSort,
  sort: controlledSort,
  onSortChange,
  filters: controlledFilters,
  onFilterChange,
  label,
}: DataTableProps<T>) {
  const [presenting] = usePresentation()
  const [ownSort, setOwnSort] = useState<SortState | null>(initialSort ?? null)
  const [query, setQuery] = useState(searchValue ?? '')
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<ReadonlySet<RowKey>>(() => new Set(initialExpanded ?? []))
  const [ownFilters, setOwnFilters] = useState<Record<string, string>>({})
  const deferredQuery = useDeferredValue(query)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Режимы: если страница слушает onSortChange / onFilterChange, порядок и отбор строк делает сервер, а не таблица.
  const serverSort = onSortChange !== undefined
  const serverFilter = onFilterChange !== undefined
  const sort = controlledSort !== undefined ? controlledSort : ownSort
  const filters = controlledFilters ?? ownFilters
  const searchText = search?.text

  // Поиск на сервере: сообщаем наружу через полсекунды после последней буквы.
  // onSearch держим в ref: страницы передают новую стрелочную функцию при каждой отрисовке, и эффект не должен от неё зависеть.
  const firstRun = useRef(true)
  const onSearchRef = useRef(onSearch)
  onSearchRef.current = onSearch
  const hasSearch = onSearch !== undefined
  useEffect(() => {
    if (!hasSearch) return
    if (firstRun.current) {
      firstRun.current = false
      return
    }
    const timer = window.setTimeout(() => onSearchRef.current?.(query), 350)
    return () => window.clearTimeout(timer)
  }, [query]) // eslint-disable-line react-hooks/exhaustive-deps

  const serverPaging = typeof paging === 'object' ? paging : null
  const virtual = paging === 'virtual'
  const clientSearch = !onSearch && search !== undefined

  const view = useMemo(() => {
    let list = rows
    if (!serverFilter) {
      for (const col of columns) {
        const value = filters[col.key]
        const get = col.filter?.get
        if (get && value) list = list.filter((r) => get(r) === value)
      }
    }
    const q = deferredQuery.trim().toLowerCase()
    if (clientSearch && q) {
      const text =
        searchText ??
        ((row: T) =>
          columns
            .map((c) => c.sort?.(row))
            .filter((v) => v !== null && v !== undefined)
            .join(' '))
      list = list.filter((r) => text(r).toLowerCase().includes(q))
    }
    if (sort && !serverSort) {
      const col = columns.find((c) => c.key === sort.key)
      if (col?.sort) {
        const sign = sort.dir === 'asc' ? 1 : -1
        const getter = col.sort
        list = [...list].sort((a, b) => sign * compare(getter(a), getter(b)))
      }
    }
    return list
  }, [rows, columns, filters, deferredQuery, clientSearch, searchText, sort, serverSort, serverFilter])

  const pageCount = serverPaging ? 1 : Math.max(1, Math.ceil(view.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const shown = useMemo(() => {
    if (serverPaging || virtual) return view
    return view.slice(safePage * pageSize, safePage * pageSize + pageSize)
  }, [view, serverPaging, virtual, safePage, pageSize])

  // Раскладка колонок
  const hasSelection = Boolean(selection)
  const hasExpand = Boolean(expand)
  const layout = useMemo(() => {
    const tracks: string[] = []
    let min = 0
    const add = (w: ColumnWidth) => {
      tracks.push(WIDTHS[w].track)
      min += WIDTHS[w].min
    }
    if (hasSelection) add('check')
    if (hasExpand) add('check')
    for (const c of columns) add(c.width ?? 'grow')
    // К сумме минимумов добавляем промежутки между колонками (0,75rem) и поля строки (по 1rem с краёв).
    min += Math.max(0, tracks.length - 1) * 0.75 + 2
    const style = { '--table-columns': tracks.join(' '), '--table-min-width': `${min}rem` } as CSSProperties
    return style
  }, [columns, hasSelection, hasExpand])

  // Закрепление слева: сколько колонок закреплено и где каждая стоит среди дорожек сетки (с галочками и «подробностями»).
  // Закреплённые колонки встают друг за другом, поэтому нужно знать ширину каждой: берём её из готовой сетки шапки.
  const stickyInfo = useMemo(() => {
    const tracks: number[] = [] // номера дорожек сетки закреплённых колонок
    const byColumn = new Map<string, number>() // ключ колонки -> порядковый номер среди закреплённых
    const lead = columns.some((c) => stickyOf(c.sticky) === 'start')
    let track = 0
    if (hasSelection) {
      if (lead) tracks.push(track)
      track += 1
    }
    // Кнопка «подробности» не закрепляется: при прокрутке она уходит под закреплённые колонки и не отнимает место.
    if (hasExpand) track += 1
    for (const c of columns) {
      if (stickyOf(c.sticky) === 'start') {
        byColumn.set(c.key, tracks.length)
        tracks.push(track)
      }
      track += 1
    }
    return { tracks, byColumn, lead }
  }, [columns, hasSelection, hasExpand])
  const headRef = useRef<HTMLDivElement>(null)
  const [stickyLefts, setStickyLefts] = useState<number[]>([])
  useLayoutEffect(() => {
    const head = headRef.current
    if (!head || stickyInfo.tracks.length < 2) {
      setStickyLefts((prev) => (prev.length === 0 ? prev : []))
      return
    }
    const measure = () => {
      const css = getComputedStyle(head)
      const widths = css.gridTemplateColumns.split(' ').map(parseFloat)
      const gap = parseFloat(css.columnGap) || 0
      const pad = parseFloat(css.paddingLeft) || 0
      let used = 0
      const lefts = stickyInfo.tracks.map((t, k) => {
        // Первая закреплённая колонка растянута на поле строки и стоит у самого края; остальные встают за предыдущими.
        const left = k === 0 ? 0 : pad + used
        used += (widths[t] || 0) + gap
        return Math.round(left * 10) / 10
      })
      setStickyLefts((prev) => (prev.length === lefts.length && prev.every((v, i) => v === lefts[i]) ? prev : lefts))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(head)
    return () => observer.disconnect()
  }, [stickyInfo, error])
  /** Галочки выбора закрепляются вместе с колонками, если закреплена хоть одна. */
  const leadAttrs = () => (stickyInfo.lead && hasSelection ? stickyAttrs(0) : {})
  /** Атрибуты закреплённой слева ячейки по её порядковому номеру среди закреплённых. */
  const stickyAttrs = (k: number | undefined) =>
    k === undefined
      ? {}
      : {
          'data-sticky': 'start',
          'data-sticky-first': k === 0 ? true : undefined,
          'data-sticky-last': k === stickyInfo.tracks.length - 1 ? true : undefined,
          style: stickyLefts[k] !== undefined ? ({ '--sticky-left': `${stickyLefts[k]}px` } as CSSProperties) : undefined,
        }

  const rowHeight = density === 'compact' ? 44 : 56
  const virtualizer = useVirtualizer({
    count: virtual ? shown.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  })

  // Что считать «именем» колонки в сортировке: у серверного режима sortKey, у обычного ключ колонки (и только если есть sort).
  const sortIdOf = (col: Column<T>) => (serverSort ? col.sortKey : col.sort ? col.key : undefined)

  const toggleSort = (id: string) => {
    const next: SortState | null = sort?.key !== id ? { key: id, dir: 'asc' } : sort.dir === 'asc' ? { key: id, dir: 'desc' } : null
    if (controlledSort === undefined) setOwnSort(next)
    onSortChange?.(next)
    setPage(0)
  }

  const changeFilters = (next: Record<string, string>) => {
    if (controlledFilters === undefined) setOwnFilters(next)
    onFilterChange?.(next)
    setPage(0)
  }

  const toggleExpanded = (key: RowKey) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const selected = selection?.selected
  const allShownSelected = shown.length > 0 && shown.every((r) => selected?.has(rowKey(r)))
  const someShownSelected = shown.some((r) => selected?.has(rowKey(r)))
  const toggleAll = () => {
    if (!selection) return
    const next = new Set(selection.selected)
    if (allShownSelected) for (const r of shown) next.delete(rowKey(r))
    else for (const r of shown) next.add(rowKey(r))
    selection.onChange(next)
  }
  const toggleOne = (key: RowKey) => {
    if (!selection) return
    const next = new Set(selection.selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    selection.onChange(next)
  }

  // visibleOnly: поиск или фильтр скрыли строку, значит, и выбор с неё снят. Идущая загрузка без строк ничего не снимает.
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const rowKeyRef = useRef(rowKey)
  rowKeyRef.current = rowKey
  const visibleOnly = Boolean(selection?.visibleOnly)
  useEffect(() => {
    const current = selectionRef.current
    if (!visibleOnly || !current || current.selected.size === 0 || (loading && rows.length === 0)) return
    const visible = new Set(view.map((r) => rowKeyRef.current(r)))
    const kept = [...current.selected].filter((k) => visible.has(k))
    if (kept.length !== current.selected.size) current.onChange(new Set(kept))
  }, [view, visibleOnly, loading, rows.length, selected])

  const filterColumns = columns.filter((c) => c.filter)
  const hasToolbar = clientSearch || Boolean(onSearch) || filterColumns.length > 0 || Boolean(toolbar)
  const selectedCount = selection?.selected.size ?? 0
  const noData = !loading && rows.length === 0
  const nothingFound = !loading && rows.length > 0 && view.length === 0

  // Виртуальная прокрутка работает, только если у области есть собственная высота: иначе она вырастет до всех строк сразу,
  // и «рисуются только видимые» превратится в «рисуются все». Высота не задана: берём среднюю.
  const effectiveHeight = virtual && height === 'auto' ? 'md' : height

  // Раскрытая подробность остаётся шириной видимой области и стоит у левого края при прокрутке вбок (иначе вложенная таблица
  // растягивалась бы на всю ширину широкой таблицы, и её правую часть пришлось бы искать прокруткой).
  const [viewWidth, setViewWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!hasExpand || !el) return
    const measure = () => setViewWidth((prev) => (prev === el.clientWidth ? prev : el.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasExpand, error])

  // height="lg": потолок таблицы — от её верха до низа окна. Считаем по положению на странице (а не по текущей прокрутке),
  // чтобы таблица не прыгала при прокрутке; не меньше 60 % высоты окна, чтобы таблица ниже по странице не вышла крошечной.
  const fill = effectiveHeight === 'lg'
  const [fillHeight, setFillHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!fill || !el) return
    const compute = () => {
      const rect = el.getBoundingClientRect()
      const card = el.parentElement?.getBoundingClientRect()
      const chrome = card ? Math.max(0, card.height - rect.height) : 0 // полоса страниц и рамка под таблицей
      const room = window.innerHeight - (rect.top + window.scrollY) - chrome - 16
      // Места мало (таблица начинается низко на странице, окно всё равно придётся прокрутить): берём 60 % окна.
      const next = Math.round(room >= window.innerHeight * 0.35 ? room : window.innerHeight * 0.6)
      setFillHeight((prev) => (prev === next ? prev : next))
    }
    compute()
    // Страница при появлении слегка сдвигается (анимация), а шапка над таблицей может поменять высоту: пересчитываем.
    const timer = window.setTimeout(compute, 450)
    const observer = new ResizeObserver(compute)
    observer.observe(document.body)
    window.addEventListener('resize', compute)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
      window.removeEventListener('resize', compute)
    }
  }, [fill, error])

  const activeFilters = Object.values(filters).filter(Boolean).length
  const resetAll = () => {
    setQuery('')
    changeFilters({})
  }

  // Таблица со страницами с сервера видит только одну страницу: всё, что делает она сама (порядок, фильтры, поиск), касается только её.
  // Говорим об этом прямо, чтобы страница не выдавала порядок страницы за порядок всего списка.
  const pageOnlyNote = (() => {
    if (!serverPaging) return null
    const sortLocal = Boolean(sort) && !serverSort
    const filterLocal = (activeFilters > 0 && !serverFilter) || (clientSearch && query.trim() !== '')
    if (sortLocal && filterLocal) return 'Порядок и отбор действуют только на этой странице'
    if (sortLocal) return 'Порядок действует только на этой странице'
    if (filterLocal) return 'Отбор действует только на этой странице'
    return null
  })()

  function renderCells(row: T, index: number) {
    return columns.map((col) => {
      const editingCell = editing && col.edit
      const content = editingCell ? col.edit!(row) : col.render ? col.render(row, index) : String((row as Record<string, unknown>)[col.key] ?? '')
      const text = typeof content === 'string' || typeof content === 'number' ? String(content) : undefined
      const masked = Boolean(col.sensitive) && presenting && !editingCell
      const tip = editingCell || masked ? undefined : (col.tooltip?.(row) ?? (col.truncate ? text : undefined))
      const shown = col.code && !editingCell && text !== undefined ? breakable(text) : content
      const inner = masked ? <Sensitive>{shown}</Sensitive> : shown
      const start = stickyOf(col.sticky) === 'start' ? stickyAttrs(stickyInfo.byColumn.get(col.key)) : {}
      return (
        <div
          className="ui-table__cell"
          role="cell"
          data-align={col.align}
          data-sticky={stickyOf(col.sticky)}
          data-numeric={col.numeric || undefined}
          data-code={col.code || undefined}
          data-truncate={col.truncate || undefined}
          data-editing={editingCell ? true : undefined}
          title={tip}
          key={col.key}
          {...start}
        >
          {col.truncate && !editingCell ? (
            <span className="ui-table__clip" data-lines={typeof col.truncate === 'number' ? col.truncate : undefined}>
              {inner}
            </span>
          ) : (
            inner
          )}
        </div>
      )
    })
  }

  function renderRow(row: T, index: number) {
    const key = rowKey(row)
    const isSelected = selected?.has(key)
    const canExpand = expand !== undefined && (expandable ? expandable(row) : true)
    const isOpen = canExpand && expanded.has(key)
    return (
      <>
        <div
          className="ui-table__row"
          role="row"
          data-selected={isSelected || undefined}
          data-clickable={onRowClick ? true : undefined}
          data-tone={rowTone?.(row)}
          onClick={onRowClick ? () => onRowClick(row) : undefined}
          onKeyDown={
            onRowClick
              ? (e) => {
                  if (e.target !== e.currentTarget) return // Enter и пробел на кнопке внутри строки принадлежат кнопке
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onRowClick(row)
                  }
                }
              : undefined
          }
          tabIndex={onRowClick ? 0 : undefined}
        >
          {selection ? (
            <div className="ui-table__cell" role="cell" data-align="center" onClick={(e) => e.stopPropagation()} {...leadAttrs()}>
              <Checkbox checked={Boolean(isSelected)} onChange={() => toggleOne(key)} ariaLabel="Выбрать строку" />
            </div>
          ) : null}
          {expand ? (
            <div className="ui-table__cell" role="cell" data-align="center" onClick={(e) => e.stopPropagation()}>
              {canExpand ? (
                <button type="button" className="ui-table__expander" aria-expanded={isOpen} aria-label={isOpen ? 'Скрыть подробности' : 'Показать подробности'} onClick={() => toggleExpanded(key)}>
                  <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size="sm" />
                </button>
              ) : null}
            </div>
          ) : null}
          {renderCells(row, index)}
        </div>
        {expand && isOpen ? <div className="ui-table__expand">{expand(row)}</div> : null}
      </>
    )
  }

  const total = serverPaging ? serverPaging.total : view.length
  const from = serverPaging ? serverPaging.offset : safePage * pageSize
  const rangeEnd = serverPaging ? Math.min(serverPaging.offset + serverPaging.limit, serverPaging.total) : Math.min(from + pageSize, view.length)
  const canPrev = serverPaging ? serverPaging.offset > 0 : safePage > 0
  const canNext = serverPaging ? serverPaging.offset + serverPaging.limit < serverPaging.total : safePage < pageCount - 1
  const goPage = (dir: -1 | 1) => {
    if (serverPaging) serverPaging.onChange(Math.max(0, serverPaging.offset + dir * serverPaging.limit))
    else setPage(Math.max(0, Math.min(pageCount - 1, safePage + dir)))
    scrollRef.current?.scrollTo({ top: 0 })
  }

  return (
    <div className="ui-table-wrap">
      {selectedCount > 0 && selection && selection.bar !== 'none' ? (
        <div className="ui-table-selection" role="status">
          <span className="ui-table-selection__count">Выбрано: {selectedCount}</span>
          <div className="ui-table-selection__actions">{selection.actions}</div>
          <Button size="sm" variant="ghost" onClick={() => selection.onChange(new Set())}>
            Снять выбор
          </Button>
        </div>
      ) : hasToolbar ? (
        <div className="ui-table-toolbar">
          {clientSearch || onSearch ? (
            <div className="ui-table-toolbar__search">
              <SearchInput value={query} onChange={(v) => { setQuery(v); setPage(0) }} placeholder={searchPlaceholder ?? search?.placeholder ?? 'Поиск'} />
            </div>
          ) : null}
          {filterColumns.map((col) => (
            <div className="ui-table-toolbar__filter" key={col.key}>
              <Select
                aria-label={col.filter!.label}
                value={filters[col.key] ?? ''}
                placeholder={`${col.filter!.label}: все`}
                options={col.filter!.options}
                onChange={(v) => changeFilters({ ...filters, [col.key]: v })}
              />
            </div>
          ))}
          {toolbar ? <div className="ui-table-toolbar__extra">{toolbar}</div> : null}
        </div>
      ) : null}

      <div className="ui-table-card">
        {error ? (
          <ErrorNote error={error} onRetry={onRetry} title="Не удалось загрузить таблицу" />
        ) : (
          <div
            className="ui-table"
            role="table"
            aria-label={label}
            aria-rowcount={total}
            aria-busy={loading || undefined}
            // Область прокручивается: с клавиатуры в неё можно зайти и листать стрелками.
            tabIndex={0}
            data-height={effectiveHeight}
            data-density={density}
            data-editing={editing || undefined}
            ref={scrollRef}
            style={
              {
                ...layout,
                ...(fillHeight !== null && fill ? { '--table-fill-height': `${fillHeight}px` } : {}),
                ...(viewWidth !== null && hasExpand ? { '--table-view-width': `${viewWidth}px` } : {}),
              } as CSSProperties
            }
          >
            <div className="ui-table__inner">
              <div className="ui-table__head" role="row" ref={headRef}>
                {selection ? (
                  <div className="ui-table__hcell" role="columnheader" data-align="center" {...leadAttrs()}>
                    <Checkbox checked={allShownSelected} indeterminate={someShownSelected && !allShownSelected} onChange={toggleAll} ariaLabel="Выбрать все строки на странице" />
                  </div>
                ) : null}
                {expand ? <div className="ui-table__hcell" role="columnheader" /> : null}
                {columns.map((col) => {
                  const id = sortIdOf(col)
                  const dir = id !== undefined && sort?.key === id ? sort.dir : null
                  const start = stickyOf(col.sticky) === 'start' ? stickyAttrs(stickyInfo.byColumn.get(col.key)) : {}
                  const head = typeof col.header === 'string' ? <HeaderText>{col.header}</HeaderText> : col.header
                  return (
                    <div className="ui-table__hcell" role="columnheader" data-align={col.align} data-sticky={stickyOf(col.sticky)} aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined} key={col.key} {...start}>
                      {id !== undefined ? (
                        <button type="button" className="ui-table__sort" data-active={dir ? true : undefined} onClick={() => toggleSort(id)}>
                          {head}
                          <Icon name={dir === 'desc' ? 'arrow-down' : dir === 'asc' ? 'arrow-up' : 'sort'} size="sm" />
                        </button>
                      ) : (
                        head
                      )}
                    </div>
                  )
                })}
              </div>

              {loading && rows.length === 0 ? (
                <div className="ui-table__body" role="rowgroup">
                  {Array.from({ length: 5 }, (_, i) => (
                    <div className="ui-table__row" role="row" key={i}>
                      {selection ? <div className="ui-table__cell" /> : null}
                      {expand ? <div className="ui-table__cell" /> : null}
                      {columns.map((c) => (
                        <div className="ui-table__cell" key={c.key}>
                          <Skeleton width="md" />
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ) : noData ? (
                <EmptyState
                  icon={empty.icon}
                  title={empty.title}
                  text={empty.text}
                  action={
                    empty.action ??
                    (activeFilters > 0 || query.trim() !== '' ? (
                      <Button size="sm" onClick={resetAll}>
                        Сбросить фильтры
                      </Button>
                    ) : undefined)
                  }
                />
              ) : nothingFound ? (
                <EmptyState
                  icon="search"
                  title="Ничего не найдено"
                  action={
                    <Button size="sm" onClick={resetAll}>
                      Сбросить поиск и фильтры
                    </Button>
                  }
                />
              ) : virtual ? (
                <div className="ui-table__body ui-table__body--virtual" role="rowgroup" style={{ height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((item) => (
                    <div className="ui-table__virtual" key={rowKey(shown[item.index])} data-index={item.index} ref={virtualizer.measureElement} style={{ transform: `translateY(${item.start}px)` }}>
                      {renderRow(shown[item.index], item.index)}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="ui-table__body" role="rowgroup" data-busy={loading || undefined}>
                  {shown.map((row, index) => (
                    <Fragment key={rowKey(row)}>{renderRow(row, index)}</Fragment>
                  ))}
                </div>
              )}

              {footer && !noData && !error ? (
                <div className="ui-table__foot" role="row">
                  {selection ? <div className="ui-table__cell" {...leadAttrs()} /> : null}
                  {expand ? <div className="ui-table__cell" /> : null}
                  {columns.map((col) => (
                    <div
                      className="ui-table__cell"
                      role="cell"
                      data-align={col.align}
                      data-sticky={stickyOf(col.sticky)}
                      data-numeric={col.numeric || undefined}
                      key={col.key}
                      {...(stickyOf(col.sticky) === 'start' ? stickyAttrs(stickyInfo.byColumn.get(col.key)) : {})}
                    >
                      {col.sensitive && col.numeric && presenting && footer[col.key] !== undefined ? <Sensitive>{footer[col.key]}</Sensitive> : footer[col.key]}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        )}

        {/* Листалка нужна, только когда страниц больше одной: «1–1 из 1» и две неактивные кнопки ничего не дают. */}
        {!error && !noData && !nothingFound && !virtual && (serverPaging ? serverPaging.total > serverPaging.limit : pageCount > 1) ? (
          <div className="ui-table__pager">
            <span className="ui-table__pager-info">
              <Text variant="small" tone="muted" tabular>
                {total === 0 ? '0' : `${from + 1}–${rangeEnd}`} из {total}
              </Text>
              {pageOnlyNote ? (
                <Text variant="caption" tone="warning">
                  {pageOnlyNote}
                </Text>
              ) : null}
            </span>
            <div className="ui-table__pager-buttons">
              <Button size="sm" icon="chevron-left" disabled={!canPrev} onClick={() => goPage(-1)}>
                Назад
              </Button>
              <Button size="sm" iconRight="chevron-right" disabled={!canNext} onClick={() => goPage(1)}>
                Вперёд
              </Button>
            </div>
          </div>
        ) : null}
        {virtual && !error && !noData ? (
          <div className="ui-table__pager">
            <Text variant="small" tone="muted" tabular>
              Строк: {view.length}
              {view.length !== rows.length ? ` из ${rows.length}` : ''}
            </Text>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export interface EditToolbarProps {
  editing: boolean
  onEdit: () => void
  onCancel: () => void
  onSave: () => void
  saving?: boolean
  /** Есть несохранённые правки (кнопка «Сохранить» активна). */
  dirty?: boolean
  editLabel?: string
}

/** Кнопки режима правки таблицы: «Изменить» → «Отмена» / «Сохранить». */
export function EditToolbar({ editing, onEdit, onCancel, onSave, saving, dirty = true, editLabel = 'Изменить' }: EditToolbarProps) {
  if (!editing) {
    return (
      <Button icon="edit" onClick={onEdit}>
        {editLabel}
      </Button>
    )
  }
  return (
    <>
      <Button onClick={onCancel} disabled={saving}>
        Отмена
      </Button>
      <Button variant="primary" icon="check" onClick={onSave} loading={saving} disabled={!dirty}>
        Сохранить
      </Button>
    </>
  )
}
