// Связь окна расширения и фоновой части: ход обновления лежит в chrome.storage.local («status»), окно следит за ним.
// Обновление идёт в фоновой части, чтобы не прерваться, когда окно расширения закрывается.
import type { RefreshResult } from './refresh'

export const STATUS_KEY = 'status'
export const SETTINGS_KEY = 'settings'
/** Растёт после каждой записи в базу: окно и страница «Подробнее» перечитывают данные. */
export const DATA_VERSION_KEY = 'dataVersion'
/** Ход загрузки разделов (товары, финансы, поставки, список магазинов): ключ «раздел:магазин». */
export const JOBS_KEY = 'jobs'
/** Что известно о кабинете: какой магазин в нём открыт и когда это проверялось. */
export const CABINET_KEY = 'cabinet'

export interface RefreshStatus {
  running: boolean
  /** refresh — обычное обновление; fill — дочитывание выбранного периода. */
  kind: 'refresh' | 'fill'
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

export const IDLE_STATUS: RefreshStatus = { running: false, kind: 'refresh', companyId: '', startedAt: null, finishedAt: null, fraction: 0, text: '', outcome: '', error: '', result: null }

export type SyncWhat = 'shops' | 'goods' | 'finance' | 'supply'

/** Состояние одной загрузки раздела. */
export interface JobState {
  running: boolean
  text: string
  /** ok — загружено; login — нужен вход; no-cabinet — кабинет не открыт ни в одной вкладке; error — ошибка. */
  outcome: 'ok' | 'login' | 'no-cabinet' | 'error' | ''
  error: string
  finishedAt: string | null
}

export const IDLE_JOB: JobState = { running: false, text: '', outcome: '', error: '', finishedAt: null }
export const jobKey = (what: SyncWhat, companyId = ''): string => `${what}:${companyId}`

export interface CabinetInfo {
  /** Магазин, открытый в кабинете. */
  current: string | null
  checkedAt: string
}

export type Command =
  /** Заказы и расход магазина. tabId не задан — фоновая часть сама найдёт вкладку кабинета. */
  | { type: 'refresh'; tabId?: number; companyId: string; name: string }
  /** Дочитать заказы и расход магазинов за дни [from, to], которых в базе ещё нет. Новая просьба заменяет прежнюю. */
  | { type: 'fill'; companyIds: string[]; from: string; to: string }
  | { type: 'cancel' }
  | { type: 'sync'; what: 'shops' }
  | { type: 'sync'; what: 'goods'; companyId: string }
  | { type: 'sync'; what: 'finance'; companyId: string; months: string[] }
  /** Расчёт поставки: заказы за дни [from, to] (с FBS, если fbs) и остатки по кластерам. force — читать, даже если свежее. */
  | { type: 'sync'; what: 'supply'; companyId: string; from: string; to: string; fbs: boolean; force?: boolean }
