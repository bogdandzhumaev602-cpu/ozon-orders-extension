// «Подробнее» о магазине (перенос ui/DaysTab.tsx из MP Hub) — период графиками (за один день — 7 дней, кончающихся им): пять итогов ВЫБРАННОГО периода (за один день — этого дня, а не недели графика; с изменением к прошлому такому же периоду), большой график выручки
// по предельной цене и по графику на ДРР, расход, штуки и выручку по цене реализации. Наведение на любой день любого графика
// показывает все цифры этого дня; последний день (день сбора) выделен, его цифры — на время сбора. Внизу таблица по дням. Всё — один запрос /days.
import { getDays } from '../core/queries'
import { useQuery } from './data'
import { formatNumber, getDateFormat } from '@format'
import { BarChart, Card, CardHeader, DataTable, ErrorNote, Grid, Loading, Stack, StatCard, Text, type BarDatum, type Column } from '@ui'
import { useMemo } from 'react'
import { dayLabel, drrFraction, drrHint, formatDrr, limitComparison, money, moneyKop, pieces, rub, sourceLabel, view, type Cancels } from './calc'
import type { DayRow } from './types'

function sum(rows: DayRow[]) {
  const total = { qty: 0, qty_c: 0, limit: 0, limit_c: 0, sold: 0, sold_c: 0 }
  for (const row of rows) for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += row[key]
  return total
}

/** Один день на графиках: всё уже посчитано с учётом «С отменами / Без отмен». */
interface Day {
  iso: string
  qty: number
  cancelledQty: number
  limit: number
  sold: number
  spendKop: number | null
  drr: number | null
}

const weekday = getDateFormat({ weekday: 'short' }, 'UTC')

function dayTitle(iso: string, last: string, until: string | null): string {
  const name = weekday.format(new Date(`${iso}T12:00:00Z`))
  return `${name} ${dayLabel(iso)}${iso === last && until ? ` — на ${until} МСК` : ''}`
}

/** Короткая подпись над столбиком: 152 тыс, 1,2 млн — чтобы неделя читалась без наведения. */
function short(value: number): string {
  if (value >= 1_000_000) return `${formatNumber(value / 1_000_000, 1)} млн`
  if (value >= 10_000) return `${formatNumber(value / 1_000, 0)} тыс`
  return formatNumber(value)
}

interface Metric {
  title: string
  value: (d: Day) => number | null
  note: (v: number) => string
  format: (v: number) => string
}

const LIMIT: Metric = { title: 'Выручка по предельной цене', value: (d) => d.limit, note: short, format: money }
const SMALL: Metric[] = [
  { title: 'ДРР', value: (d) => (d.drr === null ? null : d.drr * 100), note: (v) => `${formatNumber(v, 1)} %`, format: (v) => `${formatNumber(v, 1)} %` },
  { title: 'Расход на рекламу', value: (d) => (d.spendKop === null ? null : rub(d.spendKop)), note: short, format: money },
  { title: 'Заказано, шт', value: (d) => d.qty, note: (v) => formatNumber(v), format: (v) => `${formatNumber(v)} шт` },
  { title: 'Выручка по цене реализации', value: (d) => d.sold, note: short, format: money },
]

function Chart({ metric, days, last, until, height }: { metric: Metric; days: Day[]; last: string; until: string | null; height: number }) {
  const crowded = days.length > 14 // на длинном периоде подписи над столбиками слипаются: цифры — по наведению
  const data: BarDatum[] = days.map((d) => {
    const value = metric.value(d)
    return {
      label: dayLabel(d.iso),
      value: value ?? 0,
      note: crowded ? '' : value === null ? '—' : value > 0 ? metric.note(value) : '',
      highlight: d.iso === last,
      tooltip: {
        title: dayTitle(d.iso, last, until),
        rows: [
          { label: 'По предельной', value: money(d.limit) },
          { label: 'По реализации', value: money(d.sold) },
          { label: 'Заказано', value: d.cancelledQty ? `${pieces(d.qty)} шт · отмен ${pieces(d.cancelledQty)}` : `${pieces(d.qty)} шт` },
          { label: 'Расход', value: moneyKop(d.spendKop) },
          { label: 'ДРР', value: formatDrr(d.drr) },
        ],
      },
    }
  })
  return <BarChart data={data} height={height} formatValue={metric.format} />
}

