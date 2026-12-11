// Раздел «Финотчёт»: экономика магазина по начислениям Ozon (как «Финансы → Экономика магазина» в кабинете) плюс то, чего
// кабинет не знает, — себестоимость и налог. Итог — прибыль магазина и каждого товара. Начисления читаются из кабинета
// по месяцам и хранятся в расширении; расчёт — по правилам финотчёта MP Hub.
import { formatPercent, plural } from '@format'
import { Banner, Button, Checkbox, DataTable, EmptyState, ErrorNote, Field, FormGrid, Grid, Input, Loading, Modal, PeriodPicker, Row, SegmentedControl, Stack, StatCard, Tabs, Text, useToast, type Column } from '@ui'
import { useMemo, useState } from 'react'
import { mskToday } from '../../core/dates'
import { setPref } from '../../core/db'
import { monthBounds, monthsOf, normalizeTax, shiftMonth, type FinAccrual, type FinLine, type SkuPnl, type TaxProfile } from '../../core/finance'
import { RECALC_SECTION, recalcMainNote, recalcNote } from '../../core/pnl'
import { pnlFileName, pnlPeriod, pnlWorkbook } from '../../core/pnlReport'
import { FIN_MAX_MONTHS, getFinance, getGoods, getTax, taxLabel, type FinanceData } from '../../core/hub'
import type { ShopInfo } from '../../core/queries'
import { moneyKop, pieces, spanLabel } from '../calc'
import { command, dataChanged, useJob, useQuery } from '../data'
import { saveBytes } from '../files'
import { useStored } from '../state'
import { CostsDialog } from './Costs'
import { DictionaryTab, UnknownBinding } from './FinanceDictionary'
import { JobError, SyncControl, share } from './common'

type Preset = 'month' | 'prev' | 'quarter' | 'range'
interface Choice {
  preset: Preset
  from: string
  to: string
}
type TabId = 'summary' | 'skus' | 'accruals' | 'unknown' | 'dictionary'

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'month', label: 'Этот месяц' },
  { value: 'prev', label: 'Прошлый месяц' },
  { value: 'quarter', label: '3 месяца' },
  { value: 'range', label: 'Период' },
]

const checkChoice = (raw: unknown): Choice | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const c = raw as Partial<Choice>
  if (!PRESETS.some((p) => p.value === c.preset)) return null
  return { preset: c.preset as Preset, from: typeof c.from === 'string' ? c.from : '', to: typeof c.to === 'string' ? c.to : '' }
}

/** Дни периода по выбору: всё считается по календарным месяцам Москвы. */
function periodOf(choice: Choice, today: string): { from: string; to: string } {
  const month = today.slice(0, 7)
  if (choice.preset === 'prev') {
    const { first, last } = monthBounds(shiftMonth(month, -1))
    return { from: first, to: last }
  }
  if (choice.preset === 'quarter') return { from: `${shiftMonth(month, -2)}-01`, to: today }
  if (choice.preset === 'range' && choice.from && choice.to) {
    const to = choice.to > today ? today : choice.to
    return { from: choice.from > to ? to : choice.from, to }
  }
  return { from: `${month}-01`, to: today }
}

const pct = (fraction: number | null, digits = 1): string => (fraction === null ? '—' : formatPercent(fraction, digits))
const MONTH_NAMES = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь']
const monthName = (month: string): string => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

// ---------- налог ----------

