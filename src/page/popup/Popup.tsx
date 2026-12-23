// Окно расширения (по нажатию на значок): цифры магазина, открытого сейчас в кабинете seller.ozon.ru. Оформление своё,
// неброское (не из MP Hub): короткий список «показатель — значение», мелкий шрифт браузера, серые тона, светлая или тёмная
// тема как у браузера. Окно показывает уже собранное сразу, а если данным больше N минут (настройка), само просит
// фоновую часть обновить магазин из этой же вкладки кабинета. «Подробнее» — графики, артикулы и отправления на отдельной
// странице расширения. В кабинете ничего не меняется.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CABINET_ORIGIN, CABINET_URL } from '../../core/cabinet'
import { currentOf, readCompanies } from '../../core/pagefns'
import { getShopOverview } from '../../core/queries'
import { dayLabel, drrHint, drrOf, formatDrr, formatSpp, limitComparison, money, moneyKop, pieces, spanLabel, sppOf, view, type Cancels } from '../calc'
import { command, useQuery, useSettings, useStatus } from '../data'
import { periodOf, type PeriodId } from '../state'

type Company = { id: string; name: string }
type Found = { state: 'loading' } | { state: 'no-cabinet' } | { state: 'no-company'; tabId: number } | { state: 'ok'; tabId: number; company: Company }

const KEY = 'orders_drr.popup'
const PERIODS: { value: PeriodId; label: string }[] = [
  { value: 'now', label: 'Сейчас' },
  { value: 'yesterday', label: 'Вчера' },
  { value: 'week', label: '7 дней' },
]

function loadChoice(): { period: PeriodId; cancels: Cancels } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { period?: PeriodId; cancels?: Cancels }
    return { period: PERIODS.some((p) => p.value === raw.period) ? (raw.period as PeriodId) : 'now', cancels: raw.cancels === 'without' ? 'without' : 'with' }
  } catch {
    return { period: 'now', cancels: 'with' }
  }
}

/** Какой магазин открыт в активной вкладке (если это кабинет). Адрес вкладки расширение видит только у seller.ozon.ru. */
async function findCompany(): Promise<Found> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !tab.url?.startsWith(CABINET_ORIGIN)) return { state: 'no-cabinet' }
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: readCompanies })
    const company = currentOf(res?.result)
    return company ? { state: 'ok', tabId: tab.id, company } : { state: 'no-company', tabId: tab.id }
  } catch {
    return { state: 'no-company', tabId: tab.id }
  }
}

const openPage = (hash = '') => void chrome.tabs.create({ url: chrome.runtime.getURL(`app.html${hash}`) })
const moscowTime = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' })

function Line({ label, value, note, tone, strong }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'positive' | 'negative' | 'neutral'; strong?: boolean }) {
  return (
    <div className="row">
      <span className="row__label">{label}</span>
      <span className={strong ? 'row__value row__value--strong' : 'row__value'}>{value}</span>
      <span className={`row__note${tone ? ` row__note--${tone}` : ''}`}>{note}</span>
    </div>
  )
}

