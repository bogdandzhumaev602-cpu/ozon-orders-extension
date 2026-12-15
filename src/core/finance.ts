// Финотчёт магазина: налог магазина, месяцы периода и то, что показывает экран. Сам расчёт — pnl.ts (перенос финотчёта
// MP Hub один в один), данные — «Отчёт по начислениям» из кабинета по месяцам (sync.ts). Здесь итог расчёта переводится
// в копейки для экрана; Excel строится из самого расчёта (pnlReport.ts).
import { CABINET_KEY, RECALC_SECTION, orderedSections, type PnlReport, type PnlTax } from './pnl'

/** Версия хранения месяцев начислений: 3 — строки «Отчёта по начислениям» (с предельной ценой). Старое перечитывается. */
export const FIN_PARSER = 3

// ---------- налог ----------

export interface TaxProfile {
  /** УСН или общая система. */
  system: 'usn' | 'osno'
  /** База УСН: доходы или доходы минус расходы. */
  base: 'income' | 'income_minus_expense'
  /** Ставка налога, проценты (6 = 6 %). */
  rate: number
  /** Ставка НДС, проценты; 0 — без НДС. */
  vat: number
  /** НДС с вычетом входящего (общая ставка) или без вычета (5 и 7 %). */
  vatDeduction: boolean
}

export const DEFAULT_TAX: TaxProfile = { system: 'usn', base: 'income', rate: 6, vat: 0, vatDeduction: false }

export function normalizeTax(raw: Partial<TaxProfile> | null | undefined): TaxProfile {
  const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100 ? Number(v) : fallback)
  return {
    system: raw?.system === 'osno' ? 'osno' : 'usn',
    base: raw?.base === 'income_minus_expense' ? 'income_minus_expense' : 'income',
    rate: num(raw?.rate, DEFAULT_TAX.rate),
    vat: num(raw?.vat, 0),
    vatDeduction: Boolean(raw?.vatDeduction),
  }
}

/** Налог магазина в виде MP Hub: ставки долями. */
export const pnlTax = (tax: TaxProfile): PnlTax => ({ system: tax.system, base: tax.base, rate: tax.rate / 100, vat: tax.vat / 100, vat_deduction: tax.vatDeduction })

// ---------- что показывает экран (копейки) ----------

export interface FinLine {
  id: string
  label: string
  kop: number
  /** Сколько строк отчёта вошло. */
  n: number
}

export interface FinSection {
  id: string
  title: string
  kop: number
  lines: FinLine[]
}

export interface SkuPnl {
  sku: string
  offer_id: string
  name: string
  /** Себестоимость единицы, копейки; null — не задана. */
  cost_kop: number | null
  sold: number
  returned: number
  revenue: number
  /** Возвраты (расход, положительное число). */
  returns: number
  net: number
  cogs: number
  marketing: number
  commission: number
  acquiring: number
  logistics: number
  /** Свои статьи расходов словаря («Дополнительные механики»). */
  extra: number
  other: number
  /** Доля «Пересчёта стоимости услуг» (плюс — уменьшила расходы); прибыль уже с ней. */
  recalc: number
  /** Прибыль до налога. */
  margin: number
  /** Маржинальность и ДРР — от выручки по предельной цене, если она есть, иначе от выручки без возвратов (как в MP Hub). */
  margin_pct: number | null
  drr: number | null
}

/** Одна пара «группа услуг + тип начисления» за период. */
export interface FinAccrual {
  group: string
  type: string
  /** Статья словаря; null — не опознано. */
  section: string | null
  sectionTitle: string
  label: string
  kop: number
  n: number
}

export interface FinTotals {
  revenue: number
  returns: number
  net: number
  commission: number
  acquiring: number
  marketing: number
  logistics: number
  extra: number
  other: number
  unknown_income: number
  unknown_expense: number
  /** Все расходы маркетплейса (вместе с возвратами), за вычетом пересчёта стоимости услуг. */
  expenses: number
  /** «Пересчёт стоимости услуг» отдельной строкой (плюс — Ozon вернул часть стоимости услуг): уменьшает расходы. */
  recalc: number
  /** Как в закрывающих документах (пересчёт разложен по статьям): реклама и расходы Ozon без рекламы, копейки. */
  closing: { marketing: number; ozon: number; realization: number }
  cogs: number
  /** Баллы за скидки в выручке (в налоговую базу «доходы» не входят). */
  points: number
  tax_base: number
  tax: number
  /** Налог взят минимальным: 1 % дохода на УСН «доходы минус расходы». */
  tax_min: boolean
  vat: number
  margin: number
  /** Выручка по предельной цене (0 — в отчёте её нет) и база процентов: она или выручка без возвратов. */
  limit_revenue: number
  pct_base: number
  margin_pct: number | null
  drr: number | null
  sold: number
  returned: number
  /** Штуки в себестоимости: проданные минус возвращённые. */
  cogs_qty: number
  /** Сумма всех начислений периода (сверка с «Итого» кабинета). */
  check: number
}

