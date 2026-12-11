// «Магазин» (перенос ui/ShopView.tsx из MP Hub; кнопка «Подробнее», период с главной; графики за один день — 7 дней,
// кончающихся им): выбор магазина и вкладки «Графики», «По артикулам», «Отправления». Считается только открытая вкладка.
// Кнопка «Excel (CSV)» сохраняет отправления периода файлом: он открывается в Excel.
import { Button, EmptyState, ErrorNote, Loading, Row, SearchSelect, Stack, Tabs, useToast } from '@ui'
import { useMemo, useState } from 'react'
import { getShops, postingsCsv } from '../core/queries'
import { spanLabel, type Cancels } from './calc'
import { useQuery } from './data'
import { DaysTab } from './DaysTab'
import { PostingsTab } from './PostingsTab'
import { SkusTab } from './SkusTab'
import { chartRange, type TabId } from './state'

function ExportCsv({ shopId, name, from, to }: { shopId: string; name: string; from: string; to: string }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      const blob = new Blob([await postingsCsv(shopId, from, to)], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `Заказы ${name.replace(/[\\/:*?"<>|]+/g, ' ').trim()} ${spanLabel(from, to)}.csv`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button icon="download" loading={busy} onClick={() => void save()}>
      Excel (CSV)
    </Button>
  )
}

export function ShopView({
  picker = true,
  shopId,
  onPick,
  tab,
  onTab,
  from,
  to,
  cancels,
}: {
  /** Показывать свой выбор магазина (в оболочке с общим переключателем магазина он не нужен). */
  picker?: boolean
  shopId: string | null
  onPick: (id: string) => void
  tab: TabId
  onTab: (tab: TabId) => void
  from: string
  to: string
  cancels: Cancels
}) {
  const shops = useQuery('shops', () => getShops())
  const usable = useMemo(() => (shops.data?.items ?? []).filter((s) => s.enabled), [shops.data])
  if (shops.isLoading) return <Loading text="Читаем магазины…" />
  if (shops.error || !shops.data) return <ErrorNote error={shops.error} onRetry={shops.refetch} />
  if (usable.length === 0) {
    return <EmptyState icon="store" title="Нет магазинов для показа" text="Нажмите «Обновить»: расширение найдёт магазины в кабинете Ozon. Убранные магазины возвращаются во вкладке «Магазины Ozon»." />
  }
  const current = usable.find((s) => s.company_id === shopId) ?? usable[0]
  const id = current.company_id
  // Страницы таблиц (поиск, сортировка, номер страницы) сбрасываются при смене магазина и периода: у них свой ключ.
  const scope = `${id}|${from}|${to}`
  const chart = chartRange({ from, to })
  return (
    <Stack gap="md">
      <Row gap="md" wrap justify="between">
        <Row gap="md" wrap>
          {picker ? <SearchSelect searchable aria-label="Магазин" sensitive="Магазин" value={id} options={usable.map((s) => ({ value: s.company_id, label: s.name }))} onChange={(v) => onPick(String(v))} /> : null}
          <Tabs
            label="Разделы магазина"
            value={tab}
            onChange={onTab}
            items={[
              { value: 'days', label: 'Графики' },
              { value: 'skus', label: 'По артикулам' },
              { value: 'postings', label: 'Отправления' },
            ]}
          />
        </Row>
        <ExportCsv key={scope} shopId={id} name={current.name} from={from} to={to} />
      </Row>
      {tab === 'days' ? <DaysTab shopId={id} from={chart.from} to={chart.to} period={{ from, to }} cancels={cancels} /> : null}
      {tab === 'skus' ? <SkusTab key={scope} shopId={id} from={from} to={to} cancels={cancels} /> : null}
      {tab === 'postings' ? <PostingsTab key={scope} shopId={id} from={from} to={to} /> : null}
    </Stack>
  )
}
