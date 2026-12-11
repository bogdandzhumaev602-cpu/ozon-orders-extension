// Раздел «Заказы»: заказы FBO и FBS по предельной цене и цене реализации, отмены, расход на рекламу и ДРР. По умолчанию —
// выбранный магазин (графики, артикулы, отправления), рядом переключатель «Все магазины». Период — как в работающем
// расширении: «Сейчас» — снимок последнего сбора; остальное считается от дня сбора.
import { formatRelative } from '@format'
import { Banner, Button, DateRange, ErrorNote, Input, Loading, Row, SegmentedControl, Spinner, Stack, Text } from '@ui'
import { getOverview, getShops, type ShopInfo } from '../../core/queries'
import { AllShops } from '../AllShops'
import { snapshotLabel, spanLabel, type Cancels } from '../calc'
import { command, useAutoSync, useQuery, useSettings, useStatus } from '../data'
import { ShopView } from '../ShopView'
import { chartRange, periodOf, type PeriodId, type ScreenState, type ViewId } from '../state'
import { openCabinet } from './common'

const PERIODS: { value: PeriodId; label: string; title?: string }[] = [
  { value: 'now', label: 'Сейчас', title: 'Последний сбор: день и время, на которые собраны данные' },
  { value: 'yesterday', label: 'Вчера' },
  { value: 'week', label: '7 дней' },
  { value: 'day', label: 'День' },
  { value: 'range', label: 'Период' },
]

/** Обновление заказов и расхода магазина: кнопка, ход и сбой. Само обновляет, если данные старше, чем задано в настройках. */
export function OrdersRefresh({ shop }: { shop: ShopInfo }) {
  const status = useStatus()
  const settings = useSettings()
  const mine = status.companyId === shop.company_id
  const refresh = () => void command({ type: 'refresh', companyId: shop.company_id, name: shop.name })
  const stale = settings.staleMinutes > 0 && (!shop.updated_at || Date.now() - Date.parse(shop.updated_at) > settings.staleMinutes * 60_000)
  useAutoSync(`orders:${shop.company_id}`, stale && !status.running, refresh)
  return (
    <Stack gap="sm">
      <Row gap="sm" wrap>
        {status.running && mine ? (
          <Row gap="xs">
            <Spinner size="sm" />
            <Text tone="muted" variant="small">
              {status.text || 'Читаю заказы…'}
            </Text>
          </Row>
        ) : (
          <Text tone="muted" variant="small">
            {shop.updated_at ? `заказы из кабинета: ${formatRelative(shop.updated_at)}` : 'заказы ещё не загружались'}
          </Text>
        )}
        {status.running && mine ? (
          <Button size="sm" icon="x" onClick={() => void command({ type: 'cancel' })}>
            Остановить
          </Button>
        ) : (
          <Button size="sm" icon="refresh" disabled={status.running} onClick={refresh}>
            Обновить заказы
          </Button>
        )}
      </Row>
      {!status.running && mine && (status.outcome === 'login' || status.outcome === 'error') ? (
        <Banner
          tone="warning"
          title="Заказы не обновились"
          actions={
            <Button size="sm" onClick={openCabinet}>
              Открыть кабинет
            </Button>
          }
        >
          {status.error}
        </Banner>
      ) : null}
      {!status.running && mine && status.outcome === 'ok' && status.result?.warnings.length ? <Banner tone="info">{status.result.warnings.join(' ')}</Banner> : null}
    </Stack>
  )
}

export function OrdersSection({ shop, state, update }: { shop: ShopInfo; state: ScreenState; update: (patch: Partial<ScreenState>) => void }) {
  const shops = useQuery('shops', () => getShops())
  const live = state.period === 'now'
  const known = shops.data?.snapshot
  const period = known ? periodOf(state, known.day) : null
  const overviewKey = live ? 'now' : period ? `${period.from}|${period.to}` : ''
  const overview = useQuery(`overview|${overviewKey}`, () => getOverview(live || !period ? undefined : period), state.view === 'all' && (live || Boolean(period)))
  const snapshot = (state.view === 'all' ? overview.data?.snapshot : undefined) ?? known
  const shown = snapshot ? periodOf(state, snapshot.day) : null
  const pick = (value: PeriodId) => {
    if (!snapshot) return update({ period: value })
    const current = periodOf(state, snapshot.day)
    // «День» и «Период» открываются на том, что уже было на экране
    if (value === 'day' && !state.day) return update({ period: value, day: current.to })
    if (value === 'range' && !(state.from && state.to)) return update({ period: value, ...chartRange(current) })
    update({ period: value })
  }
  return (
    <Stack gap="md">
      <Row gap="md" wrap justify="between">
        <SegmentedControl<ViewId>
          label="Что показывать"
          value={state.view}
          onChange={(view) => update({ view })}
          options={[
            { value: 'shop', label: 'Этот магазин' },
            { value: 'all', label: 'Все магазины', title: 'Все магазины рядом: заказы, расход и ДРР' },
          ]}
        />
        <OrdersRefresh shop={shop} />
      </Row>
      <Row gap="md" wrap>
        <SegmentedControl<PeriodId> label="Период" value={state.period} onChange={pick} options={PERIODS} />
        {state.period === 'day' && shown && snapshot ? <Input type="date" aria-label="День" value={shown.to} min={snapshot.first ?? undefined} max={snapshot.day} onChange={(day) => update({ day })} /> : null}
        {state.period === 'range' && shown && snapshot ? <DateRange from={shown.from} to={shown.to} min={snapshot.first ?? undefined} max={snapshot.day} onChange={({ from, to }) => update({ from, to })} /> : null}
        {shown && !live ? <Text weight="bold">{spanLabel(shown.from, shown.to)}</Text> : null}
        {snapshot ? (
          <Text weight={live ? 'bold' : undefined} tone={live ? undefined : 'muted'}>
            {snapshotLabel(snapshot)}
          </Text>
        ) : null}
        <SegmentedControl<Cancels>
          label="Отмены"
          value={state.cancels}
          onChange={(cancels) => update({ cancels })}
          options={[
            { value: 'with', label: 'С отменами', title: 'Как на главной Ozon' },
            { value: 'without', label: 'Без отмен' },
          ]}
        />
      </Row>
      {state.view === 'all' && overview.isLoading ? <Loading text="Читаем заказы…" /> : null}
      {state.view === 'all' && overview.error ? <ErrorNote error={overview.error} onRetry={overview.refetch} /> : null}
      {state.view === 'all' && overview.data ? <AllShops data={overview.data} cancels={state.cancels} onOpen={(id) => update({ view: 'shop', shopId: id })} /> : null}
      {state.view === 'shop' && !shown ? <Loading text="Читаем магазины…" /> : null}
      {state.view === 'shop' && shown ? <ShopView picker={false} shopId={shop.company_id} onPick={(id) => update({ shopId: id })} tab={state.tab} onTab={(tab) => update({ tab })} from={shown.from} to={shown.to} cancels={state.cancels} /> : null}
    </Stack>
  )
}
