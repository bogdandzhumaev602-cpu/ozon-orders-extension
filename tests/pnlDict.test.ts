// Словарь статей и привязка неопознанных начислений — правила MP Hub (engine/dictionary.py, engine/binding.py).
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { resetDbForTests } from '../src/core/db'
import { getFinance } from '../src/core/hub'
import {
  SUB_NEW,
  addMatch,
  addSub,
  applyPlan,
  editDictionary,
  extendFromBase,
  getDictionary,
  makeBase,
  makeSubId,
  normalizeDictionary,
  planBinding,
  resetDictionary,
  unknownUid,
  updateSub,
  type Sections,
} from '../src/core/pnlDict'
import { OZON_DICTIONARY } from '../src/core/pnlDictionary'

const fresh = (): Sections => JSON.parse(JSON.stringify(OZON_DICTIONARY.sections)) as Sections
const ECO = { group: 'Услуги маркетплейса и штрафы', type: 'Экологический сбор 2027', amount: -151.49 }
const BONUS = { group: 'Компенсации', type: 'Бонус за отзывы', amount: 320 }

describe('привязка неопознанных', () => {
  it('новая подстатья: id из названия, уникальный; одноимённые в пакете — в одну подстатью', () => {
    const s = fresh()
    const target = { section_id: 'other', sub_id: SUB_NEW, new_label: 'Экосбор' }
    const second = { group: 'Услуги маркетплейса и штрафы', type: 'Экологический сбор 2028', amount: -10 }
    const { plan, problems } = planBinding(s, [ECO, second], { [unknownUid(ECO.group, ECO.type)]: target, [unknownUid(second.group, second.type)]: target })
    expect(problems).toEqual([])
    expect(plan.map((p) => [p.sub_id, p.create, p.sign_mismatch ?? false])).toEqual([['Экосбор', true, false], ['Экосбор', true, false]])
    expect(applyPlan(s, plan)).toBe(2)
    expect(s.other.subcategories['Экосбор']).toEqual({ label: 'Экосбор', matches: [[ECO.group, ECO.type], [second.group, second.type]] })
    expect(makeSubId('Экосбор', new Set(['Экосбор']), 'unk')).toBe('Экосбор_1')
    expect(makeSubId('!!!', new Set(), 'unk_1')).toBe('unk_1')
  })

  it('знак суммы не совпадает с видом статьи — шаг с предупреждением, а не запрет', () => {
    const { plan } = planBinding(fresh(), [BONUS], { [unknownUid(BONUS.group, BONUS.type)]: { section_id: 'other', sub_id: SUB_NEW, new_label: 'Бонусы' } })
    expect(plan[0]).toMatchObject({ sign_mismatch: true, sign_warning: 'Плюсовое начисление в расходной статье уменьшит расход' })
  })

  it('пропуски: статья «не учитывать», пара уже в словаре, нет названия, не та подстатья; строка без цели не трогается', () => {
    const s = fresh()
    s.skip = { title: 'Не учитывать', kind: 'ignore', subcategories: {} }
    const known = { group: 'Продажи', type: 'Сумма реализации', amount: 100 }
    const other = { group: 'Прочее', type: 'Без цели', amount: -1 }
    const { plan, problems } = planBinding(s, [ECO, known, BONUS, other], {
      [unknownUid(ECO.group, ECO.type)]: { section_id: 'skip', sub_id: SUB_NEW, new_label: 'x' },
      [unknownUid(known.group, known.type)]: { section_id: 'revenue', sub_id: 'sales', new_label: '' },
      [unknownUid(BONUS.group, BONUS.type)]: { section_id: 'revenue', sub_id: 'нет такой', new_label: '' },
    })
    expect(plan).toEqual([])
    expect(problems).toEqual([
      '«Услуги маркетплейса и штрафы → Экологический сбор 2027»: статья «Не учитывать» не учитывается в расчёте. Пропущено.',
      '«Продажи → Сумма реализации»: такое сопоставление уже есть в словаре. Пропущено.',
      '«Компенсации → Бонус за отзывы»: подстатья не найдена в разделе. Пропущено.',
    ])
  })
})

