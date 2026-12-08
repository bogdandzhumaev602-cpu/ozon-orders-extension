// Стенд для разработчика (не входит в сборку расширения): окно и страница расширения в обычном браузере с подменой chrome.*
// и выдуманными данными двух магазинов. Запуск: npx vite; /dev/preview.html — страница «Подробнее»,
// /dev/preview.html?popup — окно расширения (как будто открыт кабинет магазина «Север»). Настоящий Ozon здесь не используется.
type Listener = (changes: Record<string, { newValue: unknown }>, area: string) => void
const memory: Record<string, unknown> = {}
const listeners: Listener[] = []
const fakeChrome = {
  storage: {
    local: {
      get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in memory).map((k) => [k, memory[k]])),
      set: async (values: Record<string, unknown>) => {
        Object.assign(memory, values)
        listeners.forEach((l) => l(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { newValue: v }])), 'local'))
      },
    },
    onChanged: { addListener: (l: Listener) => listeners.push(l) },
  },
  runtime: {
    sendMessage: async (m: { type: string }) => {
      if (m.type === 'refresh') {
        await fakeChrome.storage.local.set({ status: { running: true, companyId: '100', fraction: 0.4, text: 'Север: FBO, страница 1', outcome: '' } })
        setTimeout(() => void fakeChrome.storage.local.set({ status: { running: false, companyId: '100', fraction: 1, text: 'Обновлено', outcome: 'ok', result: { shops: [], failed: [], warnings: [], updated: 1, total: 1 } } }), 1500)
      }
      return { ok: true }
    },
  },
  tabs: {
    create: async () => undefined,
    query: async () => [{ id: 1, url: 'https://seller.ozon.ru/app/dashboard/main' }],
  },
  scripting: { executeScript: async () => [{ result: { id: '100', name: 'Север' } }] },
}
;(globalThis as unknown as { chrome: unknown }).chrome = fakeChrome

async function seed() {
  const db = await import('../../core/db')
  const { mskToday, shiftDay, mskMoment } = await import('../../core/dates')
  if ((await db.listShops()).length) return
  await db.ensureShop({ id: '100', name: 'Север' })
  await db.ensureShop({ id: '200', name: 'Юг' })
  const today = mskToday()
  let n = 1
  for (const [company, scale] of [['100', 1], ['200', 0.6]] as const) {
    const spend: Record<string, number> = {}
    for (let d = 13; d >= 0; d--) {
      const day = shiftDay(today, -d)
      const rows = []
      const count = Math.round((20 + ((d * 7) % 9)) * scale)
      for (let i = 0; i < count; i++) {
        const price = 90000 + ((i * 3713) % 120000)
        const qty = 1 + (i % 3 === 0 ? 1 : 0)
        const at = new Date(mskMoment(day, 8 + (i % 14), (i * 7) % 60)).toISOString()
        rows.push({
          scheme: (i % 5 === 0 ? 'fbs' : 'fbo') as 'fbo' | 'fbs',
          posting_number: `${4000 + n}-${n % 9}`,
          order_number: String(4000 + n++),
          status: i % 11 === 0 ? 'cancelled' : d > 3 ? 'delivered' : 'delivering',
          order_created_at: at,
          in_process_at: at,
          order_day: day,
          cluster_from: 'Москва',
          cluster_to: i % 13 === 0 ? 'Беларусь' : 'Казань',
          buyer_currency: '',
          sku: String(1000 + (i % 7)),
          offer_id: `ART-${(i % 7) + 1}`,
          qty,
          price_limit_kop: price,
          price_sold_kop: Math.round(price * 0.78),
          amount_limit_kop: price * qty,
          amount_sold_kop: Math.round(price * 0.78) * qty,
        })
      }
      await db.replacePostings(company, rows, [])
      spend[day] = Math.round(count * 15000 * (1 + (d % 3) / 10))
    }
    await db.putSpend(company, spend)
    const run = await db.startRun(company, shiftDay(today, -13), today)
    await db.finishRun(run, { ok: true, rows: 100, pages: 1, error: '', schemes: ['fbo', 'fbs'] })
  }
}

void seed().then(() => (location.search.includes('popup') ? import('../popup/main') : import('../main')))
