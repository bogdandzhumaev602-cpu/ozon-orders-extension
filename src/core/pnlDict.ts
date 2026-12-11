// Словарь статей финотчёта и привязка неопознанных начислений — как в MP Hub (modules/pnl/backend/engine/dictionary.py,
// binding.py): статьи, подстатьи, сопоставления «группа услуг → тип начисления», налоговые признаки и штуки; базовый
// словарь, общий для магазинов; пакетная привязка неопознанных типов через план с проверкой знака суммы.
// Словарь у каждого магазина свой и хранится в расширении; сначала он — стандартный (копия словаря MP Hub пользователя).
import * as store from './db'
import type { PnlSectionCfg, PnlSub } from './pnl'
import { OZON_DICTIONARY } from './pnlDictionary'

export type Sections = Record<string, PnlSectionCfg>
export const SECTION_KINDS = ['income', 'expense', 'ignore'] as const
export const QTY_FLAGS = ['sold', 'returned'] as const
export const RETURNS_ID = 'returns'
const NEW_SECTION_COLOR = 'FF455A64'

export class DictionaryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DictionaryError'
  }
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

// ---------- проверка и правка (dictionary.py) ----------

/** Уникальность id подстатей во всём словаре: повтор во второй статье получает id «<статья>__<id>». */
export function dedupeSubIds(sections: Sections): boolean {
  const seen = new Map<string, string>()
  let changed = false
  for (const [secId, sec] of Object.entries(sections)) {
    const next: Record<string, PnlSub> = {}
    for (const [subId, sub] of Object.entries(sec.subcategories ?? {})) {
      if (seen.has(subId) && seen.get(subId) !== secId) {
        let id = `${secId}__${subId}`
        for (let k = 1; seen.has(id) || id in next; k++) id = `${secId}__${subId}_${k}`
        next[id] = sub
        seen.set(id, secId)
        changed = true
      } else {
        next[subId] = sub
        seen.set(subId, secId)
      }
    }
    sec.subcategories = next
  }
  return changed
}

/** Словарь из файла (экспорт или config старого финотчёта): проверка и приведение к виду, который понимает расчёт. */
export function normalizeDictionary(raw: unknown): Sections {
  if (typeof raw !== 'object' || raw === null || typeof (raw as { sections?: unknown }).sections !== 'object' || (raw as { sections?: unknown }).sections === null) {
    throw new DictionaryError('Это не похоже на словарь статей: нет ключа «sections».')
  }
  const sections = copy((raw as { sections: Record<string, unknown> }).sections) as Record<string, Record<string, unknown>>
  for (const [secId, sec] of Object.entries(sections)) {
    if (typeof sec !== 'object' || sec === null || Array.isArray(sec)) throw new DictionaryError(`Статья «${secId}»: ожидался словарь с полями title, kind, subcategories.`)
    sec.title ??= String(secId)
    sec.kind ??= 'expense'
    if (!SECTION_KINDS.includes(sec.kind as never)) throw new DictionaryError(`Статья «${secId}»: тип «${String(sec.kind)}» неизвестен (income, expense или ignore).`)
    sec.subcategories ??= {}
    const subs = sec.subcategories as Record<string, Record<string, unknown>>
    if (typeof subs !== 'object' || Array.isArray(subs)) throw new DictionaryError(`Статья «${secId}»: подстатьи должны быть словарём.`)
    for (const [subId, sub] of Object.entries(subs)) {
      if (typeof sub !== 'object' || sub === null || Array.isArray(sub)) throw new DictionaryError(`Подстатья «${subId}»: ожидался словарь с полями label, matches.`)
      sub.label ??= String(subId)
      sub.matches ??= []
      const matches = sub.matches as unknown[]
      if (!Array.isArray(matches) || matches.some((m) => !Array.isArray(m) || m.length < 2)) throw new DictionaryError(`Подстатья «${subId}»: сопоставления должны быть парами «группа, тип».`)
      sub.matches = matches.map((m) => [String((m as unknown[])[0]), String((m as unknown[])[1])])
    }
  }
  const out = sections as unknown as Sections
  dedupeSubIds(out)
  return out
}

