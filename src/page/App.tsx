// Страница расширения — «Ozon Хаб»: разделы — Заказы (основной), Финотчёт, Расчёт
// поставки, Товары. Сверху выбирается магазин; всё на странице — про него. Данные расширение читает из открытой пользователем
// вкладки кабинета seller.ozon.ru (фоновая часть), страница только показывает базу расширения и считает.
// Расширение только смотрит: в кабинете ничего не меняется.
import { Banner, Button, EmptyState, ErrorNote, Loading, PageHeader, Row, SearchSelect, Stack, Tabs, Text } from '@ui'
import { useEffect } from 'react'
import { getShops } from '../core/queries'
import { SettingsView } from './SettingsView'
import { ShopsTab } from './ShopsTab'
import { ThemeToggle } from './ThemeToggle'
import { command, useCabinet, useJob, useQuery } from './data'
import { FinanceSection } from './sections/Finance'
import { OrdersSection } from './sections/Orders'
import { SupplySection } from './sections/Supply'
import { openCabinet } from './sections/common'
import { SECTION_IDS, useScreenState, type SectionId } from './state'

const checkShops = () => void command({ type: 'sync', what: 'shops' })

export function App() {
  const [state, update] = useScreenState()
  // окно расширения открывает страницу с адресом #section=<раздел>&shop=<id компании>
  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1))
    const shop = params.get('shop')
    const section = params.get('section') as SectionId | null
    if (shop || section) {
      update({ ...(shop ? { shopId: shop } : {}), ...(section && SECTION_IDS.includes(section) ? { section } : {}), view: 'shop' })
      history.replaceState(null, '', location.pathname)
    }
  }, [update])
  // страница открылась — фоновая часть смотрит, какие магазины есть в открытом кабинете
  useEffect(checkShops, [])
  const shops = useQuery('shops', () => getShops())
  const cabinet = useCabinet()
  const job = useJob('shops')
  const usable = (shops.data?.items ?? []).filter((s) => s.enabled)
  const shop = usable.find((s) => s.company_id === state.shopId) ?? usable.find((s) => s.company_id === cabinet?.current) ?? usable[0] ?? null
  const cabinetProblem = !job.running && (job.outcome === 'no-cabinet' || job.outcome === 'login' || job.outcome === 'error')
  const go = (section: SectionId) => update({ section })

  return (
    <Stack gap="md">
      <PageHeader
        title={
          <Row gap="sm">Ozon Хаб</Row>
        }
        summary="Данные — из вашего кабинета seller.ozon.ru, открытого в соседней вкладке. Расширение только смотрит: в кабинете ничего не меняется"
        help={
          <Stack gap="xs">
            <Text variant="small">Сверху выбирается магазин — всё на странице про него. Переключать магазин в самом кабинете не нужно: достаточно, чтобы кабинет был открыт под вашим входом. Сами обновляются только заказы; финотчёт и расчёт поставки читаются из кабинета по кнопке «Рассчитать».</Text>
            <Text variant="small">Данные расширение читает из кабинета и хранит в этом браузере. Себестоимость и налог — только в расширении, в Ozon они не отправляются.</Text>
          </Stack>
        }
        actions={
          <Row gap="sm">
            {usable.length ? (
              <SearchSelect searchable={usable.length > 5} aria-label="Магазин" sensitive="Магазин" value={shop?.company_id ?? ''} options={usable.map((s) => ({ value: s.company_id, label: s.name, hint: s.company_id === cabinet?.current ? 'открыт в кабинете' : undefined }))} onChange={(v) => update({ shopId: String(v) })} />
            ) : null}
            <ThemeToggle />
          </Row>
        }
      />
      <Tabs<SectionId>
        label="Раздел"
        value={state.section}
        onChange={go}
        items={[
          { value: 'orders', label: 'Заказы', icon: 'list' },
          { value: 'finance', label: 'Финотчёт', icon: 'calc' },
          { value: 'supply', label: 'Расчёт поставки', icon: 'box' },
          { value: 'settings', label: 'Настройки', icon: 'settings' },
        ]}
      />
      {cabinetProblem && state.section !== 'settings' ? (
        <Banner
          tone="warning"
          title={job.outcome === 'no-cabinet' ? 'Кабинет Ozon не открыт' : job.outcome === 'login' ? 'Нужен вход в кабинет Ozon' : 'Не получилось прочитать кабинет'}
          actions={
            <Row gap="sm">
              <Button size="sm" onClick={openCabinet}>
                Открыть кабинет
              </Button>
              <Button size="sm" icon="refresh" onClick={checkShops}>
                Проверить снова
              </Button>
            </Row>
          }
        >
          {job.outcome === 'no-cabinet' ? 'На экране — то, что было прочитано раньше. Чтобы обновить, откройте seller.ozon.ru в соседней вкладке этого браузера (пароль и проверки — только вы сами) и нажмите «Проверить снова».' : job.error}
        </Banner>
      ) : null}
      {state.section === 'settings' ? (
        <Stack gap="lg">
          <ShopsTab />
          <SettingsView />
        </Stack>
      ) : shops.isLoading ? (
        <Loading text="Читаем магазины…" />
      ) : shops.error ? (
        <ErrorNote error={shops.error} onRetry={shops.refetch} />
      ) : !shop ? (
        job.running || !job.outcome ? (
          <Loading text="Смотрю, какие магазины есть в кабинете Ozon…" />
        ) : (
          <EmptyState
            icon="store"
            title="Магазинов пока нет"
            text="Откройте кабинет Ozon (seller.ozon.ru) в соседней вкладке и нажмите «Проверить снова»: расширение увидит ваши магазины. Убранные магазины возвращаются в «Настройках»."
            action={
              <Row gap="sm">
                <Button variant="primary" onClick={openCabinet}>
                  Открыть кабинет
                </Button>
                <Button icon="refresh" onClick={checkShops}>
                  Проверить снова
                </Button>
              </Row>
            }
          />
        )
      ) : (
        <>
          {state.section === 'orders' ? <OrdersSection key={shop.company_id} shop={shop} state={state} update={update} /> : null}
          {state.section === 'finance' ? <FinanceSection key={shop.company_id} shop={shop} /> : null}
          {state.section === 'supply' ? <SupplySection key={shop.company_id} shop={shop} /> : null}
        </>
      )}
    </Stack>
  )
}
