import { scoreColor } from '../domain/balance'
import type { LifeArea } from '../domain/types'
import { DsAnimatedNumber } from '../ds/components'
import { t, useLocale } from '../i18n'

function FocusChip({
  name,
  score,
  onClick,
}: {
  name: string
  score: number
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="balance-focus-chip"
      onClick={onClick}
    >
      <span
        className="balance-focus-dot"
        style={{ background: scoreColor(score) }}
        aria-hidden="true"
      />
      <span className="balance-focus-name">{name}</span>
      <span className="balance-focus-score">
        <DsAnimatedNumber value={score} />
      </span>
    </button>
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
  useLocale()
  if (boost.length === 0 && keep.length === 0) return null

  return (
    <div className="balance-focus" aria-label={t('balance.focusAria')}>
      {boost.length > 0 && (
        <div className="balance-focus-group">
          <span className="ds-t-meta">{t('balance.improve')}</span>
          <div className="balance-focus-chips">
            {boost.map(item => (
              <FocusChip
                key={item.sphere.id}
                name={item.sphere.name}
                score={item.score}
                onClick={() => onSelect(item.sphere.id)}
              />
            ))}
          </div>
        </div>
      )}

      {keep.length > 0 && (
        <div className="balance-focus-group">
          <span className="ds-t-meta">{t('balance.maintain')}</span>
          <div className="balance-focus-chips">
            {keep.map(item => (
              <FocusChip
                key={item.sphere.id}
                name={item.sphere.name}
                score={item.score}
                onClick={() => onSelect(item.sphere.id)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
