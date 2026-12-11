// Данные для экранов: чтение IndexedDB (core/queries.ts) с перечитыванием, когда фоновая часть что-то записала
// (растёт «dataVersion» в chrome.storage.local), ход обновления и настройки. Кабинет экран не трогает никогда.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { DEFAULT_SETTINGS, SETTINGS_VERSION, normalizeSettings, type Settings } from '../core/settings'
import { CABINET_KEY, DATA_VERSION_KEY, IDLE_JOB, IDLE_STATUS, JOBS_KEY, SETTINGS_KEY, STATUS_KEY, jobKey, type CabinetInfo, type Command, type JobState, type RefreshStatus, type SyncWhat } from '../core/status'

// ---------- общее хранилище chrome.storage.local ----------

type Store = { status: RefreshStatus; settings: Settings; version: number; local: number; jobs: Record<string, JobState>; cabinet: CabinetInfo | null }
let snapshot: Store = { status: IDLE_STATUS, settings: DEFAULT_SETTINGS, version: 0, local: 0, jobs: {}, cabinet: null }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function apply(values: Record<string, unknown>): void {
  snapshot = {
    ...snapshot,
    ...(STATUS_KEY in values ? { status: { ...IDLE_STATUS, ...(values[STATUS_KEY] as RefreshStatus) } } : {}),
    ...(SETTINGS_KEY in values ? { settings: normalizeSettings(values[SETTINGS_KEY] as Partial<Settings>) } : {}),
    ...(DATA_VERSION_KEY in values ? { version: Number(values[DATA_VERSION_KEY] ?? 0) } : {}),
    ...(JOBS_KEY in values ? { jobs: (values[JOBS_KEY] as Record<string, JobState> | undefined) ?? {} } : {}),
    ...(CABINET_KEY in values ? { cabinet: (values[CABINET_KEY] as CabinetInfo | undefined) ?? null } : {}),
  }
  emit()
}

void chrome.storage.local.get([STATUS_KEY, SETTINGS_KEY, DATA_VERSION_KEY, JOBS_KEY, CABINET_KEY]).then(apply)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  apply(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.newValue])))
})

function useStore<T>(pick: (s: Store) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => pick(snapshot),
  )
}

/** Изменение данных самой страницей (убрать магазин, порядок): перечитать без фоновой части. */
export function dataChanged(): void {
  snapshot = { ...snapshot, local: snapshot.local + 1 }
  emit()
}

/** Ход загрузки раздела (товары, финансы, поставки, список магазинов) для магазина. */
export const useJob = (what: SyncWhat, companyId = ''): JobState => useStore((s) => s.jobs[jobKey(what, companyId)] ?? IDLE_JOB)
/** Что известно о кабинете: какой магазин в нём открыт. */
export const useCabinet = (): CabinetInfo | null => useStore((s) => s.cabinet)

/**
 * Раздел сам просит фоновую часть прочитать кабинет, когда данных нет или они устарели: один раз на ключ за время жизни
 * страницы (ключ — магазин и что читать). Не вышло (кабинет закрыт, вход) — второй раз само не просит: на экране
 * остаётся сообщение и кнопка «Обновить».
 */
const autoAsked = new Set<string>()
export function useAutoSync(key: string, needed: boolean, run: () => void): void {
  useEffect(() => {
    if (!needed || autoAsked.has(key)) return
    autoAsked.add(key)
    run()
  })
}

export const useStatus = (): RefreshStatus => useStore((s) => s.status)
export const useSettings = (): Settings => useStore((s) => s.settings)
const useVersion = (): string => useStore((s) => `${s.version}.${s.local}`)

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: { ...normalizeSettings({ ...settings, v: SETTINGS_VERSION }), v: SETTINGS_VERSION } })
}

export async function command(message: Command): Promise<unknown> {
  return chrome.runtime.sendMessage(message)
}

// ---------- чтение данных ----------

export interface Query<T> {
  data: T | undefined
  error: Error | null
  isLoading: boolean
  refetch: () => void
}

/** Результат асинхронного чтения базы; перечитывается при смене ключа и при новых данных. Пока идёт перечитывание,
 * на экране остаются прежние данные (без мигания). */
export function useQuery<T>(key: string, load: () => Promise<T>, enabled = true): Query<T> {
  const version = useVersion()
  const [state, setState] = useState<{ data?: T; error: Error | null; loading: boolean }>({ error: null, loading: true })
  const [tick, setTick] = useState(0)
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    if (!enabled) return
    let alive = true
    setState((s) => ({ ...s, loading: s.data === undefined }))
    loadRef.current().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (error: unknown) => alive && setState((s) => ({ data: s.data, error: error instanceof Error ? error : new Error(String(error)), loading: false })),
    )
    return () => {
      alive = false
    }
  }, [key, version, tick, enabled])
  const refetch = useCallback(() => setTick((t) => t + 1), [])
  return { data: state.data, error: state.error, isLoading: state.loading && state.data === undefined, refetch }
}

/** Состояние сортировки таблицы со страницами (как useServerSort в MP Hub): сортирует не таблица, а расчёт. */
export function useSort(onChange?: () => void) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null)
  return {
    params: sort ? { sort: sort.key, descending: sort.dir !== 'asc' } : {},
    tableProps: {
      sort,
      onSortChange: (next: { key: string; dir: 'asc' | 'desc' } | null) => {
        setSort(next)
        onChange?.()
      },
    },
  }
}