const allSubIds = (sections: Sections): Set<string> => new Set(Object.values(sections).flatMap((s) => Object.keys(s.subcategories ?? {})))

function findSub(sections: Sections, subId: string): [string, PnlSub] {
  for (const [secId, sec] of Object.entries(sections)) {
    const sub = sec.subcategories?.[subId]
    if (sub) return [secId, sub]
  }
  throw new DictionaryError(`Подстатья «${subId}» не найдена.`)
}

function section(sections: Sections, secId: string): PnlSectionCfg {
  const sec = sections[secId]
  if (!sec) throw new DictionaryError(`Статья «${secId}» не найдена.`)
  return sec
}

export function addSection(sections: Sections, rawId: string, rawTitle: string, kind: string, order: number): void {
  const id = rawId.trim()
  const title = rawTitle.trim()
  if (!id || !title) throw new DictionaryError('Укажите id и название статьи.')
  if (id in sections) throw new DictionaryError('Статья с таким id уже есть.')
  if (!SECTION_KINDS.includes(kind as never)) throw new DictionaryError('Тип статьи: income, expense или ignore.')
  sections[id] = { title, kind, color: NEW_SECTION_COLOR, order: Math.trunc(order), subcategories: {} }
}

export function updateSection(sections: Sections, id: string, patch: { title?: string; kind?: string; order?: number }): void {
  const sec = section(sections, id)
  if (patch.title !== undefined) sec.title = patch.title
  if (patch.kind !== undefined) {
    if (!SECTION_KINDS.includes(patch.kind as never)) throw new DictionaryError('Тип статьи: income, expense или ignore.')
    sec.kind = patch.kind
  }
  if (patch.order !== undefined) sec.order = Math.trunc(patch.order)
}

export function deleteSection(sections: Sections, id: string): void {
  section(sections, id)
  delete sections[id]
}

export function addSub(sections: Sections, secId: string, rawId: string, rawLabel: string): void {
  const sec = section(sections, secId)
  const id = rawId.trim()
  const label = rawLabel.trim()
  if (!id || !label) throw new DictionaryError('Укажите id и название подстатьи.')
  if (allSubIds(sections).has(id)) throw new DictionaryError('Такой id уже есть (в этой или другой статье): укажите уникальный.')
  sec.subcategories[id] = { label, matches: [] }
}

export function updateSub(sections: Sections, subId: string, patch: { label?: string; qty?: string; tax_role?: string }): void {
  const [secId, sub] = findSub(sections, subId)
  if (patch.tax_role !== undefined) {
    const current = sub.tax_role ?? ''
    const role = patch.tax_role
    if (!['', 'exempt', 'revenue_return'].includes(role)) throw new DictionaryError('Налоговый признак: не облагать налогом, уменьшает налоговую базу или пусто.')
    if (current === 'points_deduct') throw new DictionaryError('Баллы за скидки не облагаются налогом всегда: этот признак не меняется.')
    if (role === 'exempt' && sections[secId].kind !== 'income') throw new DictionaryError('«Не облагать налогом» можно включить только у подстатьи доходной статьи.')
    if (role === 'revenue_return' && secId !== RETURNS_ID) throw new DictionaryError('«Уменьшает налоговую базу» включается у подстатей статьи возвратов (id returns).')
    if (role) sub.tax_role = role
    else delete sub.tax_role
  }
  if (patch.label !== undefined) sub.label = patch.label
  if (patch.qty !== undefined) {
    if (!['', ...QTY_FLAGS].includes(patch.qty as never)) throw new DictionaryError('Штуки: проданные, возвращённые или пусто.')
    if (patch.qty) sub.qty = patch.qty
    else delete sub.qty
  }
}

export function deleteSub(sections: Sections, subId: string): void {
  const [secId] = findSub(sections, subId)
  delete sections[secId].subcategories[subId]
}

export function addMatch(sections: Sections, subId: string, group: string, type: string): void {
  const [, sub] = findSub(sections, subId)
  if (!group.trim() || !type.trim()) throw new DictionaryError('Заполните оба поля: группу услуг и тип начисления.')
  ;(sub.matches ??= []).push([group, type])
}

