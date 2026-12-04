import { forwardRef, useEffect, useState } from 'react'
import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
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

/* Button — primary (full-width solid fill), secondary (outlined), danger (red text), circle, fab */
export type DsButtonVariant = 'primary' | 'secondary' | 'danger' | 'circle' | 'circle-primary' | 'fab'

export function DsButton({
  variant = 'secondary',
  type = 'button',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: DsButtonVariant }) {
  const variantClass =
    variant === 'fab'
      ? 'ds-fab-add'
      : variant === 'circle-primary'
        ? 'ds-btn-circle ds-btn-circle-primary'
        : `ds-btn-${variant}`
  return <button {...props} type={type} className={`ds-btn ${variantClass} ${className}`.trim()} />
}

/* PrimaryButton — full-width primary action button */
export function DsPrimaryButton({
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <DsButton {...props} variant="primary" className={className} />
}

/* IconButton — ghost (borderless header/row icon) or subtle (32px filled circle with >=44px hit target) */
export function DsIconButton({
  variant = 'ghost',
  type = 'button',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'ghost' | 'subtle' }) {
  return (
    <button
      {...props}
      type={type}
      className={`ds-icon-btn ds-icon-btn-${variant} ${className}`.trim()}
    />
  )
}

/* Chip — 999px pill, uniform selection style, optional integrated clear × action */
export const DsChip = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    active?: boolean
    accentColor?: string
    onClear?: () => void
    clearLabel?: string
  }
>(function DsChip(
  { active = false, accentColor: _accentColor, onClear, clearLabel, className = '', style, type = 'button', children, ...props },
  ref,
) {
  const button = (
    <button
      ref={ref}
      {...props}
      type={type}
      aria-pressed={active}
      style={style}
      className={`ds-chip ${className}`.trim()}
    >
      {children}
    </button>
  )
  if (!onClear) return button
  return (
    <span className="ds-chip-group" data-active={active ? 'true' : undefined}>
      {button}
      <button
        type="button"
        className="ds-chip-clear"
        aria-label={clearLabel}
        disabled={props.disabled}
        onClick={e => {
          e.stopPropagation()
          haptic('tick')
          onClear()
        }}
      >
        <DsIcon name="close" size={14} />
      </button>
    </span>
  )
})

/* Horizontal chip scroller with right-edge fade and automatic scroll-into-view for active chip */
export function DsChipScroll({
  activeKey,
  className = '',
  role,
  ariaLabel,
  children,
}: {
  activeKey?: string | null
  className?: string
  role?: string
  ariaLabel?: string
  children: ReactNode
}) {
  const [node, setNode] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!node) return
    const selected = node.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (selected && typeof selected.scrollIntoView === 'function') {
      selected.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        inline: 'nearest',
        block: 'nearest',
      })
    }
  }, [node, activeKey])

  return (
    <div className={`ds-chip-scroll-fade ${className}`.trim()}>
      <div ref={setNode} className="ds-chip-row-scroll" role={role} aria-label={ariaLabel}>
        {children}
      </div>
    </div>
  )
}

/* Segmented Control — uniform surface-3 + border-selected active thumb */
export interface DsSegmentOption<T extends string> {
  readonly value: T
  readonly label: string
}

export function DsSegmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  options: readonly DsSegmentOption<T>[]
  value: T
  onChange: (next: T) => void
  ariaLabel: string
  disabled?: boolean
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
          disabled={disabled}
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

/* Centered Empty State with soft circular icon, max-width 260px text, and optional CTA */
export function DsEmptyState({
  icon,
  message,
  actionLabel,
  onAction,
  compact = false,
  actionVariant = 'secondary',
  actionIcon,
}: {
  icon: DsIconName
  message: string
  actionLabel?: string
  onAction?: () => void
  compact?: boolean
  actionVariant?: 'secondary' | 'text'
  actionIcon?: DsIconName
}) {
  return (
    <div className={`ds-empty-state ${compact ? 'ds-empty-state-compact' : ''}`.trim()}>
      {!compact && (
        <div className="ds-empty-icon" aria-hidden="true">
          <DsIcon name={icon} size={24} />
        </div>
      )}
      <p className={`${compact ? 'ds-t-meta' : 'ds-t-body'} ds-empty-msg`}>{message}</p>
      {actionLabel && onAction && (
        actionVariant === 'text' ? (
          <button type="button" className="ds-empty-action-text" onClick={onAction}>
            {actionIcon && <DsIcon name={actionIcon} size={16} />}
            <span>{actionLabel}</span>
          </button>
        ) : (
          <DsButton variant="secondary" className="ds-empty-action" onClick={onAction}>
            {actionIcon && <DsIcon name={actionIcon} size={16} />}
            <span>{actionLabel}</span>
          </DsButton>
        )
      )}
    </div>
  )
}