/** Настройка как в МП Хабе: ставку НДС пользователь вводит сам и сам ставит галочку вычета, когда вычет ему нужен. */
function TaxDialog({ tax, onClose, onSave }: { tax: TaxProfile; onClose: () => void; onSave: (tax: TaxProfile) => void }) {
  const [kind, setKind] = useState<'income' | 'income_minus_expense' | 'osno'>(tax.system === 'osno' ? 'osno' : tax.base)
  const [rate, setRate] = useState(String(tax.rate).replace('.', ','))
  const [vat, setVat] = useState(String(tax.vat).replace('.', ','))
  const [deduct, setDeduct] = useState(tax.vatDeduction)
  const pickKind = (next: typeof kind) => {
    setKind(next)
    setRate(next === 'income' ? '6' : next === 'income_minus_expense' ? '15' : '25')
  }
  const number = (text: string) => Number(text.replace(',', '.'))
  const ok = (text: string) => text.trim() !== '' && Number.isFinite(number(text)) && number(text) >= 0 && number(text) <= 100
  const valid = ok(rate)
  const vatValid = ok(vat)
  const hasVat = vatValid && number(vat) > 0
  const save = () =>
    onSave(
      normalizeTax({
        system: kind === 'osno' ? 'osno' : 'usn',
        base: kind === 'income_minus_expense' ? 'income_minus_expense' : 'income',
        rate: number(rate),
        vat: number(vat),
        vatDeduction: hasVat && deduct,
      }),
    )
  return (
    <Modal
      open
      title="Налог магазина"
      description="Нужен, чтобы прибыль считалась после налога. Настройка хранится в расширении отдельно для каждого магазина."
      onClose={onClose}
      footer={
        <Row gap="sm" justify="end">
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={!valid || !vatValid} onClick={save}>
            Сохранить
          </Button>
        </Row>
      }
    >
      <Stack gap="md">
        <Field label="Система налогообложения">
          <SegmentedControl
            label="Система налогообложения"
            value={kind}
            onChange={pickKind}
            options={[
              { value: 'income', label: 'УСН «доходы»' },
              { value: 'income_minus_expense', label: 'УСН «доходы − расходы»' },
              { value: 'osno', label: 'ОСНО' },
            ]}
          />
        </Field>
        <FormGrid>
          <Field label="Ставка налога" hint={kind === 'income' ? 'С выручки за вычетом возвратов, баллов за скидки и НДС' : kind === 'osno' ? 'С прибыли без НДС' : 'С выручки за вычетом расходов Ozon, себестоимости и НДС; не меньше 1 % дохода'} error={valid ? undefined : 'Число от 0 до 100'}>
            <Input value={rate} onChange={setRate} inputMode="decimal" suffix="%" width="sm" invalid={!valid} />
          </Field>
          <Field label="Ставка НДС" hint="0 — без НДС. Считается внутри цены: 5 % — это 5/105" error={vatValid ? undefined : 'Число от 0 до 100'}>
            <Input value={vat} onChange={setVat} inputMode="decimal" suffix="%" width="sm" invalid={!vatValid} />
          </Field>
        </FormGrid>
        <Stack gap="xs">
          <Checkbox checked={hasVat && deduct} disabled={!hasVat} onChange={setDeduct} label="Вычет входящего НДС" />
          <Text variant="small" tone="muted">
            С галочкой НДС платится с разницы: выручка минус расходы Ozon и себестоимость. Без галочки — со всего дохода.
          </Text>
        </Stack>
      </Stack>
    </Modal>
  )
}

// ---------- таблицы ----------

interface SummaryRow {
  key: string
  title: string
  kop: number
  strong?: boolean
  note?: string
  lines?: FinLine[]
  /** Свой процент вместо доли от выручки без возвратов (маржинальность — от выручки по предельной цене). */
  pct?: number | null
}

