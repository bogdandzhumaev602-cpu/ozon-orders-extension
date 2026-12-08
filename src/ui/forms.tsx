import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { usePresentation } from '../presentation'
import { Button } from './Button'
import { HelpTip } from './HelpTip'
import { Icon, type IconName } from './Icon'
import { Tile } from './Card'
import { Badge } from './status'

// Все поля отдают наружу значение, а не событие: onChange={(value) => ...}.

interface FieldContextValue {
  id: string
  describedBy?: string
  invalid: boolean
  required: boolean
}
const FieldContext = createContext<FieldContextValue | null>(null)

export interface FieldProps {
  label: string
  hint?: ReactNode
  /** Текст ошибки; если задан, поле подсвечивается. */
  error?: ReactNode
  required?: boolean
  /** Длинное пояснение: значок «?» сразу после подписи, текст всплывает. Короткое — в hint (под полем). */
  help?: ReactNode
  children: ReactNode
}

/** Подпись + подсказка + ошибка вокруг поля. Поле внутри само подхватывает id и состояние ошибки. */
export function Field({ label, hint, error, required, help, children }: FieldProps) {
  const id = useId()
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <FieldContext.Provider value={{ id, describedBy, invalid: Boolean(error), required: Boolean(required) }}>
      <div className="ui-field" data-invalid={error ? true : undefined}>
        {help ? (
          <div className="ui-field__head">
            <label className="ui-field__label" htmlFor={id}>
              {label}
              {required ? <span className="ui-field__required" aria-hidden> *</span> : null}
            </label>
            <HelpTip>{help}</HelpTip>
          </div>
        ) : (
          <label className="ui-field__label" htmlFor={id}>
            {label}
            {required ? <span className="ui-field__required" aria-hidden> *</span> : null}
          </label>
        )}
        {children}
        {error ? (
          <p className="ui-field__error" id={`${id}-error`} role="alert">
            {error}
          </p>
        ) : hint ? (
          <p className="ui-field__hint" id={`${id}-hint`}>
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  )
}

export function useFieldProps() {
  const ctx = useContext(FieldContext)
  return { id: ctx?.id, 'aria-describedby': ctx?.describedBy, 'aria-invalid': ctx?.invalid || undefined, 'aria-required': ctx?.required || undefined }
}

type ControlSize = 'sm' | 'md' | 'lg'

/**
 * Ширина поля по смыслу значения: xs — число, время (120 px); sm — дата (160 px); md — выбор из списка, дата со временем (320 px);
 * lg — ссылка, название (512 px); full — на всю ширину колонки. Без явного значения поле выбирает ширину само по своему виду.
 */
export type FieldWidth = 'xs' | 'sm' | 'md' | 'lg' | 'full'

/** Ширина по умолчанию для поля ввода по его type: число и время узкие, дата средняя, остальное на всю колонку. */
function defaultInputWidth(type: string | undefined): FieldWidth {
  switch (type) {
    case 'number':
    case 'time':
      return 'xs'
    case 'date':
    case 'month':
    case 'week':
      return 'sm'
    case 'datetime-local':
      return 'md'
    default:
      return 'full'
  }
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'style' | 'onChange' | 'size' | 'value' | 'width'> {
  value: string | number
  onChange?: (value: string) => void
  size?: ControlSize
  /** Ширина поля. По умолчанию зависит от type: число 120 px, дата 160 px, остальное на всю колонку. */
  width?: FieldWidth
  /** Значок слева. */
  icon?: IconName
  /** Текст или значок справа внутри поля (единицы измерения, кнопка очистки). */
  suffix?: ReactNode
  invalid?: boolean
  /** Чувствительное содержимое (ссылка на кабинет или папку, логин, себестоимость): в режиме презентации введённый текст размыт. */
  sensitive?: boolean
}

export function Input({ value, onChange, size = 'md', width, icon, suffix, invalid, sensitive, ...rest }: InputProps) {
  const field = useFieldProps()
  const [presenting] = usePresentation()
  const fieldWidth = width ?? defaultInputWidth(rest.type)
  return (
    <span
      className="ui-input"
      data-size={size}
      data-width={fieldWidth === 'full' ? undefined : fieldWidth}
      data-invalid={invalid || field['aria-invalid'] || undefined}
      data-disabled={rest.disabled || undefined}
      data-masked={sensitive && presenting ? true : undefined}
    >
      {icon ? <Icon name={icon} size="sm" /> : null}
      <input {...field} {...rest} value={value} onChange={(e) => onChange?.(e.target.value)} />
      {suffix ? <span className="ui-input__suffix">{suffix}</span> : null}
    </span>
  )
}

export interface SearchInputProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  size?: ControlSize
  autoFocus?: boolean
}

/** Поле поиска с лупой и кнопкой очистки. */
export function SearchInput({ value, onChange, placeholder = 'Поиск', size = 'md', autoFocus }: SearchInputProps) {
  return (
    <span className="ui-input" data-size={size} data-search>
      <Icon name="search" size="sm" />
      <input type="search" value={value} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />
      {value ? (
        <button type="button" className="ui-input__clear" aria-label="Очистить поиск" onClick={() => onChange('')}>
          <Icon name="x" size="sm" />
        </button>
      ) : null}
    </span>
  )
}

export interface TextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className' | 'style' | 'onChange' | 'value'> {
  value: string
  onChange?: (value: string) => void
  /** Моноширинный шрифт (YAML, код). */
  mono?: boolean
  rows?: number
  invalid?: boolean
}