export function updateMatch(sections: Sections, subId: string, index: number, group: string, type: string): void {
  const [, sub] = findSub(sections, subId)
  const matches = (sub.matches ??= [])
  if (index < 0 || index >= matches.length) throw new DictionaryError('Сопоставление не найдено: обновите страницу.')
  matches[index] = [group, type]
}

export function deleteMatch(sections: Sections, subId: string, index: number): void {
  const [, sub] = findSub(sections, subId)
  const matches = (sub.matches ??= [])
  if (index < 0 || index >= matches.length) throw new DictionaryError('Сопоставление не найдено: обновите страницу.')
  matches.splice(index, 1)
}

export function dictionaryCounts(sections: Sections): { sections: number; subcategories: number; matches: number } {
  const subs = Object.values(sections).flatMap((s) => Object.values(s.subcategories ?? {}))
  return { sections: Object.keys(sections).length, subcategories: subs.length, matches: subs.reduce((n, s) => n + (s.matches?.length ?? 0), 0) }
}

// ---------- базовый словарь ----------

const pairsOf = (sections: Sections): Set<string> => new Set(Object.values(sections).flatMap((s) => Object.values(s.subcategories ?? {}).flatMap((sub) => (sub.matches ?? []).map((m) => `${m[0]}\u0000${m[1]}`))))

function freeSubId(sections: Sections, secId: string, subId: string): string {
  const taken = allSubIds(sections)
  if (!taken.has(subId)) return subId
  let candidate = `${secId}__${subId}`
  for (let k = 1; taken.has(candidate); k++) candidate = `${secId}__${subId}_${k}`
  return candidate
}

function existingRoleSub(sections: Sections, secId: string, baseSub: PnlSub): string | null {
  const role = baseSub.tax_role
  if (role === 'points_deduct' && secId === 'revenue') {
    for (const [id, sub] of Object.entries(sections.revenue?.subcategories ?? {})) if (sub.tax_role === 'points_deduct') return id
  }
  if (role === 'revenue_return' && secId === RETURNS_ID) {
    const label = String(baseSub.label ?? '').trim().toLowerCase()
    for (const [id, sub] of Object.entries(sections[RETURNS_ID]?.subcategories ?? {})) if (sub.tax_role === 'revenue_return' && String(sub.label ?? '').trim().toLowerCase() === label) return id
  }
  return null
}

/** Дополняет словарь магазина из базового: только статьи, подстатьи и пары, которых в нём нет нигде. */
export function extendFromBase(sections: Sections, base: Sections): { sections: number; subcategories: number; matches: number } {
  const existing = pairsOf(sections)
  const added = { sections: 0, subcategories: 0, matches: 0 }
  const ensure = (secId: string, baseSec: PnlSectionCfg): PnlSectionCfg => {
    if (!(secId in sections)) {
      const { subcategories: _drop, ...rest } = copy(baseSec)
      void _drop
      sections[secId] = { ...rest, subcategories: {} }
      added.sections += 1
    }
    return sections[secId]
  }
  const create = (secId: string, subId: string, baseSub: PnlSub): string => {
    const id = freeSubId(sections, secId, subId)
    const { matches: _drop, ...rest } = copy(baseSub)
    void _drop
    sections[secId].subcategories[id] = { ...rest, matches: [] }
    return id
  }
  for (const [secId, baseSec] of Object.entries(base)) {
    const baseSubs = baseSec.subcategories ?? {}
    if (!Object.keys(baseSubs).length) ensure(secId, baseSec)
    for (const [subId, baseSub] of Object.entries(baseSubs)) {
      const current = sections[secId]?.subcategories ?? {}
      let target = subId in current ? subId : existingRoleSub(sections, secId, baseSub)
      for (const pair of baseSub.matches ?? []) {
        const key = `${pair[0]}\u0000${pair[1]}`
        if (existing.has(key)) continue
        const sec = ensure(secId, baseSec)
        if (target === null) {
          target = create(secId, subId, baseSub)
          added.subcategories += 1
        }
        sec.subcategories[target].matches.push([String(pair[0]), String(pair[1])])
        existing.add(key)
        added.matches += 1
      }
      if (target === null && !(baseSub.matches ?? []).length && !allSubIds(sections).has(subId)) {
        ensure(secId, baseSec)
        create(secId, subId, baseSub)
        added.subcategories += 1
      }
    }
  }
  return added
}

