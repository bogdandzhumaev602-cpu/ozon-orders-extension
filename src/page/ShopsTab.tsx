// «Магазины Ozon»: компании из кабинета (список берётся при обновлении из страницы кабинета). Здесь магазин можно
// выключить («Обновлять») или удалить вместе с его данными. Сопоставления с магазинами MP Hub в расширении нет: магазин —
// это сама компания Ozon.
import { formatRelative } from '@format'
import { Badge, ConfirmDialog, DataTable, ErrorNote, IconButton, Stack, Switch, Text, useToast, type Column } from '@ui'
import { useMemo, useState } from 'react'
import { deleteShop, setShopEnabled } from '../core/db'
import { getShops, type ShopInfo } from '../core/queries'
import { dataChanged, useQuery } from './data'

export function ShopsTab() {
  const toast = useToast()
  const shops = useQuery('shops', () => getShops())
  const [removing, setRemoving] = useState<ShopInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))

  const columns = useMemo<Column<ShopInfo>[]>(
    () => [
      { key: 'name', header: 'Магазин', sensitive: true, render: (s) => s.name, sort: (s) => s.name },
      { key: 'company_id', header: 'ID компании', sensitive: true, code: true, render: (s) => s.company_id },
      {
        key: 'state',
        header: 'Состояние',
        render: (s) =>
          !s.reachable ? (
            <Badge tone="warning">нет в этом входе Ozon</Badge>
          ) : s.last_error ? (
            <Badge tone="warning">с предупреждением</Badge>
          ) : s.updated_at ? (
            <Badge tone="positive">обновлён</Badge>
          ) : (
            <Badge tone="neutral">не обновлялся</Badge>
          ),
      },
      { key: 'updated', header: 'Обновлено', width: 'date', render: (s) => (s.updated_at ? formatRelative(s.updated_at) : '—') },
      { key: 'since', header: 'Данные с', width: 'date', render: (s) => (s.data_since ? s.data_since.split('-').reverse().join('.') : '—') },
      {
        key: 'enabled',
        header: 'Обновлять',
        render: (s) => <Switch checked={s.enabled} label={s.enabled ? 'да' : 'нет'} onChange={(on) => void setShopEnabled(s.company_id, on).then(dataChanged, fail)} />,
      },
      { key: 'remove', header: '', width: 'check', align: 'end', render: (s) => <IconButton icon="trash" size="sm" label="Удалить магазин и его данные" onClick={() => setRemoving(s)} /> },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  if (shops.error) return <ErrorNote error={shops.error} onRetry={shops.refetch} />
  const confirmRemove = () => {
    if (!removing) return
    setBusy(true)
    deleteShop(removing.company_id)
      .then(() => {
        toast.success(`Магазин «${removing.name}» и его данные удалены.`)
        setRemoving(null)
        dataChanged()
      }, fail)
      .finally(() => setBusy(false))
  }
  return (
    <Stack gap="md">
      <Text variant="small" tone="muted">
        Магазины появляются сами после «Обновить»: это компании, доступные вашему входу в кабинет Ozon. Выключенный магазин не обновляется и не показывается; собранное остаётся.
      </Text>
      <DataTable
        label="Магазины Ozon"
        columns={columns}
        rows={shops.data?.items ?? []}
        rowKey={(s) => s.company_id}
        loading={shops.isLoading}
        empty={{ icon: 'store', title: 'Магазинов пока нет', text: 'Нажмите «Обновить»: расширение найдёт магазины в кабинете Ozon.' }}
      />
      <ConfirmDialog open={removing !== null} title="Удалить магазин?" confirmLabel="Удалить" loading={busy} onConfirm={confirmRemove} onCancel={() => setRemoving(null)}>
        <Text>
          Удалятся все собранные заказы, расход и итоги обновлений магазина «<Text as="span" sensitive>{removing?.name ?? ''}</Text>» в этом браузере. Если магазин есть в кабинете, он вернётся при следующем обновлении, но
          данные начнутся заново.
        </Text>
      </ConfirmDialog>
    </Stack>
  )
}