export function Textarea({ value, onChange, mono, rows = 4, invalid, ...rest }: TextareaProps) {
  const field = useFieldProps()
  return (
    <textarea
      {...field}
      {...rest}
      className="ui-textarea"
      data-mono={mono || undefined}
      data-invalid={invalid || field['aria-invalid'] || undefined}
      rows={rows}
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  )
}

export interface SelectOption<V extends string | number = string> {
  value: V
  label: string
  disabled?: boolean
}

export interface SelectProps<V extends string | number = string> extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className' | 'style' | 'onChange' | 'value' | 'size'> {
  value: V | ''
  options: SelectOption<V>[]
  onChange: (value: V) => void
  /** Пустой пункт сверху: «Все», «Не выбрано». */
  placeholder?: string
  size?: ControlSize
  /** Ширина списка. По умолчанию 320 px (выбор магазина не должен тянуться на всю страницу); `full` — на всю колонку. */
  width?: FieldWidth
  /**
   * Пункты — чувствительные названия (магазины, файлы, товары): в режиме презентации они показываются как «Магазин 1», «Магазин 2»…
   * Строка — слово для таких названий («Магазин», «Файл»), `true` — «Вариант».
   */
  sensitive?: boolean | string
}

/** Выпадающий список (системный, поэтому удобен и с клавиатуры, и на телефоне). */
export function Select<V extends string | number = string>({ value, options, onChange, placeholder, size = 'md', width = 'md', sensitive, ...rest }: SelectProps<V>) {
  const field = useFieldProps()
  const [presenting] = usePresentation()
  const noun = typeof sensitive === 'string' ? sensitive : 'Вариант'
  const hide = Boolean(sensitive) && presenting
  const numeric = options.length > 0 && typeof options[0].value === 'number'
  return (
    <span className="ui-select" data-size={size} data-width={width === 'full' ? undefined : width}>
      <select
        {...field}
        {...rest}
        value={value}
        onChange={(e) => {
          const raw = e.target.value
          onChange((numeric && raw !== '' ? Number(raw) : raw) as V)
        }}
      >
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((o, i) => (
          <option key={String(o.value)} value={o.value} disabled={o.disabled}>
            {hide ? `${noun} ${i + 1}` : o.label}
          </option>
        ))}
      </select>
      <Icon name="chevron-down" size="sm" />
    </span>
  )
}

export interface CheckboxProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: ReactNode
  /** «Часть выбрана» (шапка таблицы). */
  indeterminate?: boolean
  disabled?: boolean
  /** Подпись для читалок экрана, если label не задан. */
  ariaLabel?: string
}

