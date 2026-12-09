import { useEffect, useMemo, useState } from 'react'
import { DsButton, DsIcon } from '../ds/components'
import { t, type Locale, type TranslationKey } from '../i18n'
import { filterPendingPlanBySelection, type PendingPlan, type PlanItemKind } from './plan-executor'

const KIND_BADGE_KEYS: Record<PlanItemKind, TranslationKey> = {
  create: 'assistant.permission.kindCreate',
  edit: 'assistant.permission.kindEdit',
  delete: 'assistant.permission.kindDelete',
  memory: 'assistant.permission.kindMemory',
}

export function AssistantPermissionCard({
  plan,
  applying,
  fixing = false,
  applyError = null,
  locale,
  onApprove,
  onDecline,
  onFixWithAi,
}: {
  plan: PendingPlan
  applying: boolean
  fixing?: boolean
  applyError?: string | null
  locale: Locale
  onApprove: (approvedPlan: PendingPlan) => void
  onDecline: () => void
  onFixWithAi?: () => void
}) {
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(plan.items.map(item => item.key)),
  )

  useEffect(() => {
    setSelectedKeys(new Set(plan.items.map(item => item.key)))
  }, [plan])

  const filteredPlan = useMemo(
    () => filterPendingPlanBySelection(plan, selectedKeys),
    [plan, selectedKeys],
  )

  const multiSelect = plan.items.length > 1
  const selectedCount = filteredPlan.items.length
  const hasDeletes = filteredPlan.hasDeletes
  const hasNonDeletes = filteredPlan.createCount + filteredPlan.editCount + filteredPlan.memoryCount > 0
  const hasValidationErrors = plan.validationErrors.length > 0
  const allErrors = useMemo(
    () => [
      ...plan.validationErrors,
      ...(applyError && !plan.validationErrors.includes(applyError) ? [applyError] : []),
    ],
    [plan.validationErrors, applyError],
  )
  const busy = applying || fixing

  const titleKey: TranslationKey = hasDeletes
    ? hasNonDeletes
      ? 'assistant.permission.titleMixedDelete'
      : 'assistant.permission.titleDelete'
    : 'assistant.permission.titleEdit'

  const approveLabel = hasDeletes
    ? selectedCount > 1
      ? t('assistant.permission.allowDeleteCount', { count: selectedCount }, locale)
      : t('assistant.permission.allowDelete', undefined, locale)
    : selectedCount > 1
      ? t('assistant.permission.allowChangesCount', { count: selectedCount }, locale)
      : t('assistant.permission.allowChanges', undefined, locale)

  function toggleItem(key: string) {
    setSelectedKeys(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <section
      className="ds-panel-inset ds-stack-2 assistant-plan-card"
      data-destructive={hasDeletes ? 'true' : undefined}
      role="region"
      aria-label={t(titleKey, undefined, locale)}
    >
      <div className="assistant-permission-header">
        <span
          className={`assistant-permission-icon ${hasDeletes ? 'assistant-permission-icon-danger' : ''}`}
          aria-hidden="true"
        >
          <DsIcon name={hasDeletes ? 'alertCircle' : 'lock'} size={16} />
        </span>
        <div className="assistant-permission-heading">
          <h3 className="ds-t-card">{t(titleKey, undefined, locale)}</h3>
          <p className="ds-t-tertiary">{t('assistant.permission.subtitle', undefined, locale)}</p>
        </div>
      </div>

      <div className="assistant-permission-summary" aria-label={t('assistant.planTitle', undefined, locale)}>
        {filteredPlan.createCount > 0 && (
          <span className="assistant-permission-stat assistant-permission-stat-create">
            {t('assistant.permission.statCreate', { count: filteredPlan.createCount }, locale)}
          </span>
        )}
        {filteredPlan.editCount > 0 && (
          <span className="assistant-permission-stat assistant-permission-stat-edit">
            {t('assistant.permission.statEdit', { count: filteredPlan.editCount }, locale)}
          </span>
        )}
        {filteredPlan.deleteCount > 0 && (
          <span className="assistant-permission-stat assistant-permission-stat-delete">
            {t('assistant.permission.statDelete', { count: filteredPlan.deleteCount }, locale)}
          </span>
        )}
        {filteredPlan.memoryCount > 0 && (
          <span className="assistant-permission-stat assistant-permission-stat-memory">
            {t('assistant.permission.statMemory', { count: filteredPlan.memoryCount }, locale)}
          </span>
        )}
      </div>

      <ul className="assistant-plan-list">
        {plan.items.map(item => {
          const checked = selectedKeys.has(item.key)
          return (
            <li
              key={item.key}
              className={`assistant-plan-item assistant-plan-item-${item.kind} ${!checked ? 'assistant-plan-item-unselected' : ''}`}
            >
              {multiSelect ? (
                <label className="assistant-plan-item-label">
                  <input
                    type="checkbox"
                    className="assistant-plan-checkbox"
                    checked={checked}
                    disabled={busy}
                    onChange={() => toggleItem(item.key)}
                  />
                  <span className="assistant-plan-item-body">
                    <span className="assistant-plan-item-top">
                      <span className={`assistant-plan-kind-tag assistant-plan-kind-tag-${item.kind}`}>
                        {t(KIND_BADGE_KEYS[item.kind], undefined, locale)}
                      </span>
                      <span className="ds-t-body assistant-plan-item-text">{item.label}</span>
                    </span>
                    {item.detail && (
                      <span className="ds-t-tertiary assistant-plan-item-detail">{item.detail}</span>
                    )}
                  </span>
                </label>
              ) : (
                <div className="assistant-plan-item-body">
                  <div className="assistant-plan-item-top">
                    <span className={`assistant-plan-kind-tag assistant-plan-kind-tag-${item.kind}`}>
                      {t(KIND_BADGE_KEYS[item.kind], undefined, locale)}
                    </span>
                    <span className="ds-t-body assistant-plan-item-text">{item.label}</span>
                  </div>
                  {item.detail && (
                    <span className="ds-t-tertiary assistant-plan-item-detail">{item.detail}</span>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {hasDeletes && (
        <div className="assistant-permission-warning" role="note">
          <DsIcon name="trash" size={15} />
          <span className="ds-t-tertiary">{t('assistant.permission.deleteWarning', undefined, locale)}</span>
        </div>
      )}

      {allErrors.length > 0 && (
        <div className="assistant-plan-errors ds-stack-1" role="alert">
          {allErrors.map((err, idx) => (
            <p key={idx} className="ds-field-error assistant-plan-error-line">{err}</p>
          ))}
          {!hasValidationErrors && onFixWithAi && (
            <DsButton
              variant="secondary"
              className="assistant-plan-inline-fix-btn"
              disabled={busy}
              onClick={onFixWithAi}
            >
              <DsIcon name="assistant" size={15} />
              <span>
                {fixing
                  ? t('assistant.permission.fixingWithAi', undefined, locale)
                  : t('assistant.permission.fixWithAi', undefined, locale)}
              </span>
            </DsButton>
          )}
        </div>
      )}

      <div className="assistant-permission-actions">
        <DsButton
          variant="secondary"
          disabled={busy}
          onClick={onDecline}
        >
          {t('assistant.permission.decline', undefined, locale)}
        </DsButton>
        {hasValidationErrors && onFixWithAi ? (
          <DsButton
            variant="primary"
            disabled={busy}
            onClick={onFixWithAi}
          >
            <DsIcon name="assistant" size={16} />
            <span>
              {fixing
                ? t('assistant.permission.fixingWithAi', undefined, locale)
                : t('assistant.permission.fixWithAi', undefined, locale)}
            </span>
          </DsButton>
        ) : (
          <DsButton
            variant={hasDeletes ? 'danger' : 'primary'}
            disabled={busy || selectedCount === 0 || hasValidationErrors}
            onClick={() => onApprove(filteredPlan)}
          >
            {approveLabel}
          </DsButton>
        )}
      </div>
    </section>
  )
}
