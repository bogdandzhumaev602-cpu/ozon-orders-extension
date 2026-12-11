// Раздел «Расчёт поставки» — расчёт поставки MP Hub, только без загрузки файлов: выбрать период заказов, учитывать ли
// FBS, горизонт, рост, товар в заявках и в какие кластеры возить — и нажать «Рассчитать». Тогда расширение само берёт из
// кабинета те же отчёты Ozon, что грузятся в MP Hub («Заказы» FBO и FBS, «Управление остатками»). Резерв — как в MP Hub;
// по кластерам каждый заказ идёт ровно одному: доставка → отгрузка → ближайший выбранный по дорогам.
import { formatNumber, plural } from '@format'
import { Banner, Button, Checkbox, DataTable, EmptyState, ErrorNote, Field, Grid, Input, Loading, Modal, PeriodPicker, Row, SegmentedControl, Select, Stack, StatCard, Tabs, Text, useToast, type Column } from '@ui'
import { useEffect, useMemo, useState } from 'react'
import { mskToday } from '../../core/dates'
import { setPref } from '../../core/db'
import { supplyTemplates, supplyWorkbook } from '../../core/exports'
import { getSupply, type SupplyApplied } from '../../core/hub'
import type { ShopInfo } from '../../core/queries'
import { SUPPLY_MAX_DAYS, clusterList, normalizeSupply, supplyByCluster, supplyCalc, supplyWindow, type ClusterEdit, type ClusterInfo, type RequestsMode, type SupplyCalc, type SupplyCluster, type SupplyResult, type SupplyRow, type SupplySettings } from '../../core/supply'
import { pieces, spanLabel } from '../calc'
import { command, dataChanged, useJob, useQuery } from '../data'
import { XLSX_MIME, saveBytes } from '../files'
import { JobError, SyncControl } from './common'

type TabId = 'goods' | 'clusters'
type Filter = 'need' | 'all'

const perDay = (value: number): string => (value >= 10 ? pieces(Math.round(value)) : String(Math.round(value * 10) / 10).replace('.', ','))
const growthText = (value: number): string => String(value).replace('.', ',')
/** Варианты — как в форме расчёта поставки MP Hub. */
const REQUEST_OPTIONS: { value: RequestsMode; label: string }[] = [
  { value: 'summary', label: 'Только в сводке' },
  { value: 'yes', label: 'Да: учитывать в резерве' },
  { value: 'no', label: 'Нет: игнорировать' },
]

/** Числовое поле настройки: применяется при выходе из поля или по Enter. */
function NumberSetting({ label, value, suffix, onCommit }: { label: string; value: number; suffix?: string; onCommit: (value: number) => void }) {
  const [text, setText] = useState(String(value).replace('.', ','))
  useEffect(() => setText(String(value).replace('.', ',')), [value])
  const commit = () => {
    const number = Number(text.replace(',', '.'))
    if (text.trim() && Number.isFinite(number)) onCommit(number)
    else setText(String(value).replace('.', ','))
  }
  return (
    <Field label={label}>
      <Input value={text} onChange={setText} inputMode="decimal" suffix={suffix} width="xs" onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
    </Field>
  )
}

