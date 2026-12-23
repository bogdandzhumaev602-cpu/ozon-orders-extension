// Фоновая часть расширения (service worker). По команде окна или страницы расширения читает кабинет seller.ozon.ru из уже
// открытой пользователем вкладки: заказы и расход магазина, список магазинов, товары, начисления, планирование поставок.
// Работа идёт здесь, а не в окне: окно закрывается, как только пользователь щёлкнет мимо, а запись в базу должна дойти до
// конца. Задачи выполняются по одной, в порядке поступления. Своих вкладок расширение не открывает, таймеров нет.
// Вход или проверка «не робот» — остановка с понятным текстом, ничего не обходится. Только чтение кабинета.
import { CABINET_ORIGIN, CabinetClient, LoginRequired } from '../core/cabinet'
import { Cancelled, Refresher, errorText } from '../core/refresh'
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from '../core/settings'
import { CABINET_KEY, DATA_VERSION_KEY, IDLE_JOB, IDLE_STATUS, JOBS_KEY, SETTINGS_KEY, STATUS_KEY, jobKey, type Command, type JobState, type RefreshStatus } from '../core/status'
import { syncFinance, syncGoods, syncShops, syncSupply } from '../core/sync'
import { CabinetTab } from './tab'

let cancelRequested = false
/** Номер последней просьбы дочитать период: выбрали другой период — прежнее чтение останавливается. */
let fillTicket = 0
/** Очередь: следующая задача начинается, когда закончилась предыдущая. */
let chain: Promise<void> = Promise.resolve()
const queued = new Set<string>()

const NO_CABINET = 'Кабинет Ozon не открыт. Откройте seller.ozon.ru в соседней вкладке этого браузера и повторите.'

class NoCabinet extends Error {}

async function settings(): Promise<Settings> {
  const raw = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Partial<Settings> | undefined
  return normalizeSettings(raw ?? DEFAULT_SETTINGS)
}

async function setStatus(patch: Partial<RefreshStatus>): Promise<void> {
  const current = ((await chrome.storage.local.get(STATUS_KEY))[STATUS_KEY] as RefreshStatus | undefined) ?? IDLE_STATUS
  await chrome.storage.local.set({ [STATUS_KEY]: { ...current, ...patch } })
}

async function setJob(key: string, patch: Partial<JobState>): Promise<void> {
  const jobs = ((await chrome.storage.local.get(JOBS_KEY))[JOBS_KEY] as Record<string, JobState> | undefined) ?? {}
  await chrome.storage.local.set({ [JOBS_KEY]: { ...jobs, [key]: { ...IDLE_JOB, ...jobs[key], ...patch } } })
}

async function bumpData(): Promise<void> {
  const version = Number((await chrome.storage.local.get(DATA_VERSION_KEY))[DATA_VERSION_KEY] ?? 0)
  await chrome.storage.local.set({ [DATA_VERSION_KEY]: version + 1 })
}

/** Вкладка кабинета, из которой читать: активная, иначе та, что открывали последней. Адреса видны только у seller.ozon.ru. */
async function cabinetTabId(): Promise<number> {
  // адрес вкладки расширению виден только у seller.ozon.ru; проверка адреса — на случай, если браузер вернёт лишние вкладки
  const tabs = (await chrome.tabs.query({ url: `${CABINET_ORIGIN}/*` })).filter((t) => t.id !== undefined && !t.discarded && Boolean(t.url?.startsWith(CABINET_ORIGIN)))
  if (tabs.length === 0) throw new NoCabinet(NO_CABINET)
  tabs.sort((a, b) => Number(b.active) - Number(a.active) || ((b as { lastAccessed?: number }).lastAccessed ?? 0) - ((a as { lastAccessed?: number }).lastAccessed ?? 0))
  return tabs[0].id!
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Задача в очередь; одинаковая задача, уже стоящая в очереди, не добавляется второй раз. */
function enqueue(key: string, work: () => Promise<void>): void {
  if (queued.has(key)) return
  queued.add(key)
  chain = chain
    .then(async () => {
      // пока идёт работа, фоновая часть не должна засыпать: лёгкий вызов API раз в 20 секунд
      const keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000)
      try {
        await work()
      } finally {
        clearInterval(keepAlive)
        queued.delete(key)
      }
    })
    .catch(() => undefined)
}

