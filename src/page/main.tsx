// Страница расширения «Заказы и ДРР»: открывается по значку расширения в отдельной вкладке.
import { ToastProvider } from '@ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { currentTheme } from '../theme/theme'
import '../theme/fonts.css'
import '../theme/tokens.css'
import '../theme/themes/dark.css'
import '../styles/index.css'
import { App } from './App'

// Тема до первой отрисовки (в MP Hub это делал встроенный скрипт страницы; в расширении встроенные скрипты запрещены).
document.documentElement.dataset.theme = currentTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <main className="page">
        <App />
      </main>
    </ToastProvider>
  </StrictMode>,
)
