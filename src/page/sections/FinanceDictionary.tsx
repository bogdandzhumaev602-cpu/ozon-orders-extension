// «Финотчёт» → «Неопознанное» и «Словарь» — как в MP Hub (modules/pnl/ui/UnknownBinding.tsx и DictionaryTab.tsx):
// привязка новых видов начислений к статьям словаря (по строкам или всё выделенное в одну подстатью, через план с
// подтверждением знака) и сам словарь магазина: статьи, подстатьи, сопоставления, экспорт и импорт, сброс, базовый.
import { Badge, Banner, Button, Card, CardHeader, Checkbox, ConfirmDialog, DataTable, Divider, ErrorNote, Field, Grid, HelpTip, Input, Loading, Modal, Row, Select, Stack, Switch, Text, useToast, type Column, type RowKey } from '@ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { UnknownCharge } from '../../core/pnl'
import type { PnlSectionCfg, PnlSub } from '../../core/pnl'
import {
  SUB_NEW,
  addMatch,
  addSection,
  addSub,
  applyPlan,
  clearBase,
  deleteMatch,
  deleteSection,
  deleteSub,
  dictionaryCounts,
  editDictionary,
  extendDictionaryFromBase,
  getBase,
  getDictionary,
  makeBase,
  planBinding,
  replaceDictionary,
  resetDictionary,
  signWarning,
  unknownUid,
  updateMatch,
  updateSection,
  updateSub,
  type BindStep,
  type BindTarget,
  type Sections,
} from '../../core/pnlDict'
import type { ShopInfo } from '../../core/queries'
import { dataChanged, useQuery } from '../data'
import { saveBytes } from '../files'

const money = (rub: number): string => `${rub.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₽`
const num = (n: number): string => n.toLocaleString('ru-RU')
const sortedSections = (sections: Sections): [string, PnlSectionCfg][] => Object.entries(sections).sort((a, b) => (a[1].order ?? 999) - (b[1].order ?? 999))

