import { useId, useRef } from 'react'
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'
import { haptic } from './haptic'
import { DS_ACCENTS, interpolateScoreColor } from './tokens'
import { DsAnimatedNumber } from './AnimatedNumber'
import { t, useLocale } from '../i18n'

/* Fields — 48px height, vertically centered date/time, width:100%, min-width:0, appearance:none */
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
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string }) {
  const autoId = useId()
  const inputId = id ?? autoId
  return (
    <div className="ds-field">
      <label className="ds-field-label" htmlFor={inputId}>
        {label}
      </label>
      <textarea
        {...props}
        id={inputId}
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

export function DsFieldPair({ children }: { children: ReactNode }) {
  return <div className="ds-field-pair">{children}</div>
}

/* 8-accent Circular Color Dots (compact palette for edit sheets) */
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
      {DS_ACCENTS.map(accent => (
        <button
          key={accent.hex}
          type="button"
          className="ds-color-dot-btn"
          aria-label={t(accent.nameKey, undefined, locale)}
          aria-pressed={value.toUpperCase() === accent.hex}
          onClick={() => onChange(accent.hex)}
        >
          <span className="ds-color-dot-fill" style={{ background: accent.hex }} />
        </button>
      ))}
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
            haptic('tick')
          }
          onChange(next)
        }}
        className="ds-slider"
        aria-label={label}
      />
    </div>
  )
}
