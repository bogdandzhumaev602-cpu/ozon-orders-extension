// Раздел «Заказы»: заказы FBO и FBS по предельной цене и цене реализации, отмены, расход на рекламу и ДРР. По умолчанию —
// выбранный магазин (графики, артикулы, отправления), рядом переключатель «Все магазины». Период — как в работающем
// расширении: «Сейчас» — снимок последнего сбора; остальное считается от дня сбора.
import { formatRelative } from '@format'
import { Banner, Button, DateRange, ErrorNote, Input, Loading, Row, SegmentedControl, Spinner, Stack, Text } from '@ui'
import { useEffect, useState } from 'react'
import { shiftDay } from '../../core/dates'
import { ORDERS_DEPTH, getOverview, getShops, getUnread, type ShopInfo } from '../../core/queries'
import { AllShops } from '../AllShops'
import { dayLabel, snapshotLabel, spanLabel, type Cancels } from '../calc'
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
  const mine = status.kind !== 'fill' && status.companyId === shop.company_id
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

/** Какой период просили дочитать последним: не вышло или остановили — само второй раз не просит, есть кнопка. */
let fillAsked = ''
let fillAskedAt = 0

/** Дочитывание выбранных дней, которых в базе ещё нет: просит само, показывает ход; не вышло — причина и «Повторить». */
function OrdersFill({ ids, period, day }: { ids: string[]; period: { from: string; to: string }; day: string }) {
  const status = useStatus()
  // за один день графики показывают неделю, которая им кончается, — дочитывается она вся
  const { from, to } = chartRange(period)
  const key = `${ids.join(',')}|${from}|${to}`
  const min = shiftDay(day, -ORDERS_DEPTH)
  const allowed = period.from >= min
  const unread = useQuery(`unread|${key}`, () => getUnread(key, ids, from, to), allowed && ids.length > 0)
  // дату набирают по цифрам и меняют концы периода по очереди: просьба уходит, когда выбор секунду не меняется
  const [settled, setSettled] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 1000)
    return () => clearTimeout(timer)
  }, [key])
  const filling = status.running && status.kind === 'fill'
  const need = allowed && unread.data?.key === key ? unread.data : null
  const load = () => {
    if (!need) return
    fillAsked = key
    fillAskedAt = Date.now()
    void command({ type: 'fill', companyIds: need.ids, from, to })
  }
  useEffect(() => {
    if (settled !== key || fillAsked === key || !need?.days.length || (status.running && !filling)) return
    load()
  })
  if (!allowed) return settled === key ? <Banner tone="info">Заказы можно посмотреть за последний год: выберите дату не раньше {min.split('-').reverse().join('.')}.</Banner> : null
  if (!need?.days.length) return null
  const span = need.days.length === 1 ? dayLabel(need.days[0]) : spanLabel(need.days[0], need.days[need.days.length - 1])
  // выбран один день: он может быть прочитан, а не хватает соседних дней недельного графика
  const chartOnly = !need.days.some((d) => d >= period.from && d <= period.to)
  // просьба ещё ждёт очереди: фоновая часть после неё ничего не начинала
  const waiting = fillAsked !== key || !status.startedAt || Date.parse(status.startedAt) < fillAskedAt
  if (filling || waiting) {
    return (
      <Banner
        tone="info"
        title={`Читаю из кабинета Ozon заказы за ${span}${filling ? ` — ${Math.round(status.fraction * 100)} %` : '…'}`}
        actions={
          filling ? (
            <Button size="sm" icon="x" onClick={() => void command({ type: 'cancel' })}>
              Остановить
            </Button>
          ) : null
        }
      >
        {chartOnly ? 'Нужны для графика за неделю, цифры за выбранный день уже полные.' : 'Пока не дочитаю, цифры за период неполные.'}
      </Banner>
    )
  }
  if (status.running || (status.kind === 'fill' && (status.outcome === 'ok' || !status.outcome))) return null
  const failed = status.kind === 'fill' && (status.outcome === 'login' || status.outcome === 'error')
  return (
    <Banner
      tone="warning"
      title={chartOnly ? `Нет заказов за ${span}: график за неделю неполный` : `Нет заказов за ${span}: цифры за период неполные`}
      actions={
        <Row gap="sm">
          {failed ? (
            <Button size="sm" onClick={openCabinet}>
              Открыть кабинет
            </Button>
          ) : null}
          <Button size="sm" variant="primary" icon="refresh" onClick={load}>
            {failed ? 'Повторить' : 'Дочитать'}
          </Button>
        </Row>
      }
    >
      {failed ? status.error : 'Чтение остановлено. Уже прочитанные дни сохранены.'}
    </Banner>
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
        {state.period === 'day' && shown && snapshot ? <Input type="date" aria-label="День" value={shown.to} min={shiftDay(snapshot.day, -ORDERS_DEPTH)} max={snapshot.day} onChange={(day) => update({ day })} /> : null}
        {state.period === 'range' && shown && snapshot ? <DateRange from={shown.from} to={shown.to} min={shiftDay(snapshot.day, -ORDERS_DEPTH)} max={snapshot.day} onChange={({ from, to }) => update({ from, to })} /> : null}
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
      {shown && snapshot && (state.period === 'day' || state.period === 'range') ? (
        <OrdersFill ids={state.view === 'all' ? (shops.data?.items ?? []).filter((s) => s.enabled).map((s) => s.company_id) : [shop.company_id]} period={shown} day={snapshot.day} />
      ) : null}
      {state.view === 'all' && overview.isLoading ? <Loading text="Читаем заказы…" /> : null}
      {state.view === 'all' && overview.error ? <ErrorNote error={overview.error} onRetry={overview.refetch} /> : null}
      {state.view === 'all' && overview.data ? <AllShops data={overview.data} cancels={state.cancels} onOpen={(id) => update({ view: 'shop', shopId: id })} /> : null}
      {state.view === 'shop' && !shown ? <Loading text="Читаем магазины…" /> : null}
      {state.view === 'shop' && shown ? <ShopView picker={false} shopId={shop.company_id} onPick={(id) => update({ shopId: id })} tab={state.tab} onTab={(tab) => update({ tab })} from={shown.from} to={shown.to} cancels={state.cancels} /> : null}
    </Stack>
  )
}