function summaryRows(data: FinanceData): SummaryRow[] {
  const { pnl, tax } = data
  const t = pnl.totals
  const rows: SummaryRow[] = []
  if (t.limit_revenue) rows.push({ key: 'limit', title: 'Выручка по предельной цене', kop: t.limit_revenue, note: 'от неё маржинальность и ДРР', pct: null })
  for (const section of pnl.sections) {
    rows.push({ key: section.id, title: section.title, kop: section.kop, lines: section.lines, note: section.id === 'revenue' ? `продано ${pieces(t.sold)} шт` : section.id === 'returns' && t.returned ? `возвращено ${pieces(t.returned)} шт` : undefined })
    if (section.id === 'returns') rows.push({ key: 'net', title: 'Выручка без возвратов', kop: t.net, strong: true })
  }
  if (!pnl.sections.some((s) => s.id === 'returns')) rows.splice(pnl.sections.some((s) => s.id === 'revenue') ? 1 : 0, 0, { key: 'net', title: 'Выручка без возвратов', kop: t.net, strong: true })
  const lineOf = (a: FinAccrual): FinLine => ({ id: `${a.group}|${a.type}`, label: `${a.type} (${a.group})`, kop: a.kop, n: a.n })
  if (t.unknown_income) rows.push({ key: 'unknown_income', title: 'Неопознанные начисления (доход)', kop: t.unknown_income, lines: pnl.unknown.filter((u) => u.kop > 0).map(lineOf) })
  if (t.unknown_expense) rows.push({ key: 'unknown_expense', title: 'Неопознанные удержания (расход)', kop: -t.unknown_expense, lines: pnl.unknown.filter((u) => u.kop < 0).map(lineOf) })
  // статьи выше — как в кабинете Ozon; пересчёт уменьшает расходы маркетплейса целиком (по статьям — лист Excel «по закрывающим документам»)
  if (t.recalc) rows.push({ key: 'recalc', title: 'Пересчёт стоимости услуг', kop: t.recalc, note: t.recalc > 0 ? 'Ozon вернул часть стоимости услуг — уменьшает расходы' : 'Ozon доначислил за услуги — увеличивает расходы', lines: pnl.accruals.filter((a) => a.section === RECALC_SECTION).map(lineOf) })
  rows.push({ key: 'cogs', title: 'Себестоимость проданного', kop: -t.cogs, note: pnl.missingCosts.length ? `нет у ${pnl.missingCosts.length} ${plural(pnl.missingCosts.length, 'товара', 'товаров', 'товаров')}` : `${pieces(t.sold)} шт` })
  rows.push({ key: 'tax', title: t.tax_min ? 'Налог (минимальный 1 % дохода)' : 'Налог', kop: -t.tax, note: `${taxLabel(tax)} · база ${moneyKop(t.tax_base)}` })
  if (t.vat > 0) rows.push({ key: 'vat', title: 'НДС к уплате', kop: -t.vat })
  rows.push({ key: 'margin', title: 'Прибыль', kop: t.margin, strong: true, pct: t.margin_pct, note: t.sold ? `${moneyKop(Math.round(t.margin / t.sold))} на штуку` : undefined })
  return rows
}

const LINE_COLUMNS: Column<FinLine>[] = [
  { key: 'label', header: 'Начисление', render: (l) => l.label },
  { key: 'n', header: 'Строк', numeric: true, align: 'end', render: (l) => pieces(l.n) },
  { key: 'kop', header: 'Сумма', numeric: true, align: 'end', sensitive: true, render: (l) => moneyKop(l.kop) },
]

function Summary({ data }: { data: FinanceData }) {
  // проценты — от выручки по предельной цене (нет её в отчёте — от выручки без возвратов)
  const base = data.pnl.totals.pct_base
  const rows = useMemo(() => summaryRows(data), [data])
  const columns = useMemo<Column<SummaryRow>[]>(
    () => [
      { key: 'title', header: 'Статья', render: (r) => <Text weight={r.strong ? 'bold' : undefined}>{r.title}</Text> },
      { key: 'note', header: '', render: (r) => (r.note ? <Text variant="small" tone="muted">{r.note}</Text> : null) },
      { key: 'kop', header: 'Сумма', numeric: true, align: 'end', sensitive: true, render: (r) => <Text weight={r.strong ? 'bold' : undefined} tone={r.kop < 0 && r.strong ? 'negative' : undefined} tabular nowrap>{moneyKop(r.kop)}</Text> },
      { key: 'share', header: data.pnl.totals.limit_revenue ? '% от предельной' : '% от нетто', numeric: true, align: 'end', render: (r) => (r.pct !== undefined ? (r.pct === null ? '' : pct(r.pct)) : pct(share(r.kop, base))) },
    ],
    [base, data.pnl.totals.limit_revenue],
  )
  return (
    <DataTable
      label="Экономика магазина"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
      rowTone={(r) => (r.strong ? 'accent' : undefined)}
      expandable={(r) => Boolean(r.lines?.length)}
      expand={(r) => <DataTable label={r.title} columns={LINE_COLUMNS} rows={r.lines ?? []} rowKey={(l) => l.id} />}
    />
  )
}