describe('словарь', () => {
  it('налоговые признаки — только где положено; баллы не трогаются', () => {
    const s = fresh()
    const points = Object.entries(s.revenue.subcategories).find(([, sub]) => sub.tax_role === 'points_deduct')![0]
    expect(() => updateSub(s, points, { tax_role: '' })).toThrow(/Баллы за скидки/)
    expect(() => updateSub(s, Object.keys(s.commission.subcategories)[0], { tax_role: 'exempt' })).toThrow(/доходной статьи/)
    addSub(s, 'revenue', 'gift', 'Подарки')
    updateSub(s, 'gift', { tax_role: 'exempt', qty: 'sold' })
    expect(s.revenue.subcategories.gift).toEqual({ label: 'Подарки', matches: [], tax_role: 'exempt', qty: 'sold' })
    expect(() => addSub(s, 'other', 'gift', 'Ещё')).toThrow(/уже есть/)
  })

  it('«Дополнить из базового» добавляет только недостающее и не размножает баллы', () => {
    const shop = fresh()
    const base = fresh()
    addMatch(base, Object.entries(base.revenue.subcategories).find(([, sub]) => sub.tax_role === 'points_deduct')![0], 'Продажи', 'Баллы за скидки 2')
    base.fines = { title: 'ШТРАФЫ', kind: 'expense', order: 9, subcategories: { fine: { label: 'Штраф', matches: [['Штрафы', 'Штраф за брак']] } } }
    const added = extendFromBase(shop, base)
    expect(added).toEqual({ sections: 1, subcategories: 1, matches: 2 })
    expect(Object.values(shop.revenue.subcategories).filter((sub) => sub.tax_role === 'points_deduct')).toHaveLength(1)
    expect(extendFromBase(shop, base)).toEqual({ sections: 0, subcategories: 0, matches: 0 })
  })

  it('импорт: только раздел sections, повтор id подстатьи в другой статье переименовывается', () => {
    const s = normalizeDictionary({ sections: { a: { title: 'A', kind: 'income', subcategories: { x: { label: 'X', matches: [['g', 't']] } } }, b: { kind: 'expense', subcategories: { x: { matches: [] } } } } })
    expect(Object.keys(s.b.subcategories)).toEqual(['b__x'])
    expect(() => normalizeDictionary({ foo: 1 })).toThrow(/нет ключа «sections»/)
    expect(() => normalizeDictionary({ sections: { a: { kind: 'bad' } } })).toThrow(/тип «bad» неизвестен/)
  })
})

describe('словарь магазина в расширении', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    resetDbForTests()
  })

  it('свой словарь у каждого магазина; базовый — для тех, кто свой не менял; сброс — к базовому', async () => {
    expect((await getDictionary('1')).source).toBe('default')
    await editDictionary('1', (s) => addSub(s, 'other', 'eco', 'Экосбор'))
    expect((await getDictionary('1')).sections.other.subcategories.eco).toBeTruthy()
    expect((await getDictionary('2')).sections.other.subcategories.eco).toBeUndefined()
    await makeBase('1', 'Север')
    expect(await getDictionary('2')).toMatchObject({ source: 'base' })
    expect((await getDictionary('2')).sections.other.subcategories.eco).toBeTruthy()
    await editDictionary('2', (s) => addSub(s, 'other', 'mine', 'Своё'))
    expect(await resetDictionary('2')).toMatchObject({ source: 'base' })
    expect((await getDictionary('2')).sections.other.subcategories.mine).toBeUndefined()
  })

  it('финотчёт считается по словарю магазина', async () => {
    const empty = await getFinance('1', '2026-11-01', '2026-11-30', Date.parse('2026-12-11T09:00:00Z'))
    expect(empty.report.cfg.sections).toEqual(OZON_DICTIONARY.sections)
    await editDictionary('1', (s) => addSub(s, 'other', 'eco', 'Экосбор'))
    const edited = await getFinance('1', '2026-11-01', '2026-11-30', Date.parse('2026-12-11T09:00:00Z'))
    expect(edited.report.cfg.sections.other.subcategories.eco).toEqual({ label: 'Экосбор', matches: [] })
  })
})