/** В какие кластеры возить — только галочки. Рядом с выключенным видно, куда уходят его заказы. */
function ClustersDialog({ clusters, onClose, onSave }: { clusters: ClusterInfo[]; onClose: () => void; onSave: (edits: Record<string, ClusterEdit>) => void }) {
  const [on, setOn] = useState(() => new Map(clusters.map((c) => [c.name, c.included])))
  const toEdits = (state: Map<string, boolean>): Record<string, ClusterEdit> => Object.fromEntries([...state].map(([name, include]) => [name, { include }]))
  // куда уходят заказы при текущих галочках — пересчитывается сразу
  const rows = useMemo(() => clusterList(normalizeSupply({ clusters: toEdits(on) })), [on])
  const count = rows.filter((r) => r.included).length
  const columns: Column<ClusterInfo>[] = [
    { key: 'include', header: 'Возить', width: 'narrow', render: (r) => <Checkbox checked={r.included} onChange={(included) => setOn((m) => new Map(m).set(r.name, included))} ariaLabel={`Возить в ${r.name}`} /> },
    { key: 'name', header: 'Кластер', render: (r) => r.name },
    {
      key: 'target',
      header: 'Заказы, если не возим',
      render: (r) =>
        r.target ? (
          <Text variant="small" tone="muted">
            {`→ ${r.target}${r.distance ? `, ~${pieces(r.distance)} км` : ''}`}
          </Text>
        ) : null,
    },
  ]
  const reset = () => setOn(new Map(clusterList(normalizeSupply({ clusters: {} })).map((c) => [c.name, c.included])))
  return (
    <Modal
      open
      size="lg"
      title="В какие кластеры возить"
      description={`Выбрано: ${count} из ${rows.length}. Каждый заказ считается ровно одному кластеру: кластеру доставки, если он выбран; иначе кластеру, откуда Ozon этот заказ отгрузил, если выбран он; иначе ближайшему выбранному к кластеру доставки по дорогам — он указан справа. Изменения войдут в расчёт после кнопки «Рассчитать».`}
      onClose={onClose}
      footer={
        <Row gap="sm" justify="between">
          <Button onClick={reset}>Сбросить к значениям по умолчанию</Button>
          <Row gap="sm">
            <Button onClick={onClose}>Отмена</Button>
            <Button variant="primary" onClick={() => onSave(toEdits(on))}>
              Сохранить
            </Button>
          </Row>
        </Row>
      }
    >
      <DataTable label="Кластеры" columns={columns} rows={rows} rowKey={(r) => r.name} pageSize={rows.length} />
    </Modal>
  )
}

const CLUSTER_COLUMNS: Column<SupplyCluster>[] = [
  { key: 'name', header: 'Кластер', render: (c) => c.name },
  { key: 'demand', header: 'Заказано за период', numeric: true, align: 'end', render: (c) => pieces(c.demand) },
  { key: 'stock', header: 'Остаток', numeric: true, align: 'end', render: (c) => pieces(c.stock) },
  { key: 'channel', header: 'Едет', numeric: true, align: 'end', render: (c) => pieces(c.channel) },
  { key: 'need', header: 'Потребность', numeric: true, align: 'end', render: (c) => pieces(c.need) },
  { key: 'deficit', header: 'Довезти', numeric: true, align: 'end', render: (c) => (c.deficit ? <Text weight="bold" tabular>{pieces(c.deficit)}</Text> : '—') },
  { key: 'surplus', header: 'Излишек', numeric: true, align: 'end', render: (c) => (c.surplus ? pieces(c.surplus) : '—') },
]