export function Checkbox({ checked, onChange, label, indeterminate, disabled, ariaLabel }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate) && !checked
  }, [indeterminate, checked])
  return (
    <label className="ui-checkbox" data-disabled={disabled || undefined}>
      <input ref={ref} type="checkbox" checked={checked} disabled={disabled} aria-label={label ? undefined : ariaLabel} onChange={(e) => onChange(e.target.checked)} />
      <span className="ui-checkbox__box" aria-hidden>
        <Icon name={indeterminate && !checked ? 'minus' : 'check'} size="sm" />
      </span>
      {label ? <span className="ui-checkbox__label">{label}</span> : null}
    </label>
  )
}

export interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: ReactNode
  disabled?: boolean
}

export function Switch({ checked, onChange, label, disabled }: SwitchProps) {
  return (
    <label className="ui-switch" data-disabled={disabled || undefined}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="ui-switch__track" aria-hidden>
        <span className="ui-switch__thumb" />
      </span>
      {label ? <span className="ui-switch__label">{label}</span> : null}
    </label>
  )
}

export interface MultiSelectOption<V extends string | number> {
  value: V
  label: string
  hint?: string
  disabled?: boolean
}

export interface MultiSelectProps<V extends string | number> {
  options: MultiSelectOption<V>[]
  value: V[]
  onChange: (value: V[]) => void
  empty?: string
}

/** Выбор нескольких пунктов из списка галочками (например, подключения кабинета). */
export function MultiSelect<V extends string | number>({ options, value, onChange, empty = 'Выбирать пока не из чего.' }: MultiSelectProps<V>) {
  const field = useFieldProps()
  if (options.length === 0) return <p className="ui-field__hint">{empty}</p>
  return (
    <div className="ui-multiselect" role="group" id={field.id} aria-describedby={field['aria-describedby']}>
      {options.map((o) => {
        const checked = value.includes(o.value)
        return (
          <div className="ui-multiselect__row" key={String(o.value)}>
            <Checkbox
              checked={checked}
              disabled={o.disabled}
              onChange={(on) => onChange(on ? [...value, o.value] : value.filter((v) => v !== o.value))}
              label={
                <span className="ui-multiselect__text">
                  <span>{o.label}</span>
                  {o.hint ? <span className="ui-multiselect__hint">{o.hint}</span> : null}
                </span>
              }
            />
          </div>
        )
      })}
    </div>
  )
}

export interface ChoiceOption<V extends string> {
  value: V
  title: string
  description?: string
  icon?: IconName
  disabled?: boolean
}

/** Плитки-варианты (выбрать одно): площадка, вид подключения. */
export function ChoiceTiles<V extends string>({ options, value, onChange }: { options: ChoiceOption<V>[]; value: V | ''; onChange: (value: V) => void }) {
  return (
    <div className="ui-choice-tiles" role="radiogroup">
      {options.map((o) => (
        <Tile key={o.value} title={o.title} description={o.description} icon={o.icon} disabled={o.disabled} selected={value === o.value} onSelect={() => onChange(o.value)} />
      ))}
    </div>
  )
}

export interface FormProps {
  onSubmit: () => void
  children?: ReactNode
}

/** Форма: Enter отправляет, страница не перезагружается. */
export function Form({ onSubmit, children }: FormProps) {
  const handle = (e: FormEvent) => {
    e.preventDefault()
    onSubmit()
  }
  return (
    <form className="ui-form" onSubmit={handle} noValidate>
      {children}
      {/* Скрытая кнопка отправки: без неё Enter в форме из нескольких полей ничего не делает. */}
      <button type="submit" hidden tabIndex={-1} aria-hidden />
    </form>
  )
}

/** Поля в две колонки (одна на узком экране). */
export function FormGrid({ children }: { children?: ReactNode }) {
  return <div className="ui-form-grid">{children}</div>
}

export interface FormActionsProps {
  /** Кнопки формы: главная первой. */
  children?: ReactNode
  /** Почему главное действие сейчас недоступно («Сначала положите файлы: …»): стоит рядом с кнопкой, а не на другом краю строки. */
  reason?: ReactNode
  /** Где стоят кнопки: `start` — у левого края под полями (так для форм страницы: «Рассчитать»), `end` — справа (окна). По умолчанию `end`. */
  align?: 'start' | 'end'
  /** Прилипает к нижнему краю экрана (или окна), пока форма длиннее экрана: кнопка всегда под рукой. */
  sticky?: boolean
}

