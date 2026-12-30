import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'
import { haptic } from './haptic'
import { DS_ACCENTS, interpolateScoreColor } from './tokens'
import { DsAnimatedNumber } from './AnimatedNumber'
import { DsCollapsible } from './DsPrimitives'
import { DsIcon } from './DsIcon'
import { blurActiveTextInput } from './useVisualViewport'
import { t, useLocale } from '../i18n'

/* Fields — 48px height, 14px radius, width:100%, min-width:0, appearance:none */
export function DsField({
  label,
  error,
  id,
  className = '',
  type,
  inputMode,
  enterKeyHint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string }) {
  const autoId = useId()
  const inputId = id ?? autoId
  const resolvedInputMode = inputMode ?? (type === 'number' ? 'numeric' : undefined)
  const resolvedEnterKeyHint = enterKeyHint ?? 'done'
  return (
    <div className="ds-field">
      <label className="ds-field-label" htmlFor={inputId}>
        {label}
      </label>
      <input
        {...props}
        type={type}
        inputMode={resolvedInputMode}
        enterKeyHint={resolvedEnterKeyHint}
        id={inputId}
        className={`ds-input ${className}`.trim()}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${inputId}-error` : undefined}
      />
      {error && (
        <span className="ds-field-error" id={`${inputId}-error`} role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

export function DsTextArea({
  label,
  error,
  id,
  className = '',
  autoGrow = true,
  value,
  onChange,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string; autoGrow?: boolean }) {
  const autoId = useId()
  const inputId = id ?? autoId
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    if (!autoGrow) return
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, 80)}px`
  }, [autoGrow, value])

  return (
    <div className="ds-field">
      {label ? (
        <label className="ds-field-label" htmlFor={inputId}>
          {label}
        </label>
      ) : null}
      <textarea
        {...props}
        ref={ref}
        id={inputId}
        value={value}
        onChange={onChange}
        className={`ds-input ds-textarea ${className}`.trim()}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${inputId}-error` : undefined}
      />
      {error && (
        <span className="ds-field-error" id={`${inputId}-error`} role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

export interface DsSelectOption<T extends string = string> {
  readonly value: T
  readonly label: string
}

/* Custom non-native Select (>4 options) with ChevronDown and inline collapsible option list */
export function DsSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder,
  disabled = false,
  id,
}: {
  label: string
  value: T
  options: readonly DsSelectOption<T>[]
  onChange: (next: T) => void
  placeholder?: string
  disabled?: boolean
  id?: string
}) {
  const autoId = useId()
  const triggerId = id ?? autoId
  const [open, setOpen] = useState(false)
  const selected = options.find(opt => opt.value === value)

  useEffect(() => {
    if (disabled && open) setOpen(false)
  }, [disabled, open])

  return (
    <div className="ds-select-wrap">
      <label className="ds-field-label" htmlFor={triggerId}>
        {label}
      </label>
      <button
        id={triggerId}
        type="button"
        className="ds-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (!open) blurActiveTextInput()
          haptic('tick')
          setOpen(prev => !prev)
        }}
      >
        <span className={`ds-select-value ${selected ? '' : 'is-placeholder'}`.trim()}>
          {selected?.label ?? placeholder ?? ''}
        </span>
        <span className="ds-select-chevron" aria-hidden="true">
          <DsIcon name="chevronDown" size={18} />
        </span>
      </button>
      <DsCollapsible open={open}>
        <div className="ds-select-list" role="listbox" aria-label={label}>
          {options.map(option => {
            const active = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                className="ds-select-option"
                onClick={() => {
                  haptic('tick')
                  onChange(option.value)
                  setOpen(false)
                }}
              >
                <span>{option.label}</span>
                {active && <DsIcon name="check" size={16} />}
              </button>
            )
          })}
        </div>
      </DsCollapsible>
    </div>
  )
}

export function DsFieldPair({ children }: { children: ReactNode }) {
  return <div className="ds-field-pair">{children}</div>
}

/* 8-accent 36px Circular Color Swatches — selected swatch shows ring + Check icon */
export function DsColorDots({
  value,
  onChange,
  ariaLabel,
}: {
  value: string
  onChange: (hex: string) => void
  ariaLabel?: string
}) {
  const locale = useLocale()
  return (
    <div className="ds-color-dots" role="group" aria-label={ariaLabel ?? t('common.color', undefined, locale)}>
      {DS_ACCENTS.map(accent => {
        const selected = value.toUpperCase() === accent.hex
        return (
          <button
            key={accent.hex}
            type="button"
            className="ds-color-dot-btn"
            aria-label={t(accent.nameKey, undefined, locale)}
            aria-pressed={selected}
            onClick={() => {
              haptic('tick')
              onChange(accent.hex)
            }}
          >
            <span className="ds-color-dot-fill" style={{ background: accent.hex }}>
              {selected && <DsIcon name="check" size={16} />}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/* Score 1-10 Slider */
export function DsScoreSlider({
  value,
  onChange,
  label,
}: {
  value: number
  onChange: (score: number) => void
  label: string
}) {
  const id = useId()
  const activeColor = interpolateScoreColor(value)
  const lastStepRef = useRef(value)
  lastStepRef.current = value
  return (
    <div className="ds-slider-wrap">
      <div className="ds-slider-head">
        <label className="ds-t-card" htmlFor={id}>
          {label}
        </label>
        <span className="ds-t-screen ds-num ds-slider-score" style={{ color: activeColor }}>
          <DsAnimatedNumber value={value} charStepPx={18} />
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={1}
        max={10}
        step={1}
        value={value}
        onChange={e => {
          const next = Number(e.target.value)
          if (next !== lastStepRef.current) {
            lastStepRef.current = next
            // The haptic proxy takes focus when clicked. Keep keyboard focus on the slider.
            if (!e.currentTarget.matches(':focus-visible')) haptic('tick')
          }
          onChange(next)
        }}
        className="ds-slider"
        aria-label={label}
      />
    </div>
  )
}