/** from–to — дни на графиках и в таблице; period — выбранный период, по нему считаются карточки наверху (нет — тот же, что на графиках). */
export function DaysTab({ shopId, from, to, cancels, period }: { shopId: string; from: string; to: string; cancels: Cancels; period?: { from: string; to: string } }) {
  const query = useQuery(`days|${shopId}|${from}|${to}`, () => getDays(shopId, from, to))
  const rows = query.data?.rows
  const own = period ?? { from, to }
  const same = own.from === from && own.to === to
  const picked = useQuery(`days|${shopId}|${own.from}|${own.to}`, () => getDays(shopId, own.from, own.to), !same)
  const cards = same ? query.data : picked.data
  const cardRows = cards?.rows
  const totals = useMemo(() => (cardRows ? view(sum(cardRows), cancels) : null), [cardRows, cancels])
  const weekTotals = useMemo(() => (rows ? view(sum(rows), cancels) : null), [rows, cancels])
  const days = useMemo<Day[]>(
    () =>
      (rows ?? []).map((r) => {
        const v = view(r, cancels)
        return { iso: r.day, qty: v.qty, cancelledQty: v.cancelledQty, limit: v.limit, sold: v.sold, spendKop: r.spend_kop, drr: r.spend_kop === null || v.limit <= 0 ? null : rub(r.spend_kop) / v.limit }
      }),
    [rows, cancels],
  )

  const columns = useMemo<Column<Day>[]>(
    () => [
      { key: 'day', header: 'День', render: (d) => dayLabel(d.iso), sort: (d) => d.iso, width: 'sm' },
      { key: 'qty', header: 'Шт', numeric: true, align: 'end', render: (d) => pieces(d.qty), sort: (d) => d.qty },
      { key: 'limit', header: 'По предельной', numeric: true, align: 'end', render: (d) => money(d.limit), sort: (d) => d.limit },
      { key: 'sold', header: 'По реализации', numeric: true, align: 'end', render: (d) => money(d.sold), sort: (d) => d.sold },
      { key: 'spend', header: 'Расход', numeric: true, align: 'end', render: (d) => moneyKop(d.spendKop), sort: (d) => d.spendKop ?? -1 },
      { key: 'drr', header: 'ДРР', numeric: true, align: 'end', render: (d) => formatDrr(d.drr), sort: (d) => d.drr ?? -1 },
    ],
    [],
  )

  if (query.isLoading || (!same && picked.isLoading)) return <Loading text="Считаем период…" />
  if (query.error || !query.data || !rows || !weekTotals) return <ErrorNote error={query.error} onRetry={() => void query.refetch()} />
  if (!cards || !totals) return <ErrorNote error={picked.error} onRetry={() => void picked.refetch()} />
  const data = query.data
  const until = data.previous.until
  // карточки — выбранный период; итог под таблицей — дни, которые в таблице
  const drrTotal = drrFraction(cards.spend, totals.limit)
  const compared = limitComparison(totals.limit, cards.prev, cancels, cards.compare, cards.previous)
  const footer = { day: 'Итого', qty: pieces(weekTotals.qty), limit: money(weekTotals.limit), sold: money(weekTotals.sold), spend: moneyKop(data.spend.kop), drr: formatDrr(drrFraction(data.spend, weekTotals.limit)) }
  const oneDay = own.from === own.to
  return (
    <Stack gap="lg">
      <Grid columns="auto" min="sm" gap="sm">
        <StatCard label="По предельной цене" value={money(totals.limit)} delta={compared.delta} deltaTone={compared.tone} hint={compared.hint} highlighted />
        <StatCard label="По цене реализации" value={money(totals.sold)} />
        <StatCard label="Заказано, шт" value={pieces(totals.qty)} hint={`отмен: ${pieces(totals.cancelledQty)} шт`} />
        <StatCard label="Расход на рекламу" value={moneyKop(cards.spend.kop)} hint={sourceLabel(cards.spend) || undefined} />
        <StatCard label="ДРР" value={formatDrr(drrTotal)} hint={drrHint(cards.spend)} />
      </Grid>
      <Card>
        <Stack gap="sm">
          <CardHeader title={LIMIT.title} subtitle={same ? 'Наведите на день — покажутся все цифры этого дня' : `${oneDay ? 'Выбранный день выделен, рядом — 6 дней до него' : 'Дни периода'}. Наведите на день — покажутся все его цифры`} />
          <Chart metric={LIMIT} days={days} last={to} until={until} height={260} />
        </Stack>
      </Card>
      <Grid columns={2} gap="md">
        {SMALL.map((metric) => (
          <Card key={metric.title}>
            <Stack gap="sm">
              <CardHeader title={metric.title} />
              {metric.title === 'ДРР' && !data.has_spend_by_day ? (
                <Text variant="small" tone="muted">
                  {data.spend.kop === null ? 'Расхода на рекламу за эти дни нет.' : `Расход приходит одним числом за период (${sourceLabel(data.spend) || 'из файла'}): ДРР по дням посчитать нечем.`}
                </Text>
              ) : (
                <Chart metric={metric} days={days} last={to} until={until} height={200} />
              )}
            </Stack>
          </Card>
        ))}
      </Grid>
      <DataTable
        label="Заказы по дням"
        columns={columns}
        rows={[...days].reverse()}
        rowKey={(d) => d.iso}
        footer={footer}
        initialSort={{ key: 'day', dir: 'desc' }}
        empty={{ icon: 'chart', title: 'За период заказов нет', text: 'Нажмите «Обновить», чтобы забрать заказы из кабинета.' }}
      />
    </Stack>
  )
}