export interface Pnl {
  totals: FinTotals
  sections: FinSection[]
  skus: SkuPnl[]
  /** Начисления без товара (реклама за клик, кросс-докинг, штрафы). */
  cabinet: SkuPnl | null
  accruals: FinAccrual[]
  /** Начисления, которых нет в словаре статей. */
  unknown: FinAccrual[]
  /** Проданные товары без себестоимости. */
  missingCosts: { sku: string; offer_id: string; name: string; sold: number }[]
  /** Расчёт неполный (часть доходов не опознана или нет проданных штук) — текст для экрана. */
  incomplete: string | null
}

const kop = (rub: number): number => Math.round(rub * 100)
const ratio = (a: number, b: number): number | null => (b ? a / b : null)
/** «КОМИССИЯ МАРКЕТПЛЕЙСА» -> «Комиссия маркетплейса». */
export const sentence = (title: string): string => (title ? title.charAt(0).toUpperCase() + title.slice(1).toLowerCase() : title)

/** Итог расчёта для экрана. costKop — себестоимость единицы в копейках по артикулу и SKU (null — не задана). */
export function financeView(report: PnlReport, costKop: (article: string, sku: string) => number | null): Pnl {
  const { totals: t, table, cfg, charges } = report
  const sections = orderedSections(cfg.sections)
  const subTitle = new Map<string, [string, string]>()
  for (const [id, sec] of sections) for (const [subId, sub] of Object.entries(sec.subcategories)) subTitle.set(subId, [id, sub.label])
  const subCount = new Map<string, number>()
  for (const p of report.pairs) if (p.sub) subCount.set(p.sub, (subCount.get(p.sub) ?? 0) + p.count)
  const sumSub = (subId: string): number => [...charges.values()].reduce((n, d) => n + (d.subs.get(subId) ?? 0), 0)
  const view: FinSection[] = sections.map(([id, sec]) => {
    const lines = Object.entries(sec.subcategories)
      .map(([subId, sub]) => ({ id: subId, label: sub.label, kop: kop(sumSub(subId)), n: subCount.get(subId) ?? 0 }))
      .filter((l) => l.kop !== 0)
    return { id, title: sentence(sec.title), kop: kop(t.section_sums[id] ?? 0), lines }
  })
  const known = new Set(['commission', 'acquiring', 'logistics', 'other'])
  const skuView = (row: (typeof table.rows)[number]): SkuPnl => {
    const base = row.limit_rev || row.net
    const extra = Object.entries(row.sec).reduce((n, [id, v]) => (known.has(id) ? n : n + v), 0)
    return {
      sku: row.sku,
      offer_id: row.article,
      name: row.name,
      cost_kop: costKop(row.article, row.sku),
      sold: row.qty,
      returned: row.ret_qty,
      revenue: kop(row.rev),
      returns: kop(row.ret),
      net: kop(row.net),
      cogs: kop(row.cogs),
      marketing: kop(row.mkt),
      commission: kop(row.sec.commission ?? 0),
      acquiring: kop(row.sec.acquiring ?? 0),
      logistics: kop(row.sec.logistics ?? 0),
      extra: kop(extra),
      other: kop(row.sec.other ?? 0),
      recalc: kop(row.recalc ?? 0),
      margin: kop(row.margin),
      margin_pct: ratio(row.margin, base),
      drr: ratio(row.mkt, base),
    }
  }
  const skus = table.rows.map(skuView)
  let cabinet: SkuPnl | null = null
  if (charges.has(CABINET_KEY)) {
    const extras = Object.entries(table.cab_extra)
    const cabExtra = extras.reduce((n, [id, v]) => (known.has(id) ? n : n + v), 0)
    const all = table.cab_ret + table.cab_mkt + extras.reduce((n, [, v]) => n + v, 0)
    cabinet = {
      sku: '',
      offer_id: '',
      name: 'Общие расходы магазина (без товара)',
      cost_kop: null,
      sold: 0,
      returned: 0,
      revenue: 0,
      returns: kop(table.cab_ret),
      net: kop(-table.cab_ret),
      cogs: 0,
      marketing: kop(table.cab_mkt),
      commission: kop(table.cab_extra.commission ?? 0),
      acquiring: kop(table.cab_extra.acquiring ?? 0),
      logistics: kop(table.cab_extra.logistics ?? 0),
      extra: kop(cabExtra),
      other: kop(table.cab_extra.other ?? 0),
      recalc: kop(table.cab_recalc ?? 0),
      margin: kop(-all + (table.cab_recalc ?? 0)),
      margin_pct: null,
      drr: null,
    }
  }
  const accruals: FinAccrual[] = report.pairs
    .map((p): FinAccrual => {
      if (p.section === RECALC_SECTION) return { group: p.group, type: p.type, section: RECALC_SECTION, sectionTitle: 'Пересчёт стоимости услуг', label: 'отдельной строкой: уменьшает расходы маркетплейса', kop: kop(p.amount), n: p.count }
      const found = p.sub ? subTitle.get(p.sub) : undefined
      const section = p.sub ? (found?.[0] ?? p.section) : null
      return {
        group: p.group,
        type: p.type,
        section,
        sectionTitle: section ? sentence(cfg.sections[section]?.title ?? section) : 'Неопознанное',
        label: found?.[1] ?? (p.sub ? p.sub : 'не опознано'),
        kop: kop(p.amount),
        n: p.count,
      }
    })
    .sort((a, b) => Math.abs(b.kop) - Math.abs(a.kop))
  return {
    totals: {
      revenue: kop(t.revenue_total),
      returns: kop(t.returns_abs),
      net: kop(t.net_rev),
      commission: kop(t.commission_abs),
      acquiring: kop(t.acquiring_abs),
      marketing: kop(t.marketing_total),
      logistics: kop(t.logistics_abs),
      extra: kop(t.custom_expenses_abs),
      other: kop(t.other_abs),
      unknown_income: kop(t.unrec_income),
      unknown_expense: kop(t.unrec_expense),
      expenses: kop(t.all_mp_expenses),
      recalc: kop(t.service_recalc),
      closing: {
        marketing: kop(report.closing.totals.marketing_total),
        ozon: kop(report.closing.totals.commission_abs + report.closing.totals.acquiring_abs + report.closing.totals.logistics_abs + report.closing.totals.other_abs + report.closing.totals.custom_expenses_abs + report.closing.totals.unrec_expense),
        realization: kop(report.closing.realization),
      },
      cogs: kop(t.cogs_total),
      points: kop(t.points_amount),
      tax_base: kop(t.tax_base),
      tax: kop(t.tax),
      tax_min: t.min_tax_applied,
      vat: kop(t.vat),
      margin: kop(t.margin),
      limit_revenue: kop(t.limit_revenue),
      pct_base: kop(t.pct_base),
      margin_pct: t.pct_base ? t.margin_pct : null,
      drr: t.pct_base ? t.drr : null,
      sold: t.qty_sold,
      returned: t.qty_returned,
      cogs_qty: t.qty_cogs,
      check: kop(report.totalCheck),
    },
    sections: view,
    skus,
    cabinet,
    accruals,
    unknown: accruals.filter((a) => a.section === null),
    missingCosts: skus.filter((s) => s.cost_kop === null && s.sold > 0).map((s) => ({ sku: s.sku, offer_id: s.offer_id, name: s.name, sold: s.sold })),
    incomplete: report.incomplete,
  }
}

// ---------- периоды ----------

/** Месяцы «ГГГГ-ММ», которые задевает отрезок дней [from, to]. */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = []
  let [y, m] = from.split('-').map(Number)
  const last = to.slice(0, 7)
  for (let guard = 0; guard < 120; guard++) {
    const month = `${y}-${String(m).padStart(2, '0')}`
    if (month > last) break
    out.push(month)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
  }
  return out
}

/** Первый и последний день месяца «ГГГГ-ММ». */
export function monthBounds(month: string): { first: string; last: string } {
  const [y, m] = month.split('-').map(Number)
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { first: `${month}-01`, last: `${month}-${String(days).padStart(2, '0')}` }
}

/** Сдвиг месяца «ГГГГ-ММ» на n месяцев. */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}
