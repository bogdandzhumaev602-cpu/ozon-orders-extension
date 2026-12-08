// Настройки расширения (по мотивам backend/settings.py). Хранятся в chrome.storage.local, только на этом компьютере.

export interface Settings {
  /** За сколько последних дней заказы перечитываются при обновлении (2 = сегодня и вчера). Первое обновление нового
   * дня всегда перечитывает 7 дней: так подтягиваются отмены задним числом. */
  windowDays: number
  /** Окно расширения само обновляет открытый магазин, если данным больше стольких минут; 0 — только по кнопке. */
  staleMinutes: number
  /** Случайная пауза между запросами к кабинету, секунды. */
  pauseMin: number
  pauseMax: number
}

export const DEFAULT_SETTINGS: Settings = { windowDays: 2, staleMinutes: 10, pauseMin: 0.3, pauseMax: 0.6 }
/** Версия настроек: паузы, сохранённые до 0.2.2 (тогда по умолчанию было 1–2 с), не переносятся — берутся новые. */
export const SETTINGS_VERSION = 2

const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
  const n = Number(value)
  return value !== undefined && value !== null && value !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** Значения из хранилища -> проверенные настройки (неизвестное и неверное — по умолчанию). */
export function normalizeSettings(raw: (Partial<Settings> & { v?: number }) | undefined): Settings {
  const d = DEFAULT_SETTINGS
  const fresh = raw?.v === SETTINGS_VERSION
  const pauseMin = fresh ? clamp(raw?.pauseMin, 0, 60, d.pauseMin) : d.pauseMin
  return {
    windowDays: Math.round(clamp(raw?.windowDays, 1, 90, d.windowDays)),
    staleMinutes: Math.round(clamp(raw?.staleMinutes, 0, 1440, d.staleMinutes)),
    pauseMin,
    pauseMax: Math.max(pauseMin, fresh ? clamp(raw?.pauseMax, 0, 120, d.pauseMax) : d.pauseMax),
  }
}
