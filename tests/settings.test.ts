// Настройки: новые паузы по умолчанию; паузы, сохранённые старой версией (1–2 с), не переносятся.
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SETTINGS_VERSION, normalizeSettings } from '../src/core/settings'

describe('настройки', () => {
  it('по умолчанию пауза 0,3–0,6 с', () => {
    expect(normalizeSettings(undefined)).toMatchObject({ pauseMin: 0.3, pauseMax: 0.6 })
  })
  it('паузы из старой версии заменяются новыми, остальное сохраняется', () => {
    expect(normalizeSettings({ windowDays: 5, pauseMin: 1, pauseMax: 2 })).toEqual({ ...DEFAULT_SETTINGS, windowDays: 5 })
  })
  it('паузы, сохранённые новой версией, остаются', () => {
    expect(normalizeSettings({ pauseMin: 2, pauseMax: 1, v: SETTINGS_VERSION })).toMatchObject({ pauseMin: 2, pauseMax: 2 })
  })
})
