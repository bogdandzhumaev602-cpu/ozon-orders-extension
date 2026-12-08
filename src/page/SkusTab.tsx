// «По артикулам» (перенос ui/SkusTab.tsx из MP Hub): группировка, поиск, сортировка и страницы считаются по базе расширения.
import { getSkus } from '../core/queries'
import { useQuery, useSort } from './data'
import { formatPercent } from '@format'
import { DataTable, type Column } from '@ui'
import { useMemo, useState } from 'react'
import { money, pieces, view, type Cancels } from './calc'
import type { SkuRow } from './types'

const PAGE = 50

export function SkusTab({ shopId, from, to, cancels }: { shopId: string; from: string; to: string; cancels: Cancels }) {
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const sorting = useSort(() => setOffset(0))
  const params = { q: query, net: cancels === 'without', offset, limit: PAGE, ...sorting.params }
  const page = useQuery(`skus|${shopId}|${from}|${to}|${JSON.stringify(params)}`, () => getSkus(shopId, from, to, params))

  const columns = useMemo<Column<SkuRow>[]>(
    () => [
      { key: 'offer_id', header: 'Артикул', sortKey: 'offer_id', sticky: true, sensitive: true, code: true, render: (r) => r.offer_id || '—' },
      { key: 'sku', header: 'SKU', sortKey: 'sku', sensitive: true, render: (r) => r.sku || '—' },
      { key: 'qty', header: 'Шт', sortKey: 'qty', numeric: true, align: 'end', render: (r) => pieces(view(r, cancels).qty) },
      { key: 'limit', header: 'По предельной', sortKey: 'limit', numeric: true, align: 'end', render: (r) => money(view(r, cancels).limit) },
      { key: 'sold', header: 'По реализации', sortKey: 'sold', numeric: true, align: 'end', render: (r) => money(view(r, cancels).sold) },
      {
        key: 'avg',
        header: 'Средняя предельная',
        numeric: true,
        align: 'end',
        render: (r) => {
          const v = view(r, cancels)
          return v.qty > 0 ? money(Math.round(v.limit / v.qty)) : '—'
        },
      },
      { key: 'cancel', header: 'Доля отмен', numeric: true, align: 'end', render: (r) => (r.qty > 0 ? formatPercent(r.qty_c / r.qty, 1) : '—') },
    ],
    [cancels],
  )

  return (
    <DataTable
      label="Заказы по артикулам"
      columns={columns}
      rows={page.data?.items ?? []}
      rowKey={(r) => r.offer_id}
      loading={page.isLoading}
      error={page.error}
      onRetry={() => void page.refetch()}
      onSearch={(q) => {
        setQuery(q)
        setOffset(0)
      }}
      searchValue={query}
      searchPlaceholder="Артикул или SKU"
      paging={{ total: page.data?.total ?? 0, offset, limit: PAGE, onChange: setOffset }}
      {...sorting.tableProps}
      empty={{ icon: 'box', title: 'За этот период заказов нет', text: 'Выберите другой период или обновите данные.' }}
    />
  )
}