/** Правка словаря: при ошибке — сообщение, при успехе — пересчёт экрана. */
function useDictionaryEdit(companyId: string) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<unknown>, after?: () => void): Promise<boolean> => {
    setBusy(true)
    try {
      await action()
      dataChanged()
      after?.()
      return true
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const edit = (change: (sections: Sections) => void, after?: () => void) => run(() => editDictionary(companyId, change), after)
  return { busy, run, edit }
}

// ---------- неопознанные ----------

interface UnknownRow extends UnknownCharge {
  uid: string
}

export function UnknownBinding({ shop, unknown }: { shop: ShopInfo; unknown: UnknownCharge[] }) {
  const id = shop.company_id
  const toast = useToast()
  const dictionary = useQuery(`pnl_dict|${id}`, () => getDictionary(id))
  const { busy, edit } = useDictionaryEdit(id)
  const rows = useMemo<UnknownRow[]>(() => unknown.map((u) => ({ ...u, uid: unknownUid(u.group, u.type) })), [unknown])
  const [picked, setPicked] = useState<ReadonlySet<RowKey>>(new Set())
  const [targets, setTargets] = useState<Record<string, BindTarget>>({})
  const [oneOpen, setOneOpen] = useState(false)
  const [one, setOne] = useState<BindTarget>({ section_id: '', sub_id: SUB_NEW, new_label: 'Прочее неопознанное' })
  const [plan, setPlan] = useState<{ plan: BindStep[]; problems: string[] } | null>(null)
  const [confirmSign, setConfirmSign] = useState(false)
  const sections = useMemo(() => sortedSections(dictionary.data?.sections ?? {}), [dictionary.data])
  const usable = useMemo(() => sections.filter(([, s]) => s.kind !== 'ignore'), [sections])
  const compatible = (amount: number) => usable.filter(([, s]) => s.kind === (amount >= 0 ? 'income' : 'expense'))
  const ordered = (amount: number) => [...compatible(amount), ...usable.filter(([, s]) => s.kind !== (amount >= 0 ? 'income' : 'expense'))]
  const targetOf = (u: UnknownRow): BindTarget => targets[u.uid] ?? { section_id: compatible(u.amount)[0]?.[0] ?? '', sub_id: '', new_label: u.type }
  const setTarget = (u: UnknownRow, patch: Partial<BindTarget>) => setTargets((current) => ({ ...current, [u.uid]: { ...targetOf(u), ...patch } }))
  const mismatches = plan ? plan.plan.filter((s) => s.sign_mismatch).length : 0

  const request = (items: UnknownRow[], chosen: Record<string, BindTarget>) => {
    if (!dictionary.data) return
    setConfirmSign(false)
    setPlan(planBinding(dictionary.data.sections, items, chosen))
  }
  const pickedItems = rows.filter((u) => picked.has(u.uid))
  const byRows = () => {
    const chosen: Record<string, BindTarget> = {}
    for (const u of pickedItems) {
      const t = targetOf(u)
      if (t.sub_id) chosen[u.uid] = t
    }
    request(pickedItems, chosen)
  }
  const inOne = () => {
    const chosen: Record<string, BindTarget> = {}
    for (const u of pickedItems) chosen[u.uid] = one
    setOneOpen(false)
    request(pickedItems, chosen)
  }
  const confirm = () => {
    if (!plan) return
    const steps = plan.plan
    let applied = 0
    void edit(
      (s) => {
        // знак суммы сверяется заново по текущему словарю: несовпадение — только с отметкой «Подтверждаю»
        const bad = steps.filter((step) => signWarning(s[step.section_id]?.kind, step.amount))
        if (bad.length && !confirmSign) throw new Error(`Знак суммы не совпадает с видом статьи у типов: ${bad.length}. Подтвердите привязку в окне плана.`)
        applied = applyPlan(s, steps)
      },
      () => {
        setPlan(null)
        setPicked(new Set())
        setTargets({})
        toast.success(`Привязано типов: ${applied}. Отчёт пересчитан по словарю.`)
      },
    )
  }

  const columns: Column<UnknownRow>[] = [
    {
      key: 'type',
      header: 'Группа → тип начисления',
      width: 'wide',
      render: (u) => (
        <Stack gap="xs">
          <Row gap="sm">
            <Badge tone={u.amount >= 0 ? 'positive' : 'negative'}>{u.amount >= 0 ? 'ДОХОД' : 'РАСХОД'}</Badge>
            <Text weight="bold">{`${u.group || '(пусто)'} → ${u.type || '(пусто)'}`}</Text>
          </Row>
          <Text variant="caption" tone="muted">{`строк: ${num(u.count)}, SKU: ${num(u.skus_count)}`}</Text>
        </Stack>
      ),
    },
    { key: 'amount', header: 'Сумма, ₽', width: 'md', align: 'end', numeric: true, sensitive: true, render: (u) => money(u.amount) },
    {
      key: 'section',
      header: 'Раздел',
      width: 'lg',
      render: (u) => {
        const options = ordered(u.amount).map(([sid, s]) => ({ value: sid, label: `${s.title} · ${s.kind === 'income' ? 'доход' : 'расход'}` }))
        if (!options.length) return <Text tone="warning" variant="small">Нет ни одной статьи: создайте её во вкладке «Словарь».</Text>
        const chosen = targetOf(u).section_id
        const warning = signWarning(dictionary.data?.sections[chosen]?.kind, u.amount)
        return (
          <Stack gap="xs">
            <Select aria-label="Раздел" value={chosen} options={options} onChange={(v) => setTarget(u, { section_id: v, sub_id: '' })} width="full" />
            {warning ? <Text tone="warning" variant="caption">{warning}</Text> : null}
          </Stack>
        )
      },
    },
    {
      key: 'sub',
      header: 'Подстатья',
      width: 'lg',
      render: (u) => {
        const t = targetOf(u)
        const subs = Object.entries(dictionary.data?.sections[t.section_id]?.subcategories ?? {}).map(([sid, s]) => ({ value: sid, label: s.label }))
        return (
          <Stack gap="xs">
            <Select aria-label="Подстатья" value={t.sub_id} placeholder="— не выбрано —" options={[{ value: SUB_NEW, label: '(создать новую)' }, ...subs]} onChange={(v) => setTarget(u, { sub_id: v })} width="full" />
            {t.sub_id === SUB_NEW ? <Input aria-label="Название новой подстатьи" value={t.new_label} onChange={(v) => setTarget(u, { new_label: v })} placeholder="Название новой подстатьи" /> : null}
          </Stack>
        )
      },
    },
    {
      key: 'bind',
      header: '',
      width: 'md',
      align: 'end',
      render: (u) => {
        const t = targetOf(u)
        return (
          <Button size="sm" icon="plus" disabled={!t.sub_id || busy} onClick={() => request([u], { [u.uid]: t })}>
            Привязать
          </Button>
        )
      },
    },
  ]

  if (dictionary.error) return <ErrorNote error={dictionary.error} onRetry={dictionary.refetch} />
  if (!dictionary.data) return <Loading text="Открываю словарь…" />
  if (!rows.length) return <Banner tone="positive" title="Все типы начислений опознаны">Каждая строка отчёта попала в статью словаря.</Banner>
  return (
    <Stack gap="md">
      <Row gap="xs">
        <Text variant="small" tone="muted">
          Привяжите типы к подстатьям словаря — отчёт сразу пересчитается.
        </Text>
        <HelpTip>Сначала идут разделы, подходящие по знаку суммы. Если выбрать другой, будет предупреждение: плюс в расходной статье уменьшит расход, минус в доходной уменьшит доход. Словарь изменится только после подтверждения.</HelpTip>
      </Row>
      <DataTable
        label="Неопознанные типы начислений"
        columns={columns}
        rows={rows}
        rowKey={(u) => u.uid}
        pageSize={10}
        selection={{
          selected: picked,
          onChange: (next) => setPicked(next),
          actions: (
            <Row gap="sm" wrap>
              <Button size="sm" variant="primary" disabled={busy} onClick={byRows}>
                Применить выбор по строкам
              </Button>
              <Button size="sm" onClick={() => setOneOpen(true)}>
                Всё выделенное — в одну подстатью…
              </Button>
            </Row>
          ),
        }}
      />
      <Modal
        open={oneOpen}
        title="Всё выделенное — в одну подстатью"
        description="Удобно для остатков, которые целиком идут в «Прочее»."
        onClose={() => setOneOpen(false)}
        footer={
          <Row gap="sm" justify="end">
            <Button onClick={() => setOneOpen(false)}>Отмена</Button>
            <Button variant="primary" disabled={!one.section_id || !one.sub_id} onClick={inOne}>
              Показать план
            </Button>
          </Row>
        }
      >
        <Stack gap="md">
          <Field label="Раздел" hint="Если у каких-то типов знак суммы не совпадает с видом статьи, это видно в плане и привязка потребует подтверждения.">
            <Select value={one.section_id} placeholder="Выберите раздел" options={usable.map(([sid, s]) => ({ value: sid, label: `${s.title} · ${s.kind === 'income' ? 'доход' : 'расход'}` }))} onChange={(v) => setOne({ ...one, section_id: v, sub_id: SUB_NEW })} width="full" />
          </Field>
          <Field label="Подстатья">
            <Select value={one.sub_id} options={[{ value: SUB_NEW, label: '(создать новую)' }, ...Object.entries(dictionary.data.sections[one.section_id]?.subcategories ?? {}).map(([sid, s]) => ({ value: sid, label: s.label }))]} onChange={(v) => setOne({ ...one, sub_id: v })} width="full" />
          </Field>
          {one.sub_id === SUB_NEW ? (
            <Field label="Название новой подстатьи">
              <Input value={one.new_label} onChange={(v) => setOne({ ...one, new_label: v })} />
            </Field>
          ) : null}
        </Stack>
      </Modal>
      <Modal
        open={plan !== null}
        title="Подтвердите привязку"
        size="lg"
        locked={busy}
        onClose={() => setPlan(null)}
        footer={
          <Row gap="sm" justify="end">
            <Button onClick={() => setPlan(null)} disabled={busy}>
              Отмена
            </Button>
            <Button variant="primary" loading={busy} disabled={!plan || plan.plan.length === 0 || (mismatches > 0 && !confirmSign)} onClick={confirm}>
              Применить
            </Button>
          </Row>
        }
      >
        {plan ? (
          <Stack gap="md">
            <Text tone="muted">Словарь ещё не изменён. Проверьте список.</Text>
            {plan.plan.length ? (
              <Stack gap="xs">
                <Text weight="bold">{`Будет привязано: ${plan.plan.length}`}</Text>
                {plan.plan.map((step) => (
                  <Stack key={step.uid} gap="none">
                    <Text variant="small">{`${step.group} → ${step.type} (${money(step.amount)}) — ${step.section_title} / ${step.sub_label}${step.create ? ' (новая)' : ''}`}</Text>
                    {step.sign_mismatch ? <Text variant="caption" tone="warning">{step.sign_warning ?? 'Знак суммы не совпадает с видом статьи'}</Text> : null}
                  </Stack>
                ))}
              </Stack>
            ) : (
              <Banner tone="warning" title="Привязывать нечего">Все выбранные типы пропущены, причины ниже.</Banner>
            )}
            {plan.problems.length ? (
              <Stack gap="xs">
                <Text weight="bold" tone="warning">{`Будет пропущено: ${plan.problems.length}`}</Text>
                {plan.problems.map((p) => (
                  <Text key={p} variant="small">
                    {p}
                  </Text>
                ))}
              </Stack>
            ) : null}
            {mismatches > 0 ? (
              <Banner tone="warning" title={`Знак суммы не совпадает с видом статьи: ${mismatches}`}>
                <Stack gap="sm">
                  <Text>Такая привязка уменьшит расход или доход вместо того, чтобы увеличить. Это нормально для сторно (возврат вознаграждения, отмена начисления), но проверьте список.</Text>
                  <Checkbox checked={confirmSign} onChange={setConfirmSign} label="Подтверждаю привязку типов с несовпадающим знаком" />
                </Stack>
              </Banner>
            ) : null}
          </Stack>
        ) : null}
      </Modal>
    </Stack>
  )
}

// ---------- словарь ----------

const KIND_OPTIONS = [
  { value: 'income', label: 'Доход' },
  { value: 'expense', label: 'Расход' },
  { value: 'ignore', label: 'Не учитывать' },
]
const QTY_OPTIONS = [
  { value: 'sold', label: 'Считать проданные' },
  { value: 'returned', label: 'Считать возвращённые' },
]
const SOURCE_LABELS: Record<string, string> = { default: 'стандартный', base: 'из базового словаря', user: 'изменён вами' }

type Edit = ReturnType<typeof useDictionaryEdit>

/** Поле, которое сохраняет значение при уходе из него или по Enter (и только если оно изменилось). */
function EditableText({ value, onCommit, label, placeholder, numeric }: { value: string | number; onCommit: (value: string) => void; label: string; placeholder?: string; numeric?: boolean }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = () => {
    if (text !== String(value)) onCommit(text)
  }
  return <Input aria-label={label} value={text} placeholder={placeholder} inputMode={numeric ? 'numeric' : undefined} onChange={setText} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
}

export function DictionaryTab({ shop }: { shop: ShopInfo }) {
  const id = shop.company_id
  const toast = useToast()
  const dictionary = useQuery(`pnl_dict|${id}`, () => getDictionary(id))
  const base = useQuery('pnl_dict_base', () => getBase())
  const api = useDictionaryEdit(id)
  const [asking, setAsking] = useState<'reset' | 'import' | 'make-base' | 'extend' | 'clear-base' | null>(null)
  const [picked, setPicked] = useState<File | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  if (dictionary.error) return <ErrorNote error={dictionary.error} onRetry={dictionary.refetch} />
  if (!dictionary.data) return <Loading text="Читаем словарь…" />
  const data = dictionary.data
  const counts = dictionaryCounts(data.sections)
  const baseInfo = base.data ?? null
  const baseFrom = baseInfo ? `из магазина «${baseInfo.from}» от ${new Date(baseInfo.updated_at).toLocaleDateString('ru-RU')}` : ''
  const close = () => setAsking(null)

  const exportFile = () => saveBytes(`config_${shop.name.replace(/[\\/:*?"<>|]+/g, '-')}.json`, new TextEncoder().encode(JSON.stringify({ sections: data.sections }, null, 2)), 'application/json')
  const importFile = async () => {
    if (!picked) return
    let parsed: unknown
    try {
      parsed = JSON.parse(await picked.text())
    } catch {
      close()
      toast.error('Файл не прочитался как JSON. Нужен файл словаря — тот, что сохраняет кнопка «Экспорт».')
      return
    }
    void api.run(
      () => replaceDictionary(id, parsed),
      () => {
        setPicked(null)
        close()
        toast.success('Словарь заменён')
      },
    )
  }

  return (
    <Stack gap="lg">
      <Card>
        <CardHeader
          title={`Словарь статей: ${shop.name}`}
          subtitle="Словарь у каждого магазина свой"
          help="В какую статью попадает каждая пара «группа услуг + тип начисления» из отчёта. Словарь у каждого магазина свой."
          actions={<Badge tone={data.source === 'user' ? 'accent' : 'neutral'}>{SOURCE_LABELS[data.source] ?? data.source}</Badge>}
        />
        <Stack gap="md">
          <Row gap="xs">
            <Text variant="small" tone="muted">{`Статей: ${num(counts.sections)}, подстатей: ${num(counts.subcategories)}, сопоставлений: ${num(counts.matches)}.`}</Text>
            <HelpTip>Порядок статей в отчёте задаёт поле «Порядок». Тип начисления, которого нет в словаре, попадает в «Неопознанное»: привяжите его на вкладке «Неопознанное».</HelpTip>
          </Row>
          <Row gap="sm" wrap>
            <Button icon="download" onClick={exportFile}>
              Экспорт словаря (JSON)
            </Button>
            <Button icon="upload" onClick={() => fileInput.current?.click()}>
              Импорт из JSON
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                if (file.size > 5 * 1024 ** 2) return toast.error('Файл больше 5 МБ — это не похоже на словарь.')
                setPicked(file)
                setAsking('import')
              }}
            />
            <Button icon="undo" onClick={() => setAsking('reset')}>
              {baseInfo ? 'Сбросить к базовому' : 'Сбросить к стандартному'}
            </Button>
          </Row>
          <Row gap="sm" wrap>
            <Button icon="copy" onClick={() => setAsking('make-base')}>
              Сделать базовым для всех магазинов Ozon
            </Button>
            <Button icon="plus" disabled={!baseInfo} onClick={() => setAsking('extend')}>
              Дополнить из базового
            </Button>
          </Row>
          {baseInfo ? (
            <Banner
              tone="info"
              title={`Базовый словарь: ${baseFrom}`}
              actions={
                <Button size="sm" variant="ghost" icon="x" onClick={() => setAsking('clear-base')}>
                  Убрать
                </Button>
              }
            >
              Магазины, у которых словарь ещё не меняли, берут его вместо стандартного. «Сбросить» возвращает к нему.
            </Banner>
          ) : null}
        </Stack>
      </Card>

      {sortedSections(data.sections).map(([sid, section]) => (
        <SectionCard key={sid} id={sid} section={section} api={api} />
      ))}
      <AddSection api={api} />

      <ConfirmDialog open={asking === 'reset'} title={baseInfo ? 'Сбросить словарь к базовому?' : 'Сбросить словарь к стандартному?'} tone="danger" confirmLabel="Сбросить" loading={api.busy} onCancel={close} onConfirm={() => void api.run(() => resetDictionary(id), () => { close(); toast.success(baseInfo ? 'Словарь сброшен к базовому' : 'Словарь сброшен') })}>
        <Text>{baseInfo ? `Словарь этого магазина станет таким же, как базовый (${baseFrom}); все ваши правки пропадут. Отчёт пересчитается по нему.` : 'Все ваши правки словаря этого магазина пропадут. Отчёт пересчитается по стандартному словарю.'}</Text>
      </ConfirmDialog>
      <ConfirmDialog open={asking === 'make-base'} title="Сделать этот словарь базовым для всех магазинов Ozon?" confirmLabel="Сделать базовым" loading={api.busy} onCancel={close} onConfirm={() => void api.run(() => makeBase(id, shop.name), () => { close(); toast.success('Словарь стал базовым') })}>
        <Stack gap="sm">
          <Text>{`Снимок словаря магазина «${shop.name}» будет сохранён как базовый. Магазины, у которых словарь ещё не меняли, получат его вместо стандартного, а «Сбросить» вернёт словарь к нему.`}</Text>
          {baseInfo ? <Text variant="small" tone="muted">{`Прежний базовый словарь (${baseFrom}) будет заменён.`}</Text> : null}
          <Text variant="small" tone="muted">Словари, которые вы уже меняли, не изменятся.</Text>
        </Stack>
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === 'extend'}
        title="Дополнить словарь из базового?"
        confirmLabel="Дополнить"
        loading={api.busy}
        onCancel={close}
        onConfirm={() => {
          let added = { sections: 0, subcategories: 0, matches: 0 }
          void api.run(
            async () => {
              added = await extendDictionaryFromBase(id)
            },
            () => {
              close()
              toast.success(added.matches + added.subcategories + added.sections === 0 ? 'Дополнять нечего: всё из базового уже есть' : `Добавлено пар: ${num(added.matches)} (статей: ${num(added.sections)}, подстатей: ${num(added.subcategories)})`)
            },
          )
        }}
      >
        <Text>{`Из базового словаря (${baseFrom}) добавятся только статьи, подстатьи и пары «группа → тип», которых в словаре этого магазина ещё нет. То, что уже привязано, не меняется.`}</Text>
      </ConfirmDialog>
      <ConfirmDialog open={asking === 'clear-base'} title="Убрать базовый словарь?" tone="danger" confirmLabel="Убрать" loading={api.busy} onCancel={close} onConfirm={() => void api.run(() => clearBase(), () => { close(); toast.success('Базовый словарь убран') })}>
        <Text>Магазины без своих правок снова будут брать стандартный словарь, а «Сбросить» вернёт к стандартному. Словари, которые вы меняли, не изменятся.</Text>
      </ConfirmDialog>
      <ConfirmDialog open={asking === 'import'} title="Заменить словарь файлом?" tone="danger" confirmLabel="Заменить" loading={api.busy} onCancel={() => { close(); setPicked(null) }} onConfirm={() => void importFile()}>
        <Stack gap="sm">
          <Text>{`Текущий словарь магазина будет заменён содержимым файла «${picked?.name ?? ''}». Отчёт пересчитается по нему.`}</Text>
          <Text variant="small" tone="muted">Подходит файл словаря, сохранённый кнопкой «Экспорт».</Text>
        </Stack>
      </ConfirmDialog>
    </Stack>
  )
}

