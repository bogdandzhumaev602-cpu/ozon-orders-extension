// «Отправления» (перенос ui/PostingsTab.tsx из MP Hub): постраничная таблица, поиск по номеру и артикулу, фильтры статуса и схемы.
import { getPostings } from '../core/queries'
import { useQuery, useSort } from './data'
import { Badge, DataTable, type Column } from '@ui'
import { useMemo, useState } from 'react'
import { dayLabel, moneyKop2, pieces, SCHEME_NAMES } from './calc'
import type { PostingRow } from './types'

const PAGE = 50

export function PostingsTab({ shopId, from, to }: { shopId: string; from: string; to: string }) {
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [filters, setFilters] = useState<Record<string, string>>({})
  const sorting = useSort(() => setOffset(0))
  const params = { q: query, status: filters.status || '', scheme: filters.scheme || '', offset, limit: PAGE, ...sorting.params }
  const page = useQuery(`postings|${shopId}|${from}|${to}|${JSON.stringify(params)}`, () => getPostings(shopId, from, to, params))
  const labels = useMemo(() => new Map((page.data?.statuses ?? []).map((s) => [s.value, s.label])), [page.data?.statuses])

  const columns = useMemo<Column<PostingRow>[]>(
    () => [
      { key: 'order_day', header: 'День', sortKey: 'order_day', render: (r) => dayLabel(r.order_day), width: 'sm' },
      { key: 'posting_number', header: 'Отправление', sortKey: 'posting_number', sensitive: true, code: true, render: (r) => r.posting_number },
      {
        key: 'scheme',
        header: 'Схема',
        width: 'xs',
        render: (r) => SCHEME_NAMES[r.scheme] ?? r.scheme.toUpperCase(),
        filter: { label: 'Схема', options: [{ value: 'fbo', label: 'FBO' }, { value: 'fbs', label: 'FBS' }] },
      },
      {
        key: 'status',
        header: 'Статус',
        width: 'status',
        sortKey: 'status',
        render: (r) => <Badge tone={r.status.startsWith('cancel') ? 'negative' : r.status === 'delivered' ? 'positive' : 'neutral'}>{labels.get(r.status) ?? (r.status || '—')}</Badge>,
        filter: { label: 'Статус', options: (page.data?.statuses ?? []).map((s) => ({ value: s.value, label: s.label })) },
      },
      { key: 'offer_id', header: 'Артикул', sortKey: 'offer_id', sensitive: true, code: true, render: (r) => r.offer_id || r.sku || '—' },
      { key: 'qty', header: 'Шт', sortKey: 'qty', numeric: true, align: 'end', width: 'narrow', render: (r) => pieces(r.qty) },
      { key: 'price_limit', header: 'Предельная за шт', sortKey: 'price_limit', numeric: true, align: 'end', render: (r) => moneyKop2(r.price_limit_kop) },
      { key: 'price_sold', header: 'Реализация за шт', sortKey: 'price_sold', numeric: true, align: 'end', render: (r) => moneyKop2(r.price_sold_kop) },
    ],
    [labels, page.data?.statuses],
  )

  return (
    <DataTable
      label="Отправления"
      columns={columns}
      rows={page.data?.items ?? []}
      rowKey={(r) => `${r.posting_number}|${r.sku}|${r.offer_id}`}
      loading={page.isLoading}
      error={page.error}
      onRetry={() => void page.refetch()}
      onSearch={(q) => {
        setQuery(q)
        setOffset(0)
      }}
      searchValue={query}
      searchPlaceholder="Номер отправления, заказа или артикул"
      filters={filters}
      onFilterChange={(next) => {
        setFilters(next)
        setOffset(0)
      }}
      paging={{ total: page.data?.total ?? 0, offset, limit: PAGE, onChange: setOffset }}
      {...sorting.tableProps}
      empty={{ icon: 'list', title: 'Отправлений не найдено', text: 'Измените период, поиск или фильтры.' }}
    />
  )
}
