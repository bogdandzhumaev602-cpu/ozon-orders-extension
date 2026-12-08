import { useSyncExternalStore } from 'react'

// Тема оформления: светлая или тёмная. Выбор запоминается в браузере (localStorage). Пока пользователь ничего не выбрал
// (предпочтение «system»), тема такая же, как в системе, и меняется вместе с ней на лету, без перезагрузки страницы.
// Выбрал вручную (кнопка-переключатель) — тема остаётся его, система её не меняет.
// Токены тёмной темы: themes/dark.css. Новая тема: файл в themes/ + добавить имя сюда и в index.html.

export type Theme = 'light' | 'dark'
/** Предпочтение пользователя: «как в системе» (по умолчанию) или явно светлая / тёмная. */
export type ThemePreference = 'system' | Theme

const STORAGE_KEY = 'mphub.theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

function systemTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
}

/** Сохранённое предпочтение. Нет записи, значение «system» или хранилище недоступно — «как в системе». */
export function themePreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

export function currentTheme(): Theme {
  const attr = document.documentElement.dataset.theme
  if (attr === 'light' || attr === 'dark') return attr
  const preference = themePreference()
  return preference === 'system' ? systemTheme() : preference
}

const listeners = new Set<() => void>()

function notify(): void {
  listeners.forEach((l) => l())
}

function show(theme: Theme): void {
  if (document.documentElement.dataset.theme === theme) return
  document.documentElement.dataset.theme = theme
  notify()
}

/** Пользователь выбрал тему сам: запоминаем выбор, система её больше не меняет. */
export function applyTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // приватный режим: тема действует до закрытия вкладки
  }
  show(theme)
  notify() // сменилось и предпочтение («как в системе» → светлая при светлой системе): меню должно это показать
}

/** Вернуть «как в системе» (забыть ручной выбор) или задать тему явно. */
export function applyPreference(preference: ThemePreference): void {
  if (preference !== 'system') return applyTheme(preference)
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // приватный режим: останется до закрытия вкладки
  }
  show(systemTheme())
  notify()
}

let watching = false

/**
 * Следит за сменой темы в системе (prefers-color-scheme). Пока предпочтение «system», тема меняется вслед за системой
 * сразу, в том числе ночью по расписанию ОС. Ручной выбор не трогается. Безопасно вызывать много раз.
 */
export function watchSystemTheme(): void {
  if (watching || typeof matchMedia !== 'function') return
  watching = true
  const query = matchMedia(DARK_QUERY)
  const follow = () => {
    if (themePreference() === 'system') show(query.matches ? 'dark' : 'light')
  }
  if (typeof query.addEventListener === 'function') query.addEventListener('change', follow)
  else query.addListener(follow) // старые браузеры (Safari до 14)
}

watchSystemTheme()

/** Тема и переключатель: const [theme, toggle] = useTheme(). */
export function useTheme(): [Theme, () => void] {
  const theme = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    currentTheme,
    () => 'light' as Theme,
  )
  return [theme, () => applyTheme(theme === 'dark' ? 'light' : 'dark')]
}

/** Выбранное предпочтение и его смена: const [preference, setPreference] = useThemePreference(). */
export function useThemePreference(): [ThemePreference, (preference: ThemePreference) => void] {
  const preference = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    themePreference,
    () => 'system' as ThemePreference,
  )
  return [preference, applyPreference]
}
