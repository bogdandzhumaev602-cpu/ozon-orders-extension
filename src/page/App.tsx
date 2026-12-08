// Страница «Подробнее» (перенос ui/index.tsx из MP Hub): заказы FBO и FBS по предельной цене и цене реализации, отмены и
// ДРР по магазинам, которые вы открывали в кабинете. Страница только читает базу расширения и в кабинет не ходит: данные
// обновляются в окне расширения (значок на панели), когда в активной вкладке открыт кабинет seller.ozon.ru. Период общий для всех видов: по умолчанию «Сейчас» — снимок на момент
// последнего сбора (день и время берутся из данных, не из часов компьютера); «Вчера», «7 дней», «День» и «Период» тоже
// считаются от дня сбора. «С отменами / Без отмен» — на экране без перерасчёта базы.
import { DateRange, ErrorNote, Input, Loading, PageHeader, Row, SegmentedControl, Stack, Tabs, Text } from '@ui'
import { getOverview, getShops } from '../core/queries'
import { AllShops } from './AllShops'
import { SettingsView } from './SettingsView'
import { ShopView } from './ShopView'
import { ShopsTab } from './ShopsTab'
import { ThemeToggle } from './ThemeToggle'
import { useQuery } from './data'
import { useEffect } from 'react'
import { chartRange, periodOf, useScreenState, type PeriodId, type ViewId } from './state'
import { snapshotLabel, spanLabel, type Cancels } from './calc'

const PERIODS: { value: PeriodId; label: string; title?: string }[] = [
  { value: 'now', label: 'Сейчас', title: 'Последний сбор: день и время, на которые собраны данные' },
  { value: 'yesterday', label: 'Вчера' },
  { value: 'week', label: '7 дней' },
  { value: 'day', label: 'День' },
  { value: 'range', label: 'Период' },
]

export function App() {
  const [state, update] = useScreenState()
  // «Подробнее» из окна расширения открывает страницу с адресом #shop=<id компании>
  useEffect(() => {
    const shop = new URLSearchParams(location.hash.slice(1)).get('shop')
    if (shop) {
      update({ view: 'shop', shopId: shop })
      history.replaceState(null, '', location.pathname)
    }
  }, [update])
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
  const withPeriod = state.view === 'all' || state.view === 'shop'

  return (
    <Stack gap="md">
      <PageHeader
        title="Заказы и ДРР"
        help={
          <Stack gap="xs">
            <Text variant="small">
              Заказы расширение берёт из кабинета продавца Ozon (FBO и FBS), расход на рекламу — из «Продвижения», под вашим входом в этом браузере. Главная цифра — по предельной цене (это цена продавца); рядом по цене реализации — для сверки с главной Ozon. Дни считаются по Москве, как в кабинете Ozon.
            </Text>
            <Text variant="small">«С отменами» совпадает с главной Ozon; «Без отмен» убирает отменённые отправления. ДРР = расход / выручка по предельной цене.</Text>
            <Text variant="small">Расширение только читает кабинет: ничего в нём не меняет. Данные обновляются в окне расширения: откройте нужный магазин в кабинете seller.ozon.ru и нажмите на значок расширения.</Text>
          </Stack>
        }
        actions={<ThemeToggle />}
        summary="Обновляется в окне расширения: откройте магазин в кабинете Ozon и нажмите на значок расширения"
      />
      <Tabs<ViewId>
        label="Вид"
        value={state.view}
        onChange={(view) => update({ view })}
        items={[
          { value: 'all', label: 'Все магазины' },
          { value: 'shop', label: 'Магазин' },
          { value: 'shops', label: 'Магазины Ozon' },
          { value: 'settings', label: 'Настройки' },
        ]}
      />
      {withPeriod ? (
        <Row gap="md" wrap>
          <SegmentedControl<PeriodId> label="Период" value={state.period} onChange={pick} options={PERIODS} />
          {state.period === 'day' && shown && snapshot ? (
            <Input type="date" aria-label="День" value={shown.to} min={snapshot.first ?? undefined} max={snapshot.day} onChange={(day) => update({ day })} />
          ) : null}
          {state.period === 'range' && shown && snapshot ? (
            <DateRange from={shown.from} to={shown.to} min={snapshot.first ?? undefined} max={snapshot.day} onChange={({ from, to }) => update({ from, to })} />
          ) : null}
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
      ) : null}
      {state.view === 'shops' ? <ShopsTab /> : null}
      {state.view === 'settings' ? <SettingsView /> : null}
      {state.view === 'all' && overview.isLoading ? <Loading text="Читаем заказы…" /> : null}
      {state.view === 'all' && overview.error ? <ErrorNote error={overview.error} onRetry={overview.refetch} /> : null}
      {state.view === 'all' && overview.data ? <AllShops data={overview.data} cancels={state.cancels} onOpen={(id) => update({ view: 'shop', shopId: id })} /> : null}
      {state.view === 'shop' && !shown ? <Loading text="Читаем магазины…" /> : null}
      {state.view === 'shop' && shown ? (
        <ShopView shopId={state.shopId} onPick={(id) => update({ shopId: id })} tab={state.tab} onTab={(tab) => update({ tab })} from={shown.from} to={shown.to} cancels={state.cancels} />
      ) : null}
    </Stack>
  )
}