export function Popup() {
  const [found, setFound] = useState<Found>({ state: 'loading' })
  const [choice, setChoice] = useState(loadChoice)
  const status = useStatus()
  const settings = useSettings()
  const asked = useRef(false)
  const look = () => {
    setFound({ state: 'loading' })
    void findCompany().then(setFound)
  }
  useEffect(() => {
    void findCompany().then(setFound)
  }, [])
  const update = (patch: Partial<typeof choice>) => {
    const next = { ...choice, ...patch }
    setChoice(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      // не запомнилось — не страшно
    }
  }
  const company = found.state === 'ok' ? found.company : null
  // день периода считается от последнего сбора магазина: сначала читаем «Сейчас», из него берём день
  const now = useQuery(`popup-now|${company?.id ?? ''}`, () => getShopOverview(company!.id), Boolean(company))
  const snapshot = now.data?.snapshot
  const period = snapshot && choice.period !== 'now' ? periodOf({ period: choice.period, day: '', from: '', to: '' }, snapshot.day) : null
  const other = useQuery(`popup|${company?.id ?? ''}|${period?.from}|${period?.to}`, () => getShopOverview(company!.id, period!), Boolean(company && period))
  const data = choice.period === 'now' ? now.data : other.data
  const card = data?.shops[0]
  const mine = company !== null && status.kind !== 'fill' && status.companyId === company.id
  const running = status.running

  const refresh = () => {
    if (found.state !== 'ok' || running) return
    void command({ type: 'refresh', tabId: found.tabId, companyId: found.company.id, name: found.company.name })
  }

  // Открыли окно, а данным больше N минут (или их нет) — обновляем сами, один раз за открытие окна.
  useEffect(() => {
    if (asked.current || found.state !== 'ok' || now.isLoading || now.error || running || settings.staleMinutes <= 0) return
    const updated = now.data?.shops[0]?.updated_at
    if (updated && Date.now() - Date.parse(updated) < settings.staleMinutes * 60_000) return
    asked.current = true
    refresh()
  })

  if (found.state === 'loading') return <p className="muted">Смотрю открытую вкладку…</p>
  if (found.state === 'no-cabinet') {
    return (
      <div className="stack">
        <p>Откройте кабинет Ozon — окно покажет заказы, расход и ДРР открытого там магазина.</p>
        <div className="foot">
          <button type="button" className="link" onClick={() => void chrome.tabs.create({ url: CABINET_URL })}>
            Открыть кабинет
          </button>
          <button type="button" className="link link--muted" onClick={() => openPage()}>
            Открыть Хаб
          </button>
        </div>
      </div>
    )
  }
  if (found.state === 'no-company') {
    return (
      <div className="stack">
        <p className="warn">Не вижу открытый магазин: войдите в кабинет Ozon (пароль и проверки — только вы сами) или дождитесь загрузки страницы и нажмите «Проверить снова».</p>
        <div className="foot">
          <button type="button" className="link" onClick={look}>
            Проверить снова
          </button>
          <button type="button" className="link link--muted" onClick={() => openPage()}>
            Открыть Хаб
          </button>
        </div>
      </div>
    )
  }

  const v = card ? view(card.totals, choice.cancels) : null
  const compared = card && data && v ? limitComparison(v.limit, card.prev, choice.cancels, card.compare, data.previous) : null
  const drr = card ? drrOf(card.spend, card.totals, choice.cancels) : null
  const drrNote = card ? drrHint(card.spend) : ''
  const when = card?.refreshed && snapshot ? `${dayLabel(snapshot.day)}, ${moscowTime.format(new Date(snapshot.at))} МСК` : 'ещё не обновлялось'

  return (
    <div className="stack">
      {running && mine ? <div className="progress" style={{ ['--p' as string]: String(status.fraction) }} /> : null}
      <header className="head">
        <div className="head__title">
          <span className="name">{found.company.name}</span>
          <span className="muted small">{running && mine ? status.text || 'обновляю…' : `данные на ${when}`}</span>
        </div>
        {running && mine ? (
          <button type="button" className="icon" title="Остановить обновление" onClick={() => void command({ type: 'cancel' })}>
            ✕
          </button>
        ) : (
          <button type="button" className="icon" title="Обновить из кабинета" disabled={running} onClick={refresh}>
            ↻
          </button>
        )}
      </header>

      <div className="bar">
        <div className="tabs" role="tablist" aria-label="Период">
          {PERIODS.map((p) => (
            <button key={p.value} type="button" role="tab" aria-selected={choice.period === p.value} className={choice.period === p.value ? 'tab tab--on' : 'tab'} onClick={() => update({ period: p.value })}>
              {p.label}
            </button>
          ))}
          {period ? <span className="muted small">{spanLabel(period.from, period.to)}</span> : null}
        </div>
        <label className="check" title="Без отмен — убрать отменённые отправления; с отменами — как на главной Ozon">
          <input type="checkbox" checked={choice.cancels === 'without'} onChange={(e) => update({ cancels: e.target.checked ? 'without' : 'with' })} />
          без отмен
        </label>
      </div>

      {!running && mine && (status.outcome === 'login' || status.outcome === 'error') ? <p className="warn">{status.error}</p> : null}
      {!running && mine && status.outcome === 'ok' && status.result?.warnings.length ? <p className="warn">{status.result.warnings.join(' ')}</p> : null}
      {now.error ? <p className="warn">{now.error.message}</p> : null}

      {card?.refreshed && v ? (
        <div className="rows">
          <Line label="По предельной" value={money(v.limit)} strong note={compared?.delta ?? compared?.hint} tone={compared?.delta ? compared.tone : undefined} />
          <Line label="По реализации" value={money(v.sold)} />
          <Line label="СПП" value={formatSpp(sppOf(v.limit, v.sold))} />
          <Line label="Заказано" value={`${pieces(v.qty)} шт`} note={v.cancelledQty ? `отмен ${pieces(v.cancelledQty)}` : undefined} />
          <Line label="Реклама" value={moneyKop(card.spend.kop)} note={card.spend.note || undefined} />
          <Line label="ДРР" value={formatDrr(drr)} note={drrNote === 'расход / предельная' ? undefined : drrNote} />
        </div>
      ) : (
        <p className="muted">{now.isLoading ? 'Читаю…' : running ? 'Забираю заказы из кабинета…' : 'Данных по этому магазину пока нет — нажмите ↻.'}</p>
      )}

      <div className="foot">
        <button type="button" className="link" disabled={!card?.refreshed} onClick={() => openPage(`#section=orders&shop=${encodeURIComponent(found.company.id)}`)}>
          Подробнее
        </button>
        <button type="button" className="link link--muted" onClick={() => openPage(`#section=finance&shop=${encodeURIComponent(found.company.id)}`)}>
          Финотчёт
        </button>
        <button type="button" className="link link--muted" onClick={() => openPage(`#section=supply&shop=${encodeURIComponent(found.company.id)}`)}>
          Расчёт поставки
        </button>
      </div>
    </div>
  )
}