function SectionCard({ id, section, api }: { id: string; section: PnlSectionCfg; api: Edit }) {
  const [asking, setAsking] = useState(false)
  const subs = Object.entries(section.subcategories ?? {})
  return (
    <Card>
      <CardHeader
        title={section.title}
        subtitle={`id: ${id} · подстатей: ${subs.length}`}
        help={
          section.kind === 'income' || id === 'returns'
            ? id === 'returns'
              ? 'Налог «доходы» уменьшают только подстатьи с отметкой «Уменьшает налоговую базу» (возврат выручки и партнёрских программ), как в «Отчёте о реализации» Ozon. Возвращённые баллы и сборы за возвраты базу не уменьшают.'
              : 'Доходы этой статьи входят в маржу и в налоговую базу. Отметка «Не облагать налогом» оставляет подстатью в марже, но убирает её из налоговой базы.'
            : undefined
        }
        actions={
          <Button size="sm" variant="ghost" icon="trash" onClick={() => setAsking(true)}>
            Удалить статью
          </Button>
        }
      />
      <Stack gap="md">
        <Grid template="main-side" align="start">
          <Field label="Название статьи">
            <EditableText label="Название статьи" value={section.title} onCommit={(v) => void api.edit((s) => updateSection(s, id, { title: v }))} />
          </Field>
          <Row gap="md" wrap align="end">
            <Field label="Тип">
              <Select aria-label="Тип статьи" value={section.kind} options={KIND_OPTIONS} onChange={(v) => void api.edit((s) => updateSection(s, id, { kind: v }))} width="sm" />
            </Field>
            <Field label="Порядок">
              <EditableText numeric label="Порядок статьи" value={section.order ?? ''} onCommit={(v) => Number.isFinite(Number(v)) && v.trim() !== '' && void api.edit((s) => updateSection(s, id, { order: Math.round(Number(v)) }))} />
            </Field>
          </Row>
        </Grid>
        <Divider />
        {subs.length === 0 ? <Text tone="muted">В статье пока нет подстатей.</Text> : null}
        {subs.map(([subId, sub]) => (
          <SubBlock key={subId} id={subId} sub={sub} api={api} sectionId={id} sectionKind={section.kind} />
        ))}
        <AddSub sectionId={id} api={api} />
      </Stack>
      <ConfirmDialog open={asking} title={`Удалить статью «${section.title}»?`} tone="danger" confirmLabel="Удалить" loading={api.busy} onCancel={() => setAsking(false)} onConfirm={() => void api.edit((s) => deleteSection(s, id), () => setAsking(false))}>
        <Text>Вместе со статьёй уйдут все её подстатьи и сопоставления: такие типы начислений станут неопознанными.</Text>
      </ConfirmDialog>
    </Card>
  )
}

