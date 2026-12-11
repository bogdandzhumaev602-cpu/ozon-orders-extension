// Окно «Себестоимость товаров» на экране финотчёта: ввести в таблице, вставить две колонки из Excel или загрузить
// файл-шаблон. Хранится в расширении по артикулу; в кабинет Ozon не отправляется.
import { plural } from '@format'
import { Banner, Button, DataTable, EmptyState, Input, Loading, Modal, Row, SegmentedControl, Stack, Text, Textarea, useToast, type Column } from '@ui'
import { useEffect, useMemo, useState } from 'react'
import { putCosts } from '../../core/db'
import { costTemplate } from '../../core/exports'
import { matchCosts, parseMoney, pasteToTable, type CostImport } from '../../core/goods'
import { getGoods, type GoodsRow } from '../../core/hub'
import type { ShopInfo } from '../../core/queries'
import { command, dataChanged, useJob, useQuery } from '../data'
import { fileToTable, pickFile, saveBytes } from '../files'
import { JobError } from './common'

type Filter = 'missing' | 'all'

const costText = (kop: number | null): string => (kop === null ? '' : String(kop / 100).replace('.', ','))

/** Ячейка себестоимости: поле ввода, запись при выходе из поля или по Enter. Пустое поле убирает себестоимость. */
export function CostCell({ row, onSave }: { row: GoodsRow; onSave: (offer: string, kop: number | null) => Promise<void> }) {
  const [text, setText] = useState(costText(row.cost_kop))
  const [bad, setBad] = useState(false)
  useEffect(() => {
    setText(costText(row.cost_kop))
    setBad(false)
  }, [row.cost_kop])
  const commit = () => {
    const clean = text.trim()
    const kop = clean ? parseMoney(clean) : null
    if (clean && kop === null) return setBad(true)
    setBad(false)
    if (kop !== row.cost_kop) void onSave(row.offer_id, kop)
  }
  return (
    <Input
      size="sm"
      width="sm"
      inputMode="decimal"
      aria-label={`Себестоимость ${row.offer_id}`}
      placeholder="нет"
      suffix="₽"
      value={text}
      invalid={bad}
      sensitive
      onChange={(value) => {
        setText(value)
        setBad(false)
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') setText(costText(row.cost_kop))
      }}
    />
  )
}

/** Итог вставки или загрузки файла: что записано и что не распознано. */
export function importSummary(result: CostImport): string {
  const parts = [`Записана себестоимость: ${result.matched.length} ${plural(result.matched.length, 'товар', 'товара', 'товаров')}`]
  if (result.unknown.length) parts.push(`не найдено среди товаров: ${result.unknown.length}`)
  if (result.bad.length) parts.push(`не число: ${result.bad.length}`)
  return parts.join(' · ')
}