/** Ряд кнопок внизу формы. Главная кнопка всегда на одном месте, причина её недоступности — рядом с ней. */
export function FormActions({ children, reason, align = 'end', sticky }: FormActionsProps) {
  const note = reason ? (
    <p className="ui-form-actions__reason" role="status">
      {reason}
    </p>
  ) : null
  return (
    <div className="ui-form-actions" data-align={align} data-sticky={sticky || undefined}>
      {align === 'end' ? note : null}
      <div className="ui-form-actions__buttons">{children}</div>
      {align === 'start' ? note : null}
    </div>
  )
}

export interface DateRangeProps {
  /** Начало периода, ГГГГ-ММ-ДД; пусто — без границы. */
  from: string
  /** Конец периода, ГГГГ-ММ-ДД; пусто — без границы. */
  to: string
  onChange: (range: { from: string; to: string }) => void
  /** Допустимые крайние даты (например, собранный диапазон данных). */
  min?: string
  max?: string
  size?: ControlSize
  disabled?: boolean
  /** Подписи для читалок экрана вместо «Период с» и «Период по». */
  labelFrom?: string
  labelTo?: string
}

/** Период одним элементом «с … по»: две даты в одной плашке, не переносятся на вторую строку. */
export function DateRange({ from, to, onChange, min, max, size = 'md', disabled, labelFrom = 'Период с', labelTo = 'Период по' }: DateRangeProps) {
  const field = useFieldProps()
  return (
    <span className="ui-date-range" data-size={size} data-invalid={field['aria-invalid'] || undefined} data-disabled={disabled || undefined}>
      <span className="ui-date-range__word" aria-hidden>
        с
      </span>
      {/* Начало позже конца (или наоборот) не получится: вторая дата подтягивается к выбранной. */}
      <input {...field} type="date" aria-label={labelFrom} value={from} min={min} max={max} disabled={disabled} onChange={(e) => onChange({ from: e.target.value, to: to && e.target.value > to ? e.target.value : to })} />
      <span className="ui-date-range__word" aria-hidden>
        по
      </span>
      <input type="date" aria-label={labelTo} value={to} min={min} max={max} disabled={disabled} onChange={(e) => onChange({ from: from && e.target.value && e.target.value < from ? e.target.value : from, to: e.target.value })} />
    </span>
  )
}

/** Список ошибок проверки от сервера: «поле: что не так». */
export function ProblemList({ items }: { items: string[] }) {
  if (items.length === 0) return null
  return (
    <ul className="ui-problems" role="alert">
      {items.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  )
}

export interface SecretInputProps {
  /** Сохранён ли секрет на сервере («задан» / «не задан»). */
  isSet: boolean
  /** Новое значение секрета; пустая строка — «не менять». */
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

/**
 * Поле секрета (пароль, токен, ключ). Сохранённое значение не показывается никогда, даже если оно есть:
 * видно только «задан» / «не задан» и кнопка «Заменить». Новое значение вводится в скрытое поле.
 */
export function SecretInput({ isSet, value, onChange, disabled }: SecretInputProps) {
  const [open, setOpen] = useState(false)
  if (!open && value === '') {
    return (
      <div className="ui-secret">
        <Badge tone={isSet ? 'positive' : 'neutral'} dot>
          {isSet ? 'задан' : 'не задан'}
        </Badge>
        <Button size="sm" disabled={disabled} onClick={() => setOpen(true)}>
          {isSet ? 'Заменить' : 'Задать'}
        </Button>
      </div>
    )
  }
  return (
    <div className="ui-secret">
      <span className="ui-secret__input">
        <Input type="password" autoComplete="new-password" placeholder={isSet ? 'Новое значение вместо прежнего' : 'Значение'} value={value} onChange={onChange} disabled={disabled} autoFocus />
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          onChange('')
          setOpen(false)
        }}
      >
        Отмена
      </Button>
    </div>
  )
}
