// «Все магазины» (перенос ui/AllShops.tsx из MP Hub): каждый магазин за выбранный период (по умолчанию снимок последнего
// сбора) — карточки друг под другом; мини-график карточки — выручка по дням периода (за один день — за 7 дней), «Подробнее» —
// графики. Карточки переставляются за ручку ⠿ (порядок хранится в базе расширения); «Убрать» отключает магазин: карточка
// пропадает, заказы по нему не собираются (вернуть — «Настройки» → «Обновлять»). Всё приходит одним расчётом
// (getOverview): карточки и ряды мини-графиков; «с отменами / без» считается здесь же.
import { formatRelative } from '@format'
import { reorderShops, setShopEnabled } from '../core/db'
import { dataChanged } from './data'
import { Banner, Button, Card, CardHeader, ConfirmDialog, EmptyState, Grid, IconButton, Row, Sortable, Sparkline, Stack, StatCard, Text, useToast } from '@ui'
import { useState, type ReactNode } from 'react'
import { dailyValues, drrHint, formatSpp, sppOf, drrOf, formatDrr, limitComparison, money, moneyKop, pieces, schemesLabel, sourceLabel, view, type Cancels } from './calc'
import type { Compare, Metric, Overview, PreviousInfo, ShopCard, SpendInfo, Totals } from './types'

interface Block {
  totals: Totals
  prev: Totals
  daily: Record<Metric, number[]>
  spend: SpendInfo
  compare: Compare
}

/** СПП справа от суммы по предельной: подпись мелко, процент крупнее. */
function Spp({ value }: { value: number | null }) {
  return (
    <Stack gap="none" align="end">
      <Text variant="caption">
        СПП
      </Text>
      <Text variant="lead" weight="bold">
        {formatSpp(value)}
      </Text>
    </Stack>
  )
}

/** Пять показателей блока: по предельной (с изменением и СПП), по реализации, заказано, расход, ДРР. Ровно пять карточек встают в один ряд. */
function Stats({ block, cancels, previous }: { block: Block; cancels: Cancels; previous: PreviousInfo }) {
  const now = view(block.totals, cancels)
  const compared = limitComparison(now.limit, block.prev, cancels, block.compare, previous)
  const drr = drrOf(block.spend, block.totals, cancels)
  const spendHint = sourceLabel(block.spend)
  return (
    <Grid columns="auto" min="sm" gap="sm">
      <StatCard label="По предельной цене" value={money(now.limit)} aside={<Spp value={sppOf(now.limit, now.sold)} />} delta={compared.delta} deltaTone={compared.tone} hint={compared.hint} highlighted />
      <StatCard label="По цене реализации" value={money(now.sold)} hint="для сверки с главной Ozon" />
      <StatCard label="Заказано, шт" value={pieces(now.qty)} hint={`отмен: ${pieces(now.cancelledQty)} шт`} />
      <StatCard label="Расход на рекламу" value={moneyKop(block.spend.kop)} hint={spendHint || undefined} />
      <StatCard label="ДРР" value={formatDrr(drr)} hint={drrHint(block.spend)} />
    </Grid>
  )
}

function updatedText(card: ShopCard): string {
  if (!card.refreshed || !card.updated_at) return 'Ещё не обновлялось'
  return `обновлено ${formatRelative(card.updated_at)}`
}

interface ShopBlockProps {
  card: ShopCard
  cancels: Cancels
  previous: PreviousInfo
  onOpen: (id: string) => void
  onHide: (card: ShopCard) => void
  handle: ReactNode
}

