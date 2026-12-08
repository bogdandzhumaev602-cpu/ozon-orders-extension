// Выбор темы (как в шапке MP Hub): «как в системе» (по умолчанию), светлая или тёмная.
import { Menu, type MenuItem } from '@ui'
import { useTheme, useThemePreference, type ThemePreference } from '../theme/theme'

export function ThemeToggle() {
  const [theme] = useTheme()
  const [preference, setPreference] = useThemePreference()
  const option = (value: ThemePreference, label: string, icon: 'monitor' | 'sun' | 'moon'): MenuItem => ({
    label,
    icon,
    hint: preference === value ? 'выбрано' : undefined,
    onSelect: () => setPreference(value),
  })
  const items: MenuItem[] = [
    { type: 'label', label: 'Тема оформления' },
    option('system', 'Как в системе', 'monitor'),
    option('light', 'Светлая', 'sun'),
    option('dark', 'Тёмная', 'moon'),
  ]
  return <Menu label="Тема оформления" icon={theme === 'dark' ? 'moon' : 'sun'} items={items} />
}