// ---------- привязка неопознанных (binding.py) ----------

export const SUB_NEW = '__new__'

/** Устойчивый ключ неопознанного типа — по паре «группа + тип». */
export function unknownUid(group: string, type: string): string {
  let h = 2166136261
  for (const ch of `${group}|${type}`) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}

export function signWarning(kind: string | undefined, amount: number): string | null {
  if (kind === 'expense' && amount > 0) return 'Плюсовое начисление в расходной статье уменьшит расход'
  if (kind === 'income' && amount < 0) return 'Минусовое начисление в доходной статье уменьшит доход'
  return null
}

/** id подстатьи из названия (кириллица остаётся), уникальный среди taken. */
export function makeSubId(label: string, taken: Set<string>, fallback: string): string {
  let base = String(label ?? '').trim().replace(/[^\p{L}\p{N}_]+/gu, '_').slice(0, 40).replace(/^_+|_+$/g, '')
  if (!base) base = fallback
  let candidate = base
  for (let k = 1; taken.has(candidate); k++) candidate = `${base}_${k}`
  return candidate
}

export interface BindItem {
  group: string
  type: string
  amount: number
}
export interface BindTarget {
  section_id: string
  sub_id: string
  new_label: string
}
export interface BindStep {
  uid: string
  group: string
  type: string
  amount: number
  section_id: string
  section_title: string
  sub_id: string
  sub_label: string
  create: boolean
  sign_mismatch?: boolean
  sign_warning?: string
}

/** План привязки (словарь не меняется): что будет привязано и что пропущено с причиной. Знак суммы — предупреждение. */
export function planBinding(sections: Sections, items: BindItem[], targets: Record<string, BindTarget>): { plan: BindStep[]; problems: string[] } {
  const taken = allSubIds(sections)
  const pairs = pairsOf(sections)
  const plan: BindStep[] = []
  const problems: string[] = []
  const created = new Map<string, string>()
  for (const u of items) {
    const uid = unknownUid(u.group, u.type)
    const target = targets[uid]
    if (!target) continue
    const title = `${u.group} → ${u.type}`
    const sec = sections[target.section_id]
    if (!sec) {
      problems.push(`«${title}»: раздел не найден.`)
      continue
    }
    if (sec.kind !== 'income' && sec.kind !== 'expense') {
      problems.push(`«${title}»: статья «${sec.title ?? target.section_id}» не учитывается в расчёте. Пропущено.`)
      continue
    }
    const warning = signWarning(sec.kind, u.amount)
    const key = `${u.group}\u0000${u.type}`
    if (pairs.has(key)) {
      problems.push(`«${title}»: такое сопоставление уже есть в словаре. Пропущено.`)
      continue
    }
    let subId = target.sub_id
    let subLabel: string
    let create: boolean
    if (subId === SUB_NEW) {
      const label = String(target.new_label ?? '').trim()
      if (!label) {
        problems.push(`«${title}»: не указано название новой подстатьи. Пропущено.`)
        continue
      }
      const ck = `${target.section_id}\u0000${label.toLowerCase()}`
      if (created.has(ck)) subId = created.get(ck)!
      else {
        subId = makeSubId(label, taken, `unk_${uid}`)
        taken.add(subId)
        created.set(ck, subId)
      }
      subLabel = label
      create = true
    } else {
      const sub = sec.subcategories?.[subId]
      if (!sub) {
        problems.push(`«${title}»: подстатья не найдена в разделе. Пропущено.`)
        continue
      }
      subLabel = sub.label ?? subId
      create = false
    }
    pairs.add(key)
    plan.push({ uid, group: u.group, type: u.type, amount: u.amount, section_id: target.section_id, section_title: sec.title ?? target.section_id, sub_id: subId, sub_label: subLabel, create, ...(warning ? { sign_mismatch: true, sign_warning: warning } : {}) })
  }
  return { plan, problems }
}