function GoodsTable({ result, horizon }: { result: SupplyResult; horizon: number }) {
  const [filter, setFilter] = useState<Filter>('need')
  const rows = useMemo(() => (filter === 'need' ? result.rows.filter((r) => r.deficit > 0) : result.rows), [result, filter])
  const columns = useMemo<Column<SupplyRow>[]>(
    () => [
      { key: 'offer_id', header: 'Артикул', code: true, sensitive: true, sticky: true, width: 'code', render: (r) => r.offer_id || r.sku, sort: (r) => r.offer_id },
      { key: 'name', header: 'Название', truncate: true, sensitive: true, width: 'text', render: (r) => r.name, sort: (r) => r.name },
      { key: 'stock', header: 'Остаток FBO', width: 'xs', numeric: true, align: 'end', render: (r) => pieces(r.stock), sort: (r) => r.stock },
      { key: 'transit', header: 'Едет', width: 'narrow', numeric: true, align: 'end', render: (r) => (r.transit ? pieces(r.transit) : '—'), sort: (r) => r.transit },
      { key: 'sold', header: `Заказано за ${result.days} дн`, width: 'price', numeric: true, align: 'end', render: (r) => pieces(r.sold), sort: (r) => r.sold },
      { key: 'perDay', header: 'В день', width: 'narrow', numeric: true, align: 'end', render: (r) => (r.perDay ? perDay(r.perDay) : '—'), sort: (r) => r.perDay },
      {
        key: 'cover',
        header: 'Хватит на',
        width: 'xs',
        numeric: true,
        align: 'end',
        render: (r) => (r.cover === null ? '—' : <Text tone={r.cover < horizon / 2 ? 'negative' : r.cover < horizon ? 'warning' : undefined} tabular nowrap>{`${pieces(r.cover)} дн`}</Text>),
        sort: (r) => r.cover ?? Infinity,
      },
      { key: 'where', header: 'Кластеров', width: 'xs', numeric: true, align: 'end', render: (r) => r.clusters.filter((c) => c.deficit > 0).length || '—', sort: (r) => r.clusters.filter((c) => c.deficit > 0).length },
      { key: 'deficit', header: 'Довезти, шт', width: 'price', numeric: true, align: 'end', sticky: 'end', render: (r) => (r.deficit ? <Text weight="bold" tabular>{pieces(r.deficit)}</Text> : '—'), sort: (r) => r.deficit },
    ],
    [result.days, horizon],
  )
  return (
    <DataTable
      label="Поставка по товарам"
      columns={columns}
      rows={rows}
      rowKey={(r) => `${r.offer_id}|${r.sku}`}
      search={{ placeholder: 'Артикул, SKU или название', text: (r) => `${r.offer_id} ${r.sku} ${r.name}` }}
      toolbar={
        <SegmentedControl<Filter>
          label="Какие товары"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'need', label: 'Нужно везти' },
            { value: 'all', label: 'Все товары' },
          ]}
        />
      }
      paging="client"
      pageSize={50}
      initialSort={{ key: 'deficit', dir: 'desc' }}
      expandable={(r) => r.clusters.length > 0}
      expand={(r) => <DataTable label={`Кластеры: ${r.offer_id}`} columns={CLUSTER_COLUMNS} rows={r.clusters} rowKey={(c) => c.id} />}
      footer={{ offer_id: 'Итого', deficit: pieces(rows.reduce((n, r) => n + r.deficit, 0)) }}
      empty={{ icon: 'check', title: filter === 'need' ? 'Довозить нечего: запаса хватает' : 'Ничего не найдено' }}
    />
  )
}

interface ClusterTotal {
  id: string
  name: string
  total: number
  lines: [string, number][]
}

function ClustersTable({ result }: { result: SupplyResult }) {
  const rows = useMemo<ClusterTotal[]>(() => supplyByCluster(result), [result])
  const columns: Column<ClusterTotal>[] = [
    { key: 'name', header: 'Кластер', render: (c) => c.name, sort: (c) => c.name },
    { key: 'goods', header: 'Товаров', numeric: true, align: 'end', render: (c) => pieces(c.lines.length), sort: (c) => c.lines.length },
    { key: 'total', header: 'Довезти, шт', numeric: true, align: 'end', render: (c) => <Text weight="bold" tabular>{pieces(c.total)}</Text>, sort: (c) => c.total },
  ]
  const lineColumns: Column<[string, number]>[] = [
    { key: 'offer', header: 'Артикул', code: true, sensitive: true, render: (l) => l[0] },
    { key: 'qty', header: 'Штук', numeric: true, align: 'end', render: (l) => pieces(l[1]) },
  ]
  return (
    <DataTable
      label="Поставка по кластерам"
      columns={columns}
      rows={rows}
      rowKey={(c) => c.id}
      initialSort={{ key: 'total', dir: 'desc' }}
      expand={(c) => <DataTable label={c.name} columns={lineColumns} rows={[...c.lines].sort((a, b) => b[1] - a[1])} rowKey={(l) => l[0]} paging="client" pageSize={30} />}
      footer={{ name: 'Итого', total: pieces(result.total) }}
      empty={{ icon: 'check', title: 'Довозить нечего: запаса хватает' }}
    />
  )
}