function SubBlock({ id, sub, api, sectionId, sectionKind }: { id: string; sub: PnlSub; api: Edit; sectionId: string; sectionKind: string }) {
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  const matches = sub.matches ?? []
  return (
    <Stack gap="sm">
      <Grid template="main-side" align="start">
        <Field label={`Подстатья (${id})`}>
          <EditableText label="Название подстатьи" value={sub.label} onCommit={(v) => void api.edit((s) => updateSub(s, id, { label: v }))} />
        </Field>
        <Row gap="md" wrap align="end">
          <Field label="Штуки">
            <Select aria-label="Считать штуки" value={sub.qty ?? ''} placeholder="Не считать" options={QTY_OPTIONS} onChange={(v) => void api.edit((s) => updateSub(s, id, { qty: v }))} width="sm" />
          </Field>
          {sub.tax_role === 'points_deduct' ? <Badge tone="neutral">Баллы: налогом не облагаются</Badge> : null}
          {sectionKind === 'income' && sub.tax_role !== 'points_deduct' ? <Switch checked={sub.tax_role === 'exempt'} label="Не облагать налогом" onChange={(on) => void api.edit((s) => updateSub(s, id, { tax_role: on ? 'exempt' : '' }))} /> : null}
          {sectionId === 'returns' && sub.tax_role !== 'points_deduct' ? <Switch checked={sub.tax_role === 'revenue_return'} label="Уменьшает налоговую базу" onChange={(on) => void api.edit((s) => updateSub(s, id, { tax_role: on ? 'revenue_return' : '' }))} /> : null}
          <Button size="sm" iconRight={open ? 'chevron-down' : 'chevron-right'} onClick={() => setOpen(!open)}>
            {`Сопоставления: ${matches.length}`}
          </Button>
          <Button size="sm" variant="ghost" icon="trash" onClick={() => setAsking(true)}>
            Удалить
          </Button>
        </Row>
      </Grid>
      {open ? (
        <Stack gap="xs">
          <Text variant="caption" tone="muted">
            Группа услуг → тип начисления, как они написаны в отчёте.
          </Text>
          {matches.map(([group, type], index) => (
            <Row gap="sm" wrap key={`${index}-${group}-${type}`} align="end">
              <EditableText label="Группа услуг" value={group} placeholder="Группа услуг" onCommit={(v) => void api.edit((s) => updateMatch(s, id, index, v, type))} />
              <EditableText label="Тип начисления" value={type} placeholder="Тип начисления" onCommit={(v) => void api.edit((s) => updateMatch(s, id, index, group, v))} />
              <Button size="sm" variant="ghost" icon="x" onClick={() => void api.edit((s) => deleteMatch(s, id, index))}>
                Убрать
              </Button>
            </Row>
          ))}
          <AddMatch subId={id} api={api} />
        </Stack>
      ) : null}
      <ConfirmDialog open={asking} title={`Удалить подстатью «${sub.label}»?`} tone="danger" confirmLabel="Удалить" loading={api.busy} onCancel={() => setAsking(false)} onConfirm={() => void api.edit((s) => deleteSub(s, id), () => setAsking(false))}>
        <Text>Все её сопоставления пропадут: такие типы начислений снова станут неопознанными.</Text>
      </ConfirmDialog>
    </Stack>
  )
}

