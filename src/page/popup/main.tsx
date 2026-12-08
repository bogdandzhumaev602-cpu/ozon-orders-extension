// Окно расширения по нажатию на значок. Своё лёгкое оформление (popup.css), без набора элементов MP Hub.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './popup.css'
import { Popup } from './Popup'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main className="popup">
      <Popup />
    </main>
  </StrictMode>,
)
