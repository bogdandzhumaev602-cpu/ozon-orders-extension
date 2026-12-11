// Состояние экрана (перенос ui/state.ts из MP Hub): раздел, вид, период, отмены, магазин, вкладка — переживает перезагрузку
// вкладки: оно хранится в браузере (localStorage). Недоступное хранилище (приватное окно) не мешает: состояние просто не запомнится.
import { useCallback, useState } from 'react'
import type { Cancels } from './calc'
import { shiftDay } from './calc'

/** Раздел расширения — названия как в кабинете Ozon. */
export type SectionId = 'orders' | 'finance' | 'supply' | 'settings'
/** Заказы: один магазин или все магазины рядом. */
export type ViewId = 'all' | 'shop'
export type TabId = 'days' | 'skus' | 'postings'
/** Период: снимок последнего сбора, вчера, 7 дней, один выбранный день, свой отрезок «с … по». */
export type PeriodId = 'now' | 'yesterday' | 'week' | 'day' | 'range'

export interface ScreenState {
  section: SectionId
  view: ViewId
  period: PeriodId
  /** Выбранный день (period = 'day') и свой отрезок (period = 'range'), ГГГГ-ММ-ДД. */
  day: string
  from: string
  to: string
  cancels: Cancels
  shopId: string | null
  tab: TabId
}

const KEY = 'ozon_hub.screen'

const DEFAULTS: ScreenState = { section: 'orders', view: 'shop', period: 'now', day: '', from: '', to: '', cancels: 'with', shopId: null, tab: 'days' }

const PERIODS: PeriodId[] = ['now', 'yesterday', 'week', 'day', 'range']
const VIEWS: ViewId[] = ['all', 'shop']
export const SECTION_IDS: SectionId[] = ['orders', 'finance', 'supply', 'settings']
const TABS: TabId[] = ['days', 'skus', 'postings']

function load(): ScreenState {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<ScreenState>
    return {
      section: SECTION_IDS.includes(raw.section as SectionId) ? (raw.section as SectionId) : DEFAULTS.section,
      view: VIEWS.includes(raw.view as ViewId) ? (raw.view as ViewId) : DEFAULTS.view,
      period: PERIODS.includes(raw.period as PeriodId) ? (raw.period as PeriodId) : DEFAULTS.period,
      day: typeof raw.day === 'string' ? raw.day : '',
      from: typeof raw.from === 'string' ? raw.from : '',
      to: typeof raw.to === 'string' ? raw.to : '',
      cancels: raw.cancels === 'without' ? 'without' : 'with',
      shopId: typeof raw.shopId === 'string' ? raw.shopId : null,
      tab: TABS.includes(raw.tab as TabId) ? (raw.tab as TabId) : DEFAULTS.tab,
    }
  } catch {
    return DEFAULTS
  }
}

export function useScreenState(): [ScreenState, (patch: Partial<ScreenState>) => void] {
  const [state, setState] = useState<ScreenState>(load)
  const update = useCallback((patch: Partial<ScreenState>) => {
    setState((prev) => {
      const next = { ...prev, ...patch }
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next))
      } catch {
        // хранилище закрыто: состояние живёт, пока открыта страница
      }
      return next
    })
  }, [])
  return [state, update]
}

/** Запомненный выбор раздела (период финансов, вкладка поставок): по ключу в localStorage. */
export function useStored<T>(key: string, fallback: T, check: (raw: unknown) => T | null): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw: unknown = JSON.parse(window.localStorage.getItem(key) ?? 'null')
      return check(raw) ?? fallback
    } catch {
      return fallback
    }
  })
  const update = useCallback(
    (next: T) => {
      setValue(next)
      try {
        window.localStorage.setItem(key, JSON.stringify(next))
      } catch {
        // не запомнилось — не страшно
      }
    },
    [key],
  )
  return [value, update]
}

/** 7 дней, последний из них — day. */
export function weekEnding(day: string): { from: string; to: string } {
  return { from: shiftDay(day, -6), to: day }
}

/** Границы периода. Всё считается от дня последнего сбора (снимка), а не от сегодняшней даты компьютера:
 *  «Вчера» и «7 дней» — относительно дня сбора; выбранные даты не выходят за день сбора. */
export function periodOf(state: Pick<ScreenState, 'period' | 'day' | 'from' | 'to'>, last: string): { from: string; to: string } {
  const clamp = (iso: string) => (iso && iso <= last ? iso : last)
  switch (state.period) {
    case 'yesterday': {
      const day = shiftDay(last, -1)
      return { from: day, to: day }
    }
    case 'week':
      return weekEnding(last)
    case 'day': {
      const day = clamp(state.day)
      return { from: day, to: day }
    }
    case 'range':
      if (state.from && state.to) return { from: clamp(state.from), to: clamp(state.to) }
      return weekEnding(last)
    default:
      return { from: last, to: last }
  }
}

/** Графики «Подробнее»: период из нескольких дней — он сам; один день — 7 дней, которые им кончаются (день выделен). */
export function chartRange(period: { from: string; to: string }): { from: string; to: string } {
  return period.from === period.to ? weekEnding(period.to) : period
}
