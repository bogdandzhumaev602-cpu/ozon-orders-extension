import { flushSync } from 'react-dom'

// Плавная смена страницы и вкладки: короткое растворение встроенными переходами браузера (View Transitions API).
// Нет API (старый браузер, тесты в jsdom) или включено «уменьшить движение» — обновление применяется сразу, как обычно.

/** Страница дольше этого не ждёт, пока обновление дойдёт до экрана: переход всё равно запускается. */
const SETTLE_LIMIT = 250

interface ViewTransitionDocument {
  startViewTransition?: (update: () => Promise<void> | void) => { finished: Promise<void> }
}

function canAnimate(): boolean {
  if (typeof document === 'undefined') return false
  if (typeof (document as ViewTransitionDocument).startViewTransition !== 'function') return false
  return !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
}

/**
 * Ждёт, пока обновление страницы реально изменит разметку: состояние применяется сразу (flushSync), а переход маршрута
 * React откладывает, поэтому следим за изменением разметки, но не дольше SETTLE_LIMIT.
 */
function applyAndSettle(update: () => void): Promise<void> {
  return new Promise((resolve) => {
    let finished = false
    const done = () => {
      if (finished) return
      finished = true
      observer.disconnect()
      window.clearTimeout(timer)
      window.setTimeout(resolve, 0)
    }
    const observer = new MutationObserver(done)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true })
    const timer = window.setTimeout(done, SETTLE_LIMIT)
    try {
      flushSync(update)
    } catch {
      update() // flushSync нельзя звать из обработчика отрисовки; тогда просто применяем
    }
  })
}

/**
 * Выполняет смену экрана (переход по ссылке, выбор вкладки) с растворением. Без поддержки браузера или при
 * «уменьшить движение» просто вызывает `update`.
 */
export function withViewTransition(update: () => void): void {
  if (!canAnimate()) {
    update()
    return
  }
  const root = document.documentElement
  root.dataset.viewTransition = ''
  const transition = (document as ViewTransitionDocument).startViewTransition!(() => applyAndSettle(update))
  const clear = () => {
    delete root.dataset.viewTransition
  }
  void transition.finished.then(clear, clear)
}