export function SupplySection({ shop }: { shop: ShopInfo }) {
  const toast = useToast()
  const id = shop.company_id
  const today = mskToday()
  const supply = useQuery(`supply|${id}`, () => getSupply(id))
  const job = useJob('supply', id)
  const [tab, setTab] = useState<TabId>('goods')
  const [clustersOpen, setClustersOpen] = useState(false)
  // форма правится на экране; в расчёт её значения попадают только по кнопке «Рассчитать»
  const [form, setForm] = useState<SupplySettings | null>(null)
  useEffect(() => {
    if (supply.data && form === null) setForm(supply.data.settings)
  }, [supply.data, form])
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
  const data = supply.data
  const applied = data?.applied ?? null
  const stock = data?.stock ?? null
  const coverage = data?.coverage ?? null
  /** Заказы за посчитанный период прочитаны из кабинета целиком (иначе в базе только последние дни из раздела «Заказы»). */
  const covered = applied !== null && coverage !== null && coverage.from <= applied.from && coverage.to >= applied.to && (coverage.fbs || !applied.settings.fbs)
  const counted = useMemo<{ calc: SupplyCalc | null; error: string }>(() => {
    if (!(stock && applied && covered && data)) return { calc: null, error: '' }
    try {
      return { calc: supplyCalc(stock, data.orders, applied.settings, applied), error: '' }
    } catch (e) {
      return { calc: null, error: e instanceof Error ? e.message : String(e) }
    }
  }, [stock, applied, covered, data])
  const result = counted.calc?.screen ?? null

  if (supply.isLoading || (data && !form)) return <Loading text="Открываю расчёт поставки…" />
  if (supply.error || !data || !form) return <ErrorNote error={supply.error} onRetry={supply.refetch} />

  const window = supplyWindow(form, today)
  const tooLong = window.days > SUPPLY_MAX_DAYS
  const change = (patch: Partial<SupplySettings>) => {
    const next = normalizeSupply({ ...form, ...patch })
    setForm(next)
    setPref(id, 'supply', next).catch(fail)
  }
  /** «Рассчитать»: запомнить, с чем считаем, и попросить прочитать из кабинета заказы за период и остатки (свежее не перечитывается). */
  const calculate = (force = false) => {
    const next: SupplyApplied = { settings: form, from: window.from, to: window.to, at: new Date().toISOString() }
    setPref(id, 'supply_applied', next).then(() => {
      dataChanged()
      void command({ type: 'sync', what: 'supply', companyId: id, from: window.from, to: window.to, fbs: form.fbs, force })
    }, fail)
  }
  const changed = applied !== null && (applied.from !== window.from || applied.to !== window.to || JSON.stringify(applied.settings) !== JSON.stringify(form))
  const clusters = clusterList(form)
  const needGoods = result ? result.rows.filter((r) => r.deficit > 0).length : 0
  const byCluster = result ? supplyByCluster(result) : []
  const horizon = applied?.settings.horizon ?? form.horizon
  // плашки — как в MP Hub (ResultsTab): суммы по листу «Резерв под Ozon»
  const reserveRows = counted.calc?.calc.reserve ?? []
  const totals = {
    available: reserveRows.reduce((n, r) => n + r.available, 0),
    reserve: reserveRows.reduce((n, r) => n + r.reserve, 0),
    surplus: reserveRows.reduce((n, r) => n + r.surplus, 0),
    deficit: reserveRows.reduce((n, r) => n + r.deficit, 0),
    inDeficit: reserveRows.filter((r) => r.deficit > 0).length,
  }
  const buyout = counted.calc?.calc.total_buyout_pct ?? 0
  const report = () => {
    const calc = counted.calc
    if (calc && applied) saveBytes(`Расчёт поставки ${shop.name}.xlsx`, supplyWorkbook({ result: calc.calc, orders: calc.orders, refs: calc.refs, horizon: applied.settings.horizon, growth: applied.settings.growth, requests: applied.settings.requests }))
  }
  const templates = () => {
    const pack = counted.calc ? supplyTemplates(counted.calc.calc.distributions, counted.calc.refs) : null
    if (!pack) return toast.error('Довозить нечего: файлы заявки не нужны.')
    saveBytes(pack.name, pack.data, pack.files === 1 ? XLSX_MIME : 'application/zip')
    toast.success(pack.files === 1 ? 'Файл заявки сохранён' : `Сохранён архив: ${pack.files} ${plural(pack.files, 'файл', 'файла', 'файлов')} по кластерам`)
  }

  return (
    <Stack gap="md">
      <Row gap="md" wrap align="start">
        <Field label="Заказы считать за">
          {/* только период датами; пока даты не выбраны — показаны последние дни по сегодня */}
          <PeriodPicker label="Заказы считать за" from={window.from} to={window.to} max={today} onChange={(range) => range.from && range.to && change({ windowMode: 'range', windowFrom: range.from, windowTo: range.to })} />
        </Field>
        <NumberSetting label="Горизонт планирования" value={form.horizon} suffix="дн" onCommit={(horizon) => change({ horizon })} />
        <NumberSetting label="Коэффициент роста" value={form.growth} suffix="×" onCommit={(growth) => change({ growth })} />
        <Field label="Товар в заявках на поставку" hint="Вычитать ли его из поставки как уже едущий">
          <Select<RequestsMode> value={form.requests} options={REQUEST_OPTIONS} onChange={(requests) => change({ requests })} width="md" />
        </Field>
        <Field label="Кластеры">
          <Button icon="settings" onClick={() => setClustersOpen(true)}>
            {`возим в ${clusters.filter((c) => c.included).length} из ${clusters.length}`}
          </Button>
        </Field>
      </Row>
      <Row gap="lg" wrap justify="between" align="center">
        <Row gap="lg" wrap align="center">
          <Checkbox checked={form.fbs} onChange={(fbs) => change({ fbs })} label="Учитывать заказы FBS" />
          <Checkbox checked={form.byCluster} onChange={(byCluster) => change({ byCluster })} label="Считать потребность по каждому кластеру отдельно" />
          <Button variant="primary" icon="calc" disabled={job.running || tooLong} onClick={() => calculate()}>
            Рассчитать
          </Button>
        </Row>
        {applied ? <SyncControl job={job} loadedAt={stock?.loaded_at} onSync={() => calculate(true)} label="Перечитать кабинет" /> : null}
      </Row>
      <Text variant="small" tone="muted">
        Период заказов: {spanLabel(window.from, window.to)} — {window.days} {plural(window.days, 'день', 'дня', 'дней')}. Отменённые заказы в спрос не идут.
      </Text>
      <JobError job={job} onRetry={() => calculate()} />
      {tooLong ? <Banner tone="warning">Период длиннее {SUPPLY_MAX_DAYS} дней: выберите короче.</Banner> : null}
      {!applied ? (
        job.running ? (
          <Loading text="Считаем…" />
        ) : (
          <EmptyState icon="box" title="Задайте параметры и нажмите «Рассчитать»" text="Расширение само возьмёт из кабинета отчёты «Заказы» за период и «Управление остатками» и посчитает, сколько довезти. Кабинет Ozon должен быть открыт в соседней вкладке. Скачивать и загружать файлы не нужно." />
        )
      ) : counted.error ? (
        <Banner tone="negative">{counted.error}</Banner>
      ) : !result ? (
        job.running ? (
          <Loading text="Считаем…" />
        ) : (
          <EmptyState icon="box" title="Отчёты Ozon за период ещё не прочитаны" text="Откройте кабинет Ozon в соседней вкладке и нажмите «Рассчитать»." />
        )
      ) : (
        <>
          {changed ? <Banner tone="info">Параметры изменены, а на экране прежний расчёт: нажмите «Рассчитать».</Banner> : null}
          {coverage?.note ? <Banner tone="warning">{coverage.note}</Banner> : null}
          {applied.settings.requests === 'summary' && result.requests > 0 ? (
            <Banner tone="info">
              В заявках на поставку — {pieces(result.requests)} шт. Из поставки они не вычтены: выбрано «Только в сводке». Чтобы считать их уже едущими, выберите «Да: учитывать в резерве».
            </Banner>
          ) : null}
          <Text weight="bold">
            Расчёт: заказы за {spanLabel(result.from, result.to)} ({result.days} {plural(result.days, 'день', 'дня', 'дней')}), {applied.settings.fbs ? 'FBO и FBS' : 'только FBO'}, горизонт {horizon} дн{applied.settings.growth !== 1 ? `, рост ×${growthText(applied.settings.growth)}` : ''}
          </Text>
          <Grid columns="auto" min="sm" gap="sm">
            <StatCard label="Доступно" value={formatNumber(totals.available)} hint="доступно + готовим к продаже" />
            <StatCard label="Резерв Ozon" value={formatNumber(totals.reserve)} />
            <StatCard label="Излишки" value={formatNumber(totals.surplus)} />
            <StatCard label="Дефицит" value={formatNumber(totals.deficit)} negative={totals.deficit > 0} />
            <StatCard label="Артикулов в дефиците" value={formatNumber(totals.inDeficit)} />
            <StatCard label="Процент выкупа" value={`${formatNumber(buyout, 1)} %`} hint="доставлено ÷ (доставлено + отменено)" />
          </Grid>
          {result.byCluster && result.total !== totals.deficit ? (
            <Banner tone="info" title="Сумма по кластерам больше общего дефицита">
              {`Общий дефицит ${formatNumber(totals.deficit)} шт, сумма потребности по кластерам ${formatNumber(result.total)} шт. Разница — региональный перекос: излишки одних кластеров не покрывают нехватку других.`}
            </Banner>
          ) : null}
          <Row gap="md" wrap justify="between">
            <Tabs<TabId>
              label="Вид расчёта"
              value={tab}
              onChange={setTab}
              items={[
                { value: 'goods', label: 'По товарам', count: needGoods },
                { value: 'clusters', label: 'По кластерам', count: byCluster.length },
              ]}
            />
            <Row gap="sm" wrap>
              <Button icon="download" onClick={report}>
                Отчёт Excel
              </Button>
              <Button icon="download" variant="primary" disabled={result.total === 0} onClick={templates}>
                Файлы для заявки Ozon
              </Button>
            </Row>
          </Row>
          {tab === 'goods' ? <GoodsTable result={result} horizon={horizon} /> : <ClustersTable result={result} />}
          <Text variant="small" tone="muted">
            Считается по отчётам Ozon «Заказы» ({applied.settings.fbs ? 'FBO и FBS' : 'FBO'}) и «Управление остатками» — расширение берёт их из кабинета само. Каждый заказ идёт ровно одному кластеру: доставки, если в него возим; иначе тому, откуда Ozon его отгрузил, если в него возим; иначе ближайшему выбранному по дорогам. {result.byCluster ? 'Потребность считается отдельно по каждому кластеру: его заказы за период × рост × горизонт − остаток − едет.' : 'Общий дефицит товара делится между кластерами по долям заказов.'} Остаток — «Доступно к продаже» и «Готовим к продаже»; едет — «В поставках в пути» и «Возвращаются от покупателей»{result.requestsCounted ? `, а также «В заявках на поставку» (${pieces(result.requests)} шт)` : ''}. День заказа — как в отчёте Ozon (UTC). В спрос не вошли: отменённые — {pieces(result.orders.cancelled)} шт{result.orders.unknown ? `; товары, которых нет в остатках FBO, — ${pieces(result.orders.unknown)} шт` : ''}.{result.orders.noCluster ? ` Заказы, где Ozon не указал ни кластер доставки, ни кластер отгрузки (${pieces(result.orders.noCluster)} шт), разнесены по кластерам товара пропорционально его остальным заказам.` : ''} Саму заявку на поставку расширение не создаёт — только файлы для неё.
          </Text>
        </>
      )}
      {clustersOpen ? (
        <ClustersDialog
          clusters={clusters}
          onClose={() => setClustersOpen(false)}
          onSave={(edits) => {
            change({ clusters: edits })
            setClustersOpen(false)
          }}
        />
      ) : null}
    </Stack>
  )
}