function AddMatch({ subId, api }: { subId: string; api: Edit }) {
  const [group, setGroup] = useState('')
  const [type, setType] = useState('')
  return (
    <Row gap="sm" wrap align="end">
      <Input aria-label="Новая группа услуг" placeholder="+ Группа услуг" value={group} onChange={setGroup} />
      <Input aria-label="Новый тип начисления" placeholder="+ Тип начисления" value={type} onChange={setType} />
      <Button size="sm" icon="plus" disabled={!group.trim() || !type.trim() || api.busy} onClick={() => void api.edit((s) => addMatch(s, subId, group, type), () => { setGroup(''); setType('') })}>
        Добавить сопоставление
      </Button>
    </Row>
  )
}

function AddSub({ sectionId, api }: { sectionId: string; api: Edit }) {
  const [id, setId] = useState('')
  const [label, setLabel] = useState('')
  return (
    <Row gap="sm" wrap align="end">
      <Field label="Новая подстатья: id" hint="Уникален по всему словарю">
        <Input value={id} onChange={setId} placeholder="например: fbo_new_service" />
      </Field>
      <Field label="Название">
        <Input value={label} onChange={setLabel} placeholder="например: Новая услуга FBO" />
      </Field>
      <Button icon="plus" disabled={!id.trim() || !label.trim() || api.busy} onClick={() => void api.edit((s) => addSub(s, sectionId, id, label), () => { setId(''); setLabel('') })}>
        Добавить подстатью
      </Button>
    </Row>
  )
}

function AddSection({ api }: { api: Edit }) {
  const [id, setId] = useState('')
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('expense')
  const [order, setOrder] = useState('10')
  return (
    <Card>
      <CardHeader title="Добавить статью" subtitle="Своя статья расходов или доходов, например «Штрафы»." />
      <Row gap="sm" wrap align="end">
        <Field label="id статьи">
          <Input value={id} onChange={setId} placeholder="например: fines" />
        </Field>
        <Field label="Название">
          <Input value={title} onChange={setTitle} placeholder="например: ШТРАФЫ" />
        </Field>
        <Field label="Тип">
          <Select value={kind} options={KIND_OPTIONS} onChange={setKind} width="sm" />
        </Field>
        <Field label="Порядок">
          <Input value={order} onChange={setOrder} inputMode="numeric" />
        </Field>
        <Button icon="plus" disabled={!id.trim() || !title.trim() || api.busy} onClick={() => void api.edit((s) => addSection(s, id, title, kind, Number(order) || 10), () => { setId(''); setTitle('') })}>
          Создать статью
        </Button>
      </Row>
    </Card>
  )
}
