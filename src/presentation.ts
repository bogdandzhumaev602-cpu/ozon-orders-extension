// Режим презентации: общее для всего приложения состояние «прятать чувствительное на экране».
// Включается в меню профиля (справа сверху). Хранится в браузере пользователя (localStorage), общий для всех вкладок.
// Экраны не читают его напрямую: помечают данные через `Sensitive`, свойство `sensitive` элементов набора (@ui) или
// колонки таблицы; сервер получает заголовок X-MPHub-Presentation (api/client.ts) и сам прячет подписи, где это нужно.
import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'mphub.presentation'

/** Заголовок запроса: «у пользователя включён режим презентации». Сервер: core.api.deps.Presentation. */
export const PRESENTATION_HEADER = 'X-MPHub-Presentation'

function read(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false // хранилище закрыто (приватное окно): режим живёт до перезагрузки страницы
  }
}

let enabled = typeof window === 'undefined' ? false : read()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

/** Включён ли режим презентации сейчас (для кода вне компонентов: заголовок запроса). */
export function isPresentation(): boolean {
  return enabled
}

export function setPresentation(value: boolean): void {
  if (value === enabled) return
  enabled = value
  try {
    window.localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    // не запомнилось: останется до перезагрузки страницы
  }
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => {
    // переключили в другой вкладке: здесь тоже
    if (e.key === STORAGE_KEY) {
      enabled = read()
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** Режим презентации в компоненте: [включён ли, переключить]. */
export function usePresentation(): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(subscribe, isPresentation, () => false)
  return [value, setPresentation]
}