function Skus({ data }: { data: FinanceData }) {
  const { pnl } = data
  const withRecalc = pnl.totals.recalc !== 0
  const rows = useMemo(() => (pnl.cabinet ? [...pnl.skus, pnl.cabinet] : pnl.skus), [pnl])
  const columns = useMemo<Column<SkuPnl>[]>(() => {
    const sum = (key: string, header: string, get: (r: SkuPnl) => number, tone = false): Column<SkuPnl> => ({
      key,
      header,
      width: 'price',
      numeric: true,
      align: 'end',
      sensitive: true,
      render: (r) => (tone && get(r) < 0 ? <Text tone="negative" tabular nowrap>{moneyKop(get(r))}</Text> : moneyKop(get(r))),
      sort: get,
    })
    return [
      { key: 'offer_id', header: 'Артикул', code: true, sensitive: true, sticky: true, width: 'code', render: (r) => (r.sku ? r.offer_id || r.sku : 'Без товара'), sort: (r) => r.offer_id },
      { key: 'name', header: 'Название', truncate: true, sensitive: true, width: 'text', render: (r) => r.name, sort: (r) => r.name },
      { key: 'sold', header: 'Продано', width: 'narrow', numeric: true, align: 'end', render: (r) => (r.sku ? pieces(r.sold) : ''), sort: (r) => r.sold },
      { key: 'returned', header: 'Возвр.', width: 'narrow', numeric: true, align: 'end', render: (r) => (r.sku ? pieces(r.returned) : ''), sort: (r) => r.returned },
      sum('net', 'Выручка − возвраты', (r) => r.net),
      {
        key: 'cogs',
        header: 'Себестоимость',
        width: 'price',
        numeric: true,
        align: 'end',
        sensitive: true,
        render: (r) => (!r.sku ? '' : r.cost_kop === null ? <Text tone="warning" variant="small">нет</Text> : moneyKop(-r.cogs)),
        sort: (r) => r.cogs,
        tooltip: (r) => (r.cost_kop === null ? undefined : `${moneyKop(r.cost_kop)} за штуку`),
      },
      sum('commission', 'Комиссия', (r) => -r.commission - r.acquiring),
      sum('logistics', 'Логистика', (r) => -r.logistics),
      sum('marketing', 'Реклама', (r) => -r.marketing),
      sum('other', 'Прочее', (r) => -r.extra - r.other),
      ...(withRecalc ? [sum('recalc', 'Пересчёт услуг', (r) => r.recalc)] : []),
      { ...sum('margin', 'Прибыль до налога', (r) => r.margin, true), sticky: 'end' },
      { key: 'margin_pct', header: 'Маржа', width: 'narrow', numeric: true, align: 'end', render: (r) => (r.sku ? pct(r.margin_pct) : ''), sort: (r) => r.margin_pct ?? -Infinity },
      { key: 'drr', header: 'ДРР', width: 'narrow', numeric: true, align: 'end', render: (r) => (r.sku ? pct(r.drr) : ''), sort: (r) => r.drr ?? -1 },
    ]
  }, [withRecalc])
  const total = (get: (r: SkuPnl) => number) => moneyKop(rows.reduce((n, r) => n + get(r), 0))
  return (
    <DataTable
      label="Прибыль по товарам"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.sku || 'cabinet'}
      search={{ placeholder: 'Артикул, SKU или название', text: (r) => `${r.offer_id} ${r.sku} ${r.name}` }}
      paging="client"
      pageSize={50}
      initialSort={{ key: 'net', dir: 'desc' }}
      rowTone={(r) => (!r.sku ? 'muted' : r.cost_kop === null && r.sold > 0 ? 'warning' : r.margin < 0 ? 'negative' : undefined)}
      footer={{
        offer_id: 'Итого',
        sold: pieces(pnl.totals.sold),
        returned: pieces(pnl.totals.returned),
        net: total((r) => r.net),
        cogs: total((r) => -r.cogs),
        commission: total((r) => -r.commission - r.acquiring),
        logistics: total((r) => -r.logistics),
        marketing: total((r) => -r.marketing),
        other: total((r) => -r.extra - r.other),
        recalc: total((r) => r.recalc),
        margin: total((r) => r.margin),
        margin_pct: pct(share(rows.reduce((n, r) => n + r.margin, 0), pnl.totals.pct_base)),
        drr: pct(pnl.totals.drr),
      }}
    />
  )
}

