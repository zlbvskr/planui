import { useLongPressAction } from './useLongPressAction'

export function DsBackRow({
  label,
  onBack,
  onLongPress,
}: {
  label: string
  onBack: () => void
  onLongPress?: () => void
}) {
  const pressProps = useLongPressAction({ onTap: onBack, onLongPress })

  return (
    <button type="button" className="ds-back-row" {...pressProps}>
      <span aria-hidden="true">‹</span>
      <span className="ds-back-row-text">{label}</span>
    </button>
  )
}
