// Фоновая часть расширения (service worker). Обновляет магазин, открытый во вкладке кабинета seller.ozon.ru, по команде
// окна расширения (кнопка «Обновить» или открытие окна с устаревшими данными). Обновление идёт здесь, а не в окне: окно
// закрывается, как только пользователь щёлкнет мимо, а запись в базу должна дойти до конца.
// Своих вкладок расширение не открывает, таймеров нет. Вход или проверка «не робот» — остановка с понятным текстом,
// ничего не обходится. Только чтение кабинета.
import { LoginRequired } from '../core/cabinet'
import { Cancelled, Refresher, errorText } from '../core/refresh'
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from '../core/settings'
import { DATA_VERSION_KEY, IDLE_STATUS, SETTINGS_KEY, STATUS_KEY, type Command, type RefreshStatus } from '../core/status'
import { CabinetTab } from './tab'

let running = false
let cancelRequested = false

async function settings(): Promise<Settings> {
  const raw = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Partial<Settings> | undefined
  return normalizeSettings(raw ?? DEFAULT_SETTINGS)
}

async function setStatus(patch: Partial<RefreshStatus>): Promise<void> {
  const current = ((await chrome.storage.local.get(STATUS_KEY))[STATUS_KEY] as RefreshStatus | undefined) ?? IDLE_STATUS
  await chrome.storage.local.set({ [STATUS_KEY]: { ...current, ...patch } })
}

async function bumpData(): Promise<void> {
  const version = Number((await chrome.storage.local.get(DATA_VERSION_KEY))[DATA_VERSION_KEY] ?? 0)
  await chrome.storage.local.set({ [DATA_VERSION_KEY]: version + 1 })
}

async function refresh(tabId: number, companyId: string): Promise<void> {
  if (running) return
  running = true
  cancelRequested = false
  // пока идёт обновление, фоновая часть не должна засыпать: лёгкий вызов API раз в 20 секунд
  const keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000)
  await setStatus({ ...IDLE_STATUS, running: true, companyId, startedAt: new Date().toISOString(), text: 'Проверяю кабинет Ozon…' })
  let lastWrite = 0
  try {
    const refresher = new Refresher({
      page: new CabinetTab(tabId),
      settings: await settings(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      cancelled: () => cancelRequested,
      onCompany: (company) => void setStatus({ companyId: company.id }),
      progress: ({ fraction, text }) => {
        void setStatus({ fraction, text })
        if (Date.now() - lastWrite > 1500) {
          lastWrite = Date.now()
          void bumpData()
        }
      },
    })
    const result = await refresher.run()
    await setStatus({ running: false, finishedAt: new Date().toISOString(), fraction: 1, outcome: 'ok', result, text: 'Обновлено' })
  } catch (exc) {
    const finishedAt = new Date().toISOString()
    if (exc instanceof Cancelled) await setStatus({ running: false, finishedAt, outcome: 'cancelled', text: 'Отменено: уже прочитанное сохранено.' })
    else if (exc instanceof LoginRequired) await setStatus({ running: false, finishedAt, outcome: 'login', error: exc.message, text: '' })
    else await setStatus({ running: false, finishedAt, outcome: 'error', error: errorText(exc), text: '' })
  } finally {
    clearInterval(keepAlive)
    running = false
    await bumpData()
  }
}

// Сюда фоновая часть попадает только при свежем запуске: «идёт обновление» из хранилища — прерванное прошлое.
void (async () => {
  const status = (await chrome.storage.local.get(STATUS_KEY))[STATUS_KEY] as RefreshStatus | undefined
  if (status?.running && !running) await setStatus({ running: false, outcome: 'interrupted', text: 'Прошлое обновление прервалось (браузер выгрузил расширение). Уже прочитанное сохранено.' })
})()

chrome.runtime.onMessage.addListener((message: Command, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false
  if (message.type === 'refresh') {
    void refresh(message.tabId, message.companyId)
    reply({ ok: true })
  } else if (message.type === 'cancel') {
    cancelRequested = true
    reply({ ok: true })
  }
  return false
})