function Accruals({ data }: { data: FinanceData }) {
  const rows = data.pnl.accruals
  const columns = useMemo<Column<FinAccrual>[]>(
    () => [
      { key: 'section', header: 'Статья', render: (l) => l.sectionTitle, sort: (l) => l.sectionTitle, filter: { label: 'Статья', options: [...new Set(rows.map((r) => r.sectionTitle))].map((t) => ({ value: t, label: t })), get: (l) => l.sectionTitle } },
      { key: 'label', header: 'Подстатья', render: (l) => l.label, sort: (l) => l.label },
      { key: 'type', header: 'Тип начисления', render: (l) => l.type, sort: (l) => l.type },
      { key: 'group', header: 'Группа услуг', render: (l) => <Text variant="small" tone="muted">{l.group}</Text>, sort: (l) => l.group },
      { key: 'n', header: 'Строк', numeric: true, align: 'end', render: (l) => pieces(l.n), sort: (l) => l.n },
      { key: 'kop', header: 'Сумма', numeric: true, align: 'end', sensitive: true, render: (l) => moneyKop(l.kop), sort: (l) => l.kop },
    ],
    [rows],
  )
  return (
    <DataTable
      label="Начисления Ozon за период"
      columns={columns}
      rows={rows}
      rowKey={(l) => `${l.group}|${l.type}`}
      search={{ placeholder: 'Тип начисления или группа', text: (l) => `${l.type} ${l.group} ${l.label}` }}
      rowTone={(l) => (l.section === null ? 'warning' : undefined)}
      footer={{ section: 'Итого', kop: moneyKop(data.pnl.totals.check) }}
    />
  )
}

// ---------- раздел ----------

/** Период, за который посчитан отчёт на экране. */
interface Applied {
  from: string
  to: string
}
const DAY = /^\d{4}-\d{2}-\d{2}$/
const checkApplied = (raw: unknown): Applied | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const a = raw as Partial<Applied>
  return typeof a.from === 'string' && typeof a.to === 'string' && DAY.test(a.from) && DAY.test(a.to) && a.from <= a.to ? { from: a.from, to: a.to } : null
}

/**
 * Порядок работы: выбрать период, при необходимости поправить налог и себестоимость, нажать «Рассчитать». Сам раздел
 * кабинет не читает и период не меняет: на экране остаётся последний посчитанный отчёт, пока кнопка не нажата снова.
 */