async function refresh(tabId: number | undefined, companyId: string, name: string): Promise<void> {
  cancelRequested = false
  await setStatus({ ...IDLE_STATUS, running: true, companyId, startedAt: new Date().toISOString(), text: 'Проверяю кабинет Ozon…' })
  let lastWrite = 0
  try {
    const refresher = new Refresher({
      page: new CabinetTab(tabId ?? (await cabinetTabId())),
      settings: await settings(),
      sleep,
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
    const result = await refresher.run(companyId ? { id: companyId, name: name || `Магазин ${companyId}` } : undefined)
    await setStatus({ running: false, finishedAt: new Date().toISOString(), fraction: 1, outcome: 'ok', result, text: 'Обновлено' })
  } catch (exc) {
    const finishedAt = new Date().toISOString()
    if (exc instanceof Cancelled) await setStatus({ running: false, finishedAt, outcome: 'cancelled', text: 'Отменено: уже прочитанное сохранено.' })
    else if (exc instanceof LoginRequired || exc instanceof NoCabinet) await setStatus({ running: false, finishedAt, outcome: 'login', error: exc.message, text: '' })
    else await setStatus({ running: false, finishedAt, outcome: 'error', error: errorText(exc), text: '' })
  } finally {
    await bumpData()
  }
}

/** Дочитать выбранный период заказов. Прочитанные дни сохраняются по ходу; остановка и смена периода их не теряют. */
async function fill(ticket: number, companyIds: string[], from: string, to: string): Promise<void> {
  if (ticket !== fillTicket) return // пока ждали очереди, выбрали другой период
  cancelRequested = false
  await setStatus({ ...IDLE_STATUS, running: true, kind: 'fill', companyId: companyIds[0] ?? '', startedAt: new Date().toISOString(), text: 'Проверяю кабинет Ozon…' })
  try {
    const refresher = new Refresher({
      page: new CabinetTab(await cabinetTabId()),
      settings: await settings(),
      sleep,
      cancelled: () => cancelRequested || ticket !== fillTicket,
      onCompany: (company) => void setStatus({ companyId: company.id }),
      progress: ({ fraction, text }) => void setStatus({ fraction, text }),
    })
    const result = await refresher.fill(companyIds, from, to, bumpData)
    await setStatus({ running: false, finishedAt: new Date().toISOString(), fraction: 1, outcome: 'ok', result, text: 'Обновлено' })
  } catch (exc) {
    const finishedAt = new Date().toISOString()
    if (exc instanceof Cancelled) await setStatus({ running: false, finishedAt, outcome: ticket === fillTicket ? 'cancelled' : '', text: '' })
    else if (exc instanceof LoginRequired || exc instanceof NoCabinet) await setStatus({ running: false, finishedAt, outcome: 'login', error: exc.message, text: '' })
    else await setStatus({ running: false, finishedAt, outcome: 'error', error: errorText(exc), text: '' })
  } finally {
    await bumpData()
  }
}

/** Загрузка раздела: общий порядок (вкладка, проверка страницы, работа, итог в «jobs»). Пока идёт — на экране только
 *  «Считаем…» (что именно читается, не показывается). */
async function sync(key: string, _startText: string, work: (client: CabinetClient, say: (text: string) => void) => Promise<string>): Promise<void> {
  await setJob(key, { running: true, text: 'Считаем…', outcome: '', error: '' })
  try {
    const { pauseMin, pauseMax } = await settings()
    const client = new CabinetClient(new CabinetTab(await cabinetTabId()), () => sleep((pauseMin + Math.random() * Math.max(0, pauseMax - pauseMin)) * 1000))
    await client.checkPage()
    const done = await work(client, () => {})
    await setJob(key, { running: false, text: done, outcome: 'ok', error: '', finishedAt: new Date().toISOString() })
  } catch (exc) {
    const finishedAt = new Date().toISOString()
    if (exc instanceof NoCabinet) await setJob(key, { running: false, text: '', outcome: 'no-cabinet', error: exc.message, finishedAt })
    else if (exc instanceof LoginRequired) await setJob(key, { running: false, text: '', outcome: 'login', error: exc.message, finishedAt })
    else await setJob(key, { running: false, text: '', outcome: 'error', error: errorText(exc), finishedAt })
  } finally {
    await bumpData()
  }
}

// Сюда фоновая часть попадает только при свежем запуске: «идёт обновление» из хранилища — прерванное прошлое.
void (async () => {
  const stored = await chrome.storage.local.get([STATUS_KEY, JOBS_KEY])
  const status = stored[STATUS_KEY] as RefreshStatus | undefined
  if (status?.running) await setStatus({ running: false, outcome: 'interrupted', text: 'Прошлое обновление прервалось (браузер выгрузил расширение). Уже прочитанное сохранено.' })
  const jobs = (stored[JOBS_KEY] as Record<string, JobState> | undefined) ?? {}
  const stuck = Object.entries(jobs).filter(([, job]) => job.running)
  if (stuck.length) await chrome.storage.local.set({ [JOBS_KEY]: { ...jobs, ...Object.fromEntries(stuck.map(([key, job]) => [key, { ...job, running: false, outcome: 'error', error: 'Загрузка прервалась: браузер выгрузил расширение. Повторите.' }])) } })
  // метки на значке нет (прежняя метка тестовой сборки стирается)
  void chrome.action.setBadgeText({ text: '' })
})()

chrome.runtime.onMessage.addListener((message: Command, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false
  if (message.type === 'refresh') {
    enqueue(`refresh:${message.companyId}`, () => refresh(message.tabId, message.companyId, message.name))
    reply({ ok: true })
  } else if (message.type === 'fill') {
    const ticket = ++fillTicket
    enqueue(`fill:${ticket}`, () => fill(ticket, message.companyIds, message.from, message.to))
    reply({ ok: true })
  } else if (message.type === 'cancel') {
    cancelRequested = true
    reply({ ok: true })
  } else if (message.type === 'sync') {
    if (message.what === 'shops') {
      const key = jobKey('shops')
      enqueue(key, () =>
        sync(key, 'Смотрю магазины в кабинете…', async (client) => {
          const found = await syncShops(client)
          await chrome.storage.local.set({ [CABINET_KEY]: { current: found.current, checkedAt: new Date().toISOString() } })
          return `Магазинов: ${found.count}`
        }),
      )
    } else if (message.what === 'goods') {
      const key = jobKey('goods', message.companyId)
      enqueue(key, () => sync(key, 'Читаю список товаров…', async (client) => `Товаров: ${await syncGoods(client, message.companyId)}`))
    } else if (message.what === 'finance') {
      const key = jobKey('finance', message.companyId)
      enqueue(key, () => sync(key, 'Читаю начисления…', async (client, say) => `Начислений: ${await syncFinance(client, message.companyId, message.months, (text) => say(`Читаю ${text}…`))}`))
    } else if (message.what === 'supply') {
      const key = jobKey('supply', message.companyId)
      enqueue(key, () => sync(key, 'Читаю заказы и остатки по кластерам…', (client, say) => syncSupply(client, message.companyId, { from: message.from, to: message.to, fbs: message.fbs, force: message.force }, (text) => say(`Читаю ${text}…`))))
    }
    reply({ ok: true })
  }
  return false
})