function ShopBlock({ card, cancels, previous, onOpen, onHide, handle }: ShopBlockProps) {
  const many = card.daily.limit.length > 1
  const values = many ? dailyValues(card.daily.limit, card.daily.limit_c, cancels) : dailyValues(card.trend.limit, card.trend.limit_c, cancels)
  return (
    <Card>
      <Stack gap="md">
        <CardHeader
          title={<Text as="span" weight="bold" sensitive>{card.name}</Text>}
          subtitle={`${schemesLabel(card.schemes)} · ${updatedText(card)}`}
          actions={
            <Row gap="md">
              <Sparkline values={values} width={180} height={36} label={many ? 'Выручка по предельной цене по дням периода' : 'Выручка по предельной цене за 7 дней'} />
              <Button size="sm" variant="ghost" iconRight="external" onClick={() => onOpen(card.id)}>
                Подробнее
              </Button>
              <IconButton icon="eye-off" size="sm" label="Убрать магазин: карточка пропадёт, заказы по нему не будут собираться" onClick={() => onHide(card)} />
              {handle}
            </Row>
          }
        />
        {card.last_error ? (
          <Banner tone="warning" title="Последнее обновление прошло не гладко">
            {card.last_error}
          </Banner>
        ) : null}
        {card.refreshed ? (
          <Stats block={card} cancels={cancels} previous={previous} />
        ) : (
          <Text tone="muted">Заказов пока нет: выберите этот магазин сверху и нажмите «Обновить заказы» (кабинет Ozon должен быть открыт в соседней вкладке).</Text>
        )}
      </Stack>
    </Card>
  )
}

/** Карточки в порядке, который пользователь только что выставил (пока сервер не вернул новый ответ — без мигания). */
function arranged(shops: ShopCard[], order: string[] | null): ShopCard[] {
  if (!order) return shops
  const place = new Map(order.map((id, i) => [id, i]))
  return [...shops].sort((a, b) => (place.get(a.id) ?? order.length) - (place.get(b.id) ?? order.length))
}

export function AllShops({ data, cancels, onOpen }: { data: Overview & { any_shops: boolean }; cancels: Cancels; onOpen: (id: string) => void }) {
  const toast = useToast()
  const [order, setOrder] = useState<string[] | null>(null)
  const [hiding, setHiding] = useState<ShopCard | null>(null)
  const [busy, setBusy] = useState(false)
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
  const reorder = (keys: (string | number)[]) => {
    const ids = keys.map(String)
    setOrder(ids)
    reorderShops(ids).then(dataChanged, (e: unknown) => {
      setOrder(null)
      fail(e)
    })
  }
  const confirmHide = () => {
    if (!hiding) return
    setBusy(true)
    setShopEnabled(hiding.id, false)
      .then(() => {
        toast.success(`Магазин «${hiding.name}» убран: заказы по нему больше не собираются.`)
        setHiding(null)
        dataChanged()
      }, fail)
      .finally(() => setBusy(false))
  }
  return (
    <Stack gap="lg">
      {data.shops.length === 0 ? (
        <EmptyState
          icon="chart"
          title={data.any_shops ? 'Все магазины убраны' : 'Данных пока нет'}
          text={
            data.any_shops
              ? 'Вернуть магазин можно в «Настройках»: в списке магазинов включить «Обновлять».'
              : 'Откройте кабинет seller.ozon.ru в соседней вкладке: расширение увидит ваши магазины.'
          }
        />
      ) : (
        <Sortable items={arranged(data.shops, order)} getKey={(card) => card.id} onReorder={reorder} handleLabel="Переместить карточку магазина">
          {(card, handle) => <ShopBlock card={card} cancels={cancels} previous={data.previous} onOpen={onOpen} onHide={setHiding} handle={handle} />}
        </Sortable>
      )}
      <ConfirmDialog open={hiding !== null} title="Убрать магазин?" confirmLabel="Убрать" loading={busy} onConfirm={confirmHide} onCancel={() => setHiding(null)}>
        <Text>
          Карточка «<Text as="span" sensitive>{hiding?.name ?? ''}</Text>» пропадёт, заказы и расход по этому магазину перестанут собираться. Уже собранное не удаляется. Вернуть можно в «Настройках»: в списке магазинов включить «Обновлять».
        </Text>
      </ConfirmDialog>
    </Stack>
  )
}
