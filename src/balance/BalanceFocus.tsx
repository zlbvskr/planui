import type { LifeArea } from '../domain/types'
import { DsAnimatedNumber, DsChip, DsChipScroll } from '../ds/components'
import { t, useLocale } from '../i18n'

function FocusChip({
  sphere,
  score,
  onClick,
}: {
  sphere: LifeArea
  score: number
  onClick: () => void
}) {
  return (
    <DsChip className="balance-focus-chip" onClick={onClick}>
      <span
        className="balance-focus-dot"
        style={{ background: sphere.color }}
        aria-hidden="true"
      />
      <span className="balance-focus-name">{sphere.name}</span>
      <span className="balance-focus-score ds-num">
        <DsAnimatedNumber value={score} />
      </span>
    </DsChip>
  )
}

export function BalanceFocus({
  boost,
  keep,
  onSelect,
}: {
  boost: Array<{ sphere: LifeArea; score: number }>
  keep: Array<{ sphere: LifeArea; score: number }>
  onSelect: (sphereId: string) => void
}) {
  const locale = useLocale()
  if (boost.length === 0 && keep.length === 0) return null

  return (
    <div className="balance-focus" aria-label={t('balance.focusAria', undefined, locale)}>
      {boost.length > 0 && (
        <div className="balance-focus-group">
          <span className="ds-t-meta">{t('balance.improve', undefined, locale)}</span>
          <DsChipScroll>
            {boost.map(item => (
              <FocusChip
                key={item.sphere.id}
                sphere={item.sphere}
                score={item.score}
                onClick={() => onSelect(item.sphere.id)}
              />
            ))}
          </DsChipScroll>
        </div>
      )}

      {keep.length > 0 && (
        <div className="balance-focus-group">
          <span className="ds-t-meta">{t('balance.maintain', undefined, locale)}</span>
          <DsChipScroll>
            {keep.map(item => (
              <FocusChip
                key={item.sphere.id}
                sphere={item.sphere}
                score={item.score}
                onClick={() => onSelect(item.sphere.id)}
              />
            ))}
          </DsChipScroll>
        </div>
      )}
    </div>
  )
}