export function FinanceSection({ shop }: { shop: ShopInfo }) {
  const toast = useToast()
  const id = shop.company_id
  const today = mskToday()
  const [choice, setChoice] = useStored<Choice>('ozon_hub.finance', { preset: 'month', from: '', to: '' }, checkChoice)
  const [applied, setApplied] = useStored<Applied | null>('ozon_hub.finance.applied', null, checkApplied)
  const [tab, setTab] = useState<TabId>('summary')
  const [taxOpen, setTaxOpen] = useState(false)
  const [costsOpen, setCostsOpen] = useState(false)
  const picked = periodOf(choice, today)
  const tooLong = monthsOf(picked.from, picked.to).length > FIN_MAX_MONTHS
  const finance = useQuery(`finance|${id}|${applied?.from ?? ''}|${applied?.to ?? ''}`, () => getFinance(id, applied!.from, applied!.to), applied !== null)
  const taxQuery = useQuery(`tax|${id}`, () => getTax(id))
  const goods = useQuery(`goods|${id}`, () => getGoods(id))
  const job = useJob('finance', id)
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
  const sync = (months: string[]) => void command({ type: 'sync', what: 'finance', companyId: id, months })
  const data = applied ? finance.data : undefined
  const tax = taxQuery.data ?? null
  const label = applied ? spanLabel(applied.from, applied.to) : ''
  const changed = applied !== null && (applied.from !== picked.from || applied.to !== picked.to)

  /** «Рассчитать»: отчёт за выбранный период. Из кабинета читаются только месяцы, которых ещё нет или которые устарели. */
  const calculate = () => {
    setApplied(picked)
    getFinance(id, picked.from, picked.to).then((next) => {
      if (next.stale.length) sync(next.stale)
    }, fail)
  }
  /** Прочитать из кабинета заново все месяцы посчитанного периода. */
  const reread = () => {
    if (applied) sync(monthsOf(applied.from, applied.to))
  }
  const saveTax = (next: TaxProfile) => {
    setPref(id, 'tax', next).then(() => {
      setTaxOpen(false)
      dataChanged()
    }, fail)
  }
  const download = () => {
    if (!data || !applied) return
    const period = pnlPeriod(applied.from, applied.to)
    saveBytes(pnlFileName(shop.name, period), pnlWorkbook(data.report, period, recalcNote(data.report.recalc)))
  }

  const t = data?.pnl.totals
  const spp = data && data.sales.limit > 0 ? (data.sales.limit - data.sales.realization) / data.sales.limit : null
  // всё, что удержал Ozon, кроме рекламы и возвратов: комиссия, логистика, эквайринг, прочие услуги, свои статьи-расходы, неопознанные удержания
  const ozonExpenses = t ? t.commission + t.acquiring + t.logistics + t.other + t.extra + t.unknown_expense : 0
  // на экране статьи как в кабинете; раскладка пересчёта по статьям — на листе Excel «По закрывающим документам»
  const note = data ? recalcMainNote(data.report.totals.service_recalc) : null
  const open = data?.months.filter((m) => m.through && m.through < monthBounds(m.month).last) ?? []
  const soldWithoutCost = useMemo(() => data?.pnl.missingCosts.map((m) => m.offer_id).filter(Boolean) ?? [], [data])
  // товары в продаже, а если список товаров ещё не читался — товары из начислений
  const costPool = goods.data ? (goods.data.active ? goods.data.rows.filter((r) => !r.archived) : goods.data.rows) : []
  const noCost = costPool.filter((r) => r.cost_kop === null).length
  const costsLabel = costPool.length === 0 || noCost === costPool.length ? 'не заполнена' : noCost ? `нет у ${noCost} из ${costPool.length}` : `у всех ${costPool.length} ${plural(costPool.length, 'товара', 'товаров', 'товаров')}`

  return (
    <Stack gap="md">
      <Row gap="md" wrap justify="between" align="end">
        <Row gap="md" wrap align="end">
          <Field label="Период отчёта">
            <PeriodPicker label="Период отчёта" from={picked.from} to={picked.to} max={today} onChange={(range) => setChoice({ preset: 'range', ...range })} />
          </Field>
          <Field label="Налог">
            <Button icon="settings" disabled={!tax} onClick={() => setTaxOpen(true)}>
              {tax ? taxLabel(tax) : '…'}
            </Button>
          </Field>
          <Field label="Себестоимость">
            <Button icon="tag" onClick={() => setCostsOpen(true)}>
              {costsLabel}
            </Button>
          </Field>
          <Button variant="primary" icon="calc" disabled={tooLong || job.running} onClick={calculate}>
            Рассчитать
          </Button>
        </Row>
        {applied ? <SyncControl job={job} loadedAt={data?.loadedAt} onSync={reread} label="Перечитать кабинет" /> : null}
      </Row>
      <JobError job={job} onRetry={calculate} />
      {tooLong ? <Banner tone="warning">Период длиннее {FIN_MAX_MONTHS} месяцев: выберите короче.</Banner> : null}
      {!applied ? (
        job.running ? (
          <Loading text="Считаем…" />
        ) : (
          <EmptyState icon="calc" title="Выберите период и нажмите «Рассчитать»" text="Расширение прочитает из кабинета начисления за период и посчитает прибыль с себестоимостью и налогом. Кабинет Ozon должен быть открыт в соседней вкладке. Сам раздел ничего не читает и не пересчитывает." />
        )
      ) : null}
      {changed ? (
        <Banner tone="info">
          На экране отчёт за {label}. Выбран другой период — {spanLabel(picked.from, picked.to)}: нажмите «Рассчитать».
        </Banner>
      ) : null}
      {applied && finance.isLoading ? <Loading text="Считаем…" /> : null}
      {applied && finance.error ? <ErrorNote error={finance.error} onRetry={finance.refetch} /> : null}
      {data && t ? (
        data.absent.length === data.months.length ? (
          job.running ? (
            <Loading text="Считаем…" />
          ) : (
            <EmptyState icon="calc" title={`Начисления за ${label} не загружены`} text="Откройте кабинет Ozon в соседней вкладке и нажмите «Рассчитать»: расширение прочитает начисления магазина за период." />
          )
        ) : (
          <>
            <Text weight="bold">Финотчёт за {label}</Text>
            {data.absent.length ? (
              <Banner tone="warning" title="Период загружен не весь">
                Нет начислений за {data.absent.map(monthName).join(', ')}: {job.running ? 'читаю из кабинета…' : 'нажмите «Рассчитать».'} Пока цифры — только по загруженным месяцам.
              </Banner>
            ) : null}
            <Grid columns="auto" min="sm" gap="sm">
              {/* все проценты — от выручки по предельной цене (как в MP Hub); нет её в отчёте — от выручки без возвратов */}
              <StatCard label="Выручка по предельной цене" value={t.limit_revenue ? moneyKop(t.limit_revenue) : '—'} hint={t.limit_revenue ? `СПП ${pct(spp)} за период` : 'в отчёте нет предельной цены'} sensitive />
              <StatCard label="Выручка по цене реализации" value={moneyKop(data.sales.realization)} hint={`продано ${pieces(t.sold)} шт, возвратов ${pieces(t.returned)} шт`} sensitive />
              <StatCard
                value={null}
                lines={[
                  // суммы — как в кабинете Ozon, до раскладки пересчёта стоимости услуг; раскладка — только на листе Excel «По закрывающим документам»
                  { label: 'ДРР', value: moneyKop(t.marketing), note: pct(t.drr) },
                  { label: 'Расходы Ozon', value: moneyKop(ozonExpenses), note: pct(share(ozonExpenses, t.pct_base)) },
                  { label: 'Себестоимость', value: moneyKop(t.cogs), note: data.pnl.missingCosts.length ? `${pct(share(t.cogs, t.pct_base))} · нет у ${data.pnl.missingCosts.length}` : pct(share(t.cogs, t.pct_base)), tone: data.pnl.missingCosts.length ? 'warning' : undefined },
                  { label: 'Налог', value: moneyKop(Math.round(t.tax + t.vat)), note: pct(share(Math.round(t.tax + t.vat), t.pct_base)) },
                ]}
                sensitive
              />
              <StatCard label="Маржа" value={moneyKop(Math.round(t.margin))} hint={`${pct(t.margin_pct)} от выручки по предельной цене`} negative={t.margin < 0} highlighted sensitive />
            </Grid>
            {data.pnl.missingCosts.length ? (
              <Banner
                tone="warning"
                title={`Нет себестоимости у ${data.pnl.missingCosts.length} ${plural(data.pnl.missingCosts.length, 'проданного товара', 'проданных товаров', 'проданных товаров')}`}
                actions={
                  <Button size="sm" variant="primary" onClick={() => setCostsOpen(true)}>
                    Заполнить себестоимость
                  </Button>
                }
              >
                По ним себестоимость считается нулём, поэтому прибыль завышена. Продано без себестоимости: {pieces(data.pnl.missingCosts.reduce((n, m) => n + m.sold, 0))} шт (
                {data.pnl.missingCosts
                  .slice(0, 5)
                  .map((m) => m.offer_id || m.sku)
                  .join(', ')}
                {data.pnl.missingCosts.length > 5 ? '…' : ''}).
              </Banner>
            ) : null}
            {data.pnl.incomplete ? (
              <Banner tone="negative" title="Итог неверный: расчёт неполный">
                {data.pnl.incomplete.replace('Итог неверный: расчёт неполный. ', '')}
              </Banner>
            ) : null}
            {data.pnl.unknown.length ? (
              <Banner
                tone="info"
                title={`Новые виды начислений: ${data.pnl.unknown.length}`}
                actions={
                  tab === 'unknown' ? null : (
                    <Button size="sm" variant="primary" onClick={() => setTab('unknown')}>
                      Распределить
                    </Button>
                  )
                }
              >
                Их нет в словаре статей: пока начисление с плюсом посчитано как доход, с минусом — как расход. Привяжите их к статьям во вкладке «Неопознанное» — отчёт сразу пересчитается.
              </Banner>
            ) : null}
            {/* контрольная сумма — как в MP Hub, над вкладками: сумма всех строк отчёта = «Итого» в кабинете */}
            <Text variant="small">
              Контрольная сумма: <Text as="span" weight="bold" tabular sensitive>{moneyKop(t.check)}</Text> — сумма всех начислений Ozon за период. Должна совпадать с «Итого» в кабинете («Финансы → Начисления», тот же период).
            </Text>
            <Row gap="md" wrap justify="between">
              <Tabs<TabId>
                label="Вид отчёта"
                value={tab}
                onChange={setTab}
                items={[
                  { value: 'summary', label: 'Сводно' },
                  { value: 'skus', label: 'По товарам', count: data.pnl.skus.length },
                  { value: 'accruals', label: 'Начисления' },
                  { value: 'unknown', label: 'Неопознанное', count: data.report.unknown.length },
                  { value: 'dictionary', label: 'Словарь' },
                ]}
              />
              <Button icon="download" onClick={download}>
                Скачать Excel
              </Button>
            </Row>
            {note ? (
              <Text variant="small" tone="muted">
                {note}
              </Text>
            ) : null}
            {tab === 'summary' ? <Summary data={data} /> : null}
            {tab === 'skus' ? <Skus data={data} /> : null}
            {tab === 'accruals' ? <Accruals data={data} /> : null}
            {tab === 'unknown' ? <UnknownBinding shop={shop} unknown={data.report.unknown} /> : null}
            {tab === 'dictionary' ? <DictionaryTab shop={shop} /> : null}
            <Text variant="small" tone="muted">
              {open.length ? `${open.map((m) => `${monthName(m.month)} загружен по ${m.through!.slice(8, 10)}.${m.through!.slice(5, 7)}`).join('; ')}.` : ''} Прибыль по товарам — до налога; общие расходы магазина (реклама за клик, хранение) идут отдельной строкой «Без товара». Проценты — от выручки по предельной цене.
            </Text>
          </>
        )
      ) : null}
      {taxOpen && tax ? <TaxDialog tax={tax} onClose={() => setTaxOpen(false)} onSave={saveTax} /> : null}
      {costsOpen ? <CostsDialog shop={shop} sold={soldWithoutCost} onClose={() => setCostsOpen(false)} /> : null}
    </Stack>
  )
}