/** Применяет план к словарю; возвращает, сколько типов привязано. */
export function applyPlan(sections: Sections, plan: BindStep[]): number {
  let applied = 0
  for (const step of plan) {
    const sec = sections[step.section_id]
    if (!sec) continue
    const subs = (sec.subcategories ??= {})
    if (!subs[step.sub_id]) {
      if (!step.create) continue
      subs[step.sub_id] = { label: step.sub_label, matches: [] }
    }
    const matches = (subs[step.sub_id].matches ??= [])
    if (!matches.some((m) => m[0] === step.group && m[1] === step.type)) matches.push([step.group, step.type])
    applied += 1
  }
  return applied
}

// ---------- хранение ----------

export type DictSource = 'default' | 'base' | 'user'
export interface DictionaryState {
  sections: Sections
  source: DictSource
}
export interface BaseDictionary {
  sections: Sections
  from: string
  updated_at: string
}
const OWN = 'pnl_dictionary'
const BASE_KEY = '*'
const BASE = 'pnl_dictionary_base'

const isSections = (v: unknown): v is Sections => typeof v === 'object' && v !== null && !Array.isArray(v)

export async function getBase(): Promise<BaseDictionary | null> {
  const raw = await store.getPref<BaseDictionary | null>(BASE_KEY, BASE, null)
  return raw && isSections(raw.sections) ? raw : null
}

/** Словарь магазина: свой, а если его ещё нет — базовый, иначе стандартный. */
export async function getDictionary(companyId: string): Promise<DictionaryState> {
  const own = await store.getPref<DictionaryState | null>(companyId, OWN, null)
  if (own && isSections(own.sections)) return own
  const base = await getBase()
  return base ? { sections: copy(base.sections), source: 'base' } : { sections: copy(OZON_DICTIONARY.sections), source: 'default' }
}

/** Правка словаря магазина: change меняет копию; при ошибке словарь не меняется. */
export async function editDictionary(companyId: string, change: (sections: Sections) => void): Promise<DictionaryState> {
  const sections = copy((await getDictionary(companyId)).sections)
  change(sections)
  const next: DictionaryState = { sections, source: 'user' }
  await store.setPref(companyId, OWN, next)
  return next
}

/** «Сбросить»: к базовому словарю, а если его нет — к стандартному. */
export async function resetDictionary(companyId: string): Promise<DictionaryState> {
  const base = await getBase()
  const next: DictionaryState = base ? { sections: copy(base.sections), source: 'base' } : { sections: copy(OZON_DICTIONARY.sections), source: 'default' }
  await store.setPref(companyId, OWN, next)
  return next
}

/** Импорт словаря из JSON (ключ sections). */
export async function replaceDictionary(companyId: string, raw: unknown): Promise<DictionaryState> {
  const next: DictionaryState = { sections: normalizeDictionary(raw), source: 'user' }
  await store.setPref(companyId, OWN, next)
  return next
}

export async function makeBase(companyId: string, shopName: string, now: Date = new Date()): Promise<BaseDictionary> {
  const base: BaseDictionary = { sections: copy((await getDictionary(companyId)).sections), from: shopName, updated_at: now.toISOString() }
  await store.setPref(BASE_KEY, BASE, base)
  return base
}

export async function clearBase(): Promise<void> {
  await store.setPref(BASE_KEY, BASE, null)
}

export async function extendDictionaryFromBase(companyId: string): Promise<{ sections: number; subcategories: number; matches: number }> {
  const base = await getBase()
  if (!base) throw new DictionaryError('Базового словаря нет: сначала сделайте базовым словарь одного из магазинов.')
  let added = { sections: 0, subcategories: 0, matches: 0 }
  await editDictionary(companyId, (sections) => {
    added = extendFromBase(sections, base.sections)
  })
  return added
}
