import { forwardRef, useEffect, useState } from 'react'
import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { haptic } from './haptic'
import { prefersReducedMotion } from './motion'
import { DsIcon, type DsIconName } from './DsIcon'

/* Card */
export function DsCard({
  flush = false,
  className = '',
  ...props
}: HTMLAttributes<HTMLDivElement> & { flush?: boolean }) {
  return <div {...props} className={`ds-card ${flush ? 'ds-card-flush' : ''} ${className}`.trim()} />
}

/* Progress — 4px, entity color, never white; animates scaleX 400ms */
export function DsProgress({
  value,
  color,
  label,
}: {
  value: number
  color: string
  label?: string
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)))
  const [armed, setArmed] = useState(() => prefersReducedMotion())

  useEffect(() => {
    if (armed) return
    let raf2 = 0
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setArmed(true)
      })
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
    }
  }, [armed])

  return (
    <div
      className="ds-progress"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div
        className="ds-progress-fill"
        style={{
          ['--ds-progress' as string]: armed ? String(clamped / 100) : '0',
          ['--ds-entity-color' as string]: color,
        }}
      />
    </div>
  )
}

/* Collapsible container — height collapse via grid-template-rows 1fr -> 0fr */
export function DsCollapsible({
  open,
  children,
}: {
  open: boolean
  children: ReactNode
}) {
  return (
    <div className="ds-collapse" data-collapsed={!open ? 'true' : undefined}>
      <div className="ds-collapse-inner" aria-hidden={!open} inert={!open}>
        {children}
      </div>
    </div>
  )
}

/* Button — primary (full-width solid fill), secondary (outlined), danger (red text), circle */
export type DsButtonVariant = 'primary' | 'secondary' | 'danger' | 'circle' | 'circle-primary'

export function DsButton({
  variant = 'secondary',
  type = 'button',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: DsButtonVariant }) {
  const variantClass =
    variant === 'circle-primary'
      ? 'ds-btn-circle ds-btn-circle-primary'
      : `ds-btn-${variant}`
  return <button {...props} type={type} className={`ds-btn ${variantClass} ${className}`.trim()} />
}

/* Chip — neutral elevated active state with crisp border (or entity accentColor), never solid white slab */
export const DsChip = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; accentColor?: string }
>(function DsChip({ active = false, accentColor, className = '', style, type = 'button', children, ...props }, ref) {
  const mergedStyle: CSSProperties | undefined = accentColor
    ? { ...style, ['--chip-accent' as string]: accentColor }
    : style
  return (
    <button
      ref={ref}
      {...props}
      type={type}
      aria-pressed={active}
      style={mergedStyle}
      className={`ds-chip ${className}`.trim()}
    >
      {children}
    </button>
  )
})

/* Segmented Control — elevated active thumb with crisp outline */
export interface DsSegmentOption<T extends string> {
  readonly value: T
  readonly label: string
}

export function DsSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: readonly DsSegmentOption<T>[]
  value: T
  onChange: (next: T) => void
  ariaLabel: string
}) {
  return (
    <div
      className="ds-segmented"
      role="group"
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(${Math.max(1, options.length)}, minmax(0, 1fr))` }}
    >
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          className="ds-segment"
          aria-pressed={value === option.value}
          onClick={() => {
            if (option.value !== value) {
              haptic('tick')
              onChange(option.value)
            }
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/* Subtle thin text-tab switcher for quick-add forms */
export function DsTextTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: readonly DsSegmentOption<T>[]
  value: T
  onChange: (next: T) => void
  ariaLabel: string
}) {
  return (
    <div className="ds-text-tabs" role="tablist" aria-label={ariaLabel}>
      {options.map(option => {
        const selected = value === option.value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            className="ds-text-tab"
            onClick={() => {
              if (!selected) {
                haptic('tick')
                onChange(option.value)
              }
            }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/* Tactile iOS-style Switch */
export function DsSwitch({
  checked,
  onChange,
  ariaLabel,
  id,
  disabled = false,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  ariaLabel?: string
  id?: string
  disabled?: boolean
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className="ds-switch"
      onClick={() => {
        haptic('tick')
        onChange(!checked)
      }}
    >
      <span className="ds-switch-track" aria-hidden="true">
        <span className="ds-switch-thumb" />
      </span>
    </button>
  )
}

/* iOS Settings-style Form Group & Row */
export function DsFormGroup({
  title,
  children,
  className = '',
}: {
  title?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`ds-form-group-wrap ${className}`.trim()}>
      {title && <div className="ds-form-group-title">{title}</div>}
      <div className="ds-form-group">{children}</div>
    </div>
  )
}

export function DsFormRow({
  label,
  icon,
  children,
  className = '',
}: {
  label: string
  icon?: DsIconName
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`ds-form-row ${className}`.trim()}>
      <span className="ds-form-row-label">
        {icon && <DsIcon name={icon} size={18} />}
        <span>{label}</span>
      </span>
      <div className="ds-form-row-control">{children}</div>
    </div>
  )
}

/* Centered Empty State with muted icon, one sentence, and optional CTA */
export function DsEmptyState({
  icon,
  message,
  actionLabel,
  onAction,
}: {
  icon: DsIconName
  message: string
  actionLabel?: string
  onAction?: () => void
}) {
  return (
    <div className="ds-empty-state">
      <div className="ds-empty-icon" aria-hidden="true">
        <DsIcon name={icon} size={28} />
      </div>
      <p className="ds-t-body ds-empty-msg">{message}</p>
      {actionLabel && onAction && (
        <DsButton variant="secondary" className="ds-empty-action" onClick={onAction}>
          {actionLabel}
        </DsButton>
      )}
    </div>
  )
}
