// Связь окна расширения и фоновой части: ход обновления лежит в chrome.storage.local («status»), окно следит за ним.
// Обновление идёт в фоновой части, чтобы не прерваться, когда окно расширения закрывается.
import type { RefreshResult } from './refresh'

export const STATUS_KEY = 'status'
export const SETTINGS_KEY = 'settings'
/** Растёт после каждой записи в базу: окно и страница «Подробнее» перечитывают данные. */
export const DATA_VERSION_KEY = 'dataVersion'

export interface RefreshStatus {
  running: boolean
  /** Какой магазин (id компании Ozon) обновлялся. */
  companyId: string
  startedAt: string | null
  finishedAt: string | null
  fraction: number
  text: string
  /** Чем кончилось: ok — обновлено, login — нужен вход, error — ошибка, cancelled — отменено. */
  outcome: 'ok' | 'login' | 'error' | 'cancelled' | 'interrupted' | ''
  error: string
  result: RefreshResult | null
}

export const IDLE_STATUS: RefreshStatus = { running: false, companyId: '', startedAt: null, finishedAt: null, fraction: 0, text: '', outcome: '', error: '', result: null }

export type Command = { type: 'refresh'; tabId: number; companyId: string; name: string } | { type: 'cancel' }