/** sold — артикулы, проданные за период отчёта без себестоимости: они в списке первыми. */
export function CostsDialog({ shop, sold, onClose }: { shop: ShopInfo; sold: string[]; onClose: () => void }) {
  const toast = useToast()
  const id = shop.company_id
  const goods = useQuery(`goods|${id}`, () => getGoods(id))
  const job = useJob('goods', id)
  const sync = () => void command({ type: 'sync', what: 'goods', companyId: id })
  const [filter, setFilter] = useState<Filter>('missing')
  const [pasting, setPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  const [report, setReport] = useState<CostImport | null>(null)
  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e))
  const all = useMemo(() => goods.data?.rows ?? [], [goods.data])
  const soldSet = useMemo(() => new Set(sold), [sold])
  /** Товар нужен отчёту: он в продаже или продавался за период. */
  const needed = (r: GoodsRow) => !r.archived || soldSet.has(r.offer_id)

  const save = async (offer: string, kop: number | null) => {
    try {
      await putCosts(id, [{ offer_id: offer, cost_kop: kop }])
      dataChanged()
    } catch (e) {
      fail(e)
    }
  }
  const apply = async (table: string[][]) => {
    const result = matchCosts(table, all)
    if (result.matched.length) {
      await putCosts(id, result.matched)
      dataChanged()
    }
    setReport(result)
    if (result.matched.length) toast.success(importSummary(result))
    return result
  }
  const upload = async () => {
    try {
      const file = await pickFile('.xlsx,.csv,.txt')
      if (file) await apply(await fileToTable(file))
    } catch (e) {
      fail(e)
    }
  }
  const paste = () =>
    void apply(pasteToTable(pasted)).then((result) => {
      if (result.matched.length || result.unknown.length || result.bad.length) {
        setPasting(false)
        setPasted('')
      } else toast.error('Не нашёл ни одной строки «артикул — себестоимость». Проверьте, что скопированы две колонки.')
    }, fail)
  const download = () => saveBytes(`Себестоимость ${shop.name}.xlsx`, costTemplate(all.filter((r) => !r.gone)))

  const columns = useMemo<Column<GoodsRow>[]>(
    () => [
      { key: 'offer_id', header: 'Артикул', code: true, sensitive: true, width: 'md', render: (r) => r.offer_id, sort: (r) => r.offer_id },
      { key: 'name', header: 'Название', truncate: 2, sensitive: true, render: (r) => r.name, sort: (r) => r.name },
      { key: 'cost', header: 'Себестоимость, ₽', align: 'end', render: (r) => <CostCell row={r} onSave={save} />, sort: (r) => r.cost_kop ?? -1 },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  )
  const wanted = all.filter(needed)
  const missing = wanted.filter((r) => r.cost_kop === null)
  const rows = (filter === 'missing' ? missing : all).slice().sort((a, b) => Number(soldSet.has(b.offer_id)) - Number(soldSet.has(a.offer_id)))

  return (
    <Modal
      open
      size="xl"
      title="Себестоимость товаров"
      description="За одну штуку, в рублях. Введите в таблице (Enter или переход к другому полю — записано), вставьте две колонки из Excel или загрузите файл."
      onClose={onClose}
      footer={
        <Row gap="sm" justify="end">
          <Button variant="primary" onClick={onClose}>
            Готово
          </Button>
        </Row>
      }
    >
      <Stack gap="md">
        <Row gap="sm" wrap justify="between">
          <Text>
            С себестоимостью: {wanted.length - missing.length} из {wanted.length} {plural(wanted.length, 'товара', 'товаров', 'товаров')}
          </Text>
          <Row gap="sm" wrap>
            <Button size="sm" icon="refresh" disabled={job.running} onClick={sync}>
              Обновить список товаров
            </Button>
            <Button size="sm" icon="download" disabled={all.length === 0} onClick={download}>
              Скачать шаблон
            </Button>
            <Button size="sm" icon="upload" disabled={all.length === 0} onClick={() => void upload()}>
              Загрузить файл
            </Button>
            <Button size="sm" icon="copy" disabled={all.length === 0} onClick={() => setPasting(!pasting)}>
              Вставить из Excel
            </Button>
          </Row>
        </Row>
        <JobError job={job} onRetry={sync} />
        {pasting ? (
          <Stack gap="sm">
            <Text variant="small" tone="muted">
              Выделите в Excel две колонки — артикул (или SKU) и себестоимость — скопируйте и вставьте сюда. Заголовок не обязателен.
            </Text>
            <Textarea mono rows={8} value={pasted} onChange={setPasted} placeholder={'ART-1\t350\nART-2\t1 250,50'} aria-label="Артикул и себестоимость" />
            <Row gap="sm">
              <Button variant="primary" size="sm" disabled={!pasted.trim()} onClick={paste}>
                Записать
              </Button>
              <Button size="sm" onClick={() => setPasting(false)}>
                Отмена
              </Button>
            </Row>
          </Stack>
        ) : null}
        {report && (report.unknown.length || report.bad.length) ? (
          <Banner
            tone="warning"
            title={importSummary(report)}
            actions={
              <Button size="sm" onClick={() => setReport(null)}>
                Понятно
              </Button>
            }
          >
            {report.unknown.length ? <Text as="p">Нет такого артикула или SKU: {report.unknown.slice(0, 12).join(', ')}{report.unknown.length > 12 ? ` и ещё ${report.unknown.length - 12}` : ''}.</Text> : null}
            {report.bad.length ? <Text as="p">Себестоимость не число: {report.bad.slice(0, 8).join('; ')}{report.bad.length > 8 ? ` и ещё ${report.bad.length - 8}` : ''}.</Text> : null}
          </Banner>
        ) : null}
        {goods.isLoading ? (
          <Loading text="Читаем товары…" />
        ) : all.length === 0 ? (
          job.running ? (
            <Loading text="Считаем…" />
          ) : (
            <EmptyState icon="tag" title="Списка товаров пока нет" text="Откройте кабинет Ozon в соседней вкладке и нажмите «Обновить список товаров»: расширение прочитает артикулы магазина." />
          )
        ) : (
          <DataTable
            label="Себестоимость товаров"
            columns={columns}
            rows={rows}
            rowKey={(r) => r.offer_id}
            search={{ placeholder: 'Артикул, SKU или название', text: (r) => `${r.offer_id} ${r.skus.join(' ')} ${r.name}` }}
            toolbar={
              <SegmentedControl<Filter>
                label="Какие товары"
                size="sm"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'missing', label: `Без себестоимости${missing.length ? ` · ${missing.length}` : ''}` },
                  { value: 'all', label: 'Все товары' },
                ]}
              />
            }
            paging="client"
            pageSize={15}
            rowTone={(r) => (soldSet.has(r.offer_id) && r.cost_kop === null ? 'warning' : r.archived ? 'muted' : undefined)}
            empty={{ icon: 'check', title: filter === 'missing' ? 'Себестоимость заполнена у всех товаров' : 'Ничего не найдено' }}
          />
        )}
      </Stack>
    </Modal>
  )
}
