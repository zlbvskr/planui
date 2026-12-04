import { useId, useState } from 'react'
import { financialAmountsLabel, financialDeadlineLabel, minorAmountInput, parseMinorAmount } from '../domain/money'
import { GOAL_CURRENCIES } from '../domain/schemas'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import type { Folder, Goal, LifeArea, Measure, Project } from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsDateField,
  DsFormGroup,
  DsFormRow,
  DsSegmented,
  DsSwitch,
} from '../ds/components'
import { isCurrencyMeasureUnit, t, useLocale, type TranslationKey } from '../i18n'
import { CURRENCY_META, useCurrency } from '../settings/preferences'

type ProgressSource = 'manual' | 'folder' | 'project' | 'finance'
type MeasureChipKey = 'none' | 'currency' | 'pcs' | '%' | 'boolean'

const MEASURE_CHIPS: readonly { value: MeasureChipKey; labelKey?: TranslationKey; rawLabel?: string }[] = [
  { value: 'none', labelKey: 'common.noMeasure' },
  { value: 'currency' },
  { value: 'pcs', labelKey: 'unit.pcs' },
  { value: '%', rawLabel: '%' },
  { value: 'boolean', labelKey: 'unit.boolean' },
]

function detectMeasureKey(measure: Measure | null): MeasureChipKey {
  if (!measure) return 'none'
  if (measure.kind === 'boolean') return 'boolean'
  if (isCurrencyMeasureUnit(measure.unit)) return 'currency'
  if (measure.unit === '%') return '%'
  return 'pcs'
}

function detectCustomUnit(measure: Measure | null): string {
  if (!measure || measure.kind !== 'numeric') return ''
  if (
    isCurrencyMeasureUnit(measure.unit) ||
    measure.unit === '%' ||
    measure.unit === 'од.' ||
    measure.unit === 'pcs'
  ) {
    return ''
  }
  return measure.unit
}

export function GoalEditor({
  db,
  goal,
  spheres,
  folders,
  projects,
  today,
  initialDelete = false,
  close,
}: {
  db: PlannerDatabase
  goal?: Goal
  spheres: readonly LifeArea[]
  folders: readonly Folder[]
  projects: readonly Project[]
  today: string
  initialDelete?: boolean
  close: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const currency = useCurrency()
  const commands = usePlannerCommands(db)
  const activeSpheres = spheres.filter(s => !s.archivedAt)
  const sphereOptions = goal && !activeSpheres.some(s => s.id === goal.sphereId)
    ? [...activeSpheres, ...spheres.filter(s => s.id === goal.sphereId)]
    : activeSpheres

  const initialTitle = goal?.title ?? ''
  const initialSphereId = goal?.sphereId ?? activeSpheres[0]?.id ?? ''
  const initialDeadline = goal?.deadline ?? ''
  const initialSource: ProgressSource = goal?.finance ? 'finance' : goal?.folderId ? 'folder' : goal?.projectId ? 'project' : 'manual'
  const initialFolderId = goal?.folderId ?? folders[0]?.id ?? ''
  const initialMeasureKey = detectMeasureKey(goal?.measure ?? null)
  const initialCustomUnit = detectCustomUnit(goal?.measure ?? null)
  const initialCurrentValue = goal?.measure?.kind === 'numeric' ? String(goal.measure.current) : '0'
  const initialTargetValue =
    goal?.measure?.kind === 'numeric' && goal.measure.target !== null ? String(goal.measure.target) : ''
  const initialBoolValue = Boolean(goal?.measure?.kind === 'boolean' && goal.measure.current)

  const [title, setTitle] = useState(initialTitle)
  const [sphereId, setSphereId] = useState(initialSphereId)
  const [deadline, setDeadline] = useState(initialDeadline)
  const [source, setSource] = useState<ProgressSource>(initialSource)
  const [folderId, setFolderId] = useState(initialFolderId)
  const [projectId, setProjectId] = useState(goal?.projectId ?? projects[0]?.id ?? '')
  const [folderActiveOnly, setFolderActiveOnly] = useState(goal?.folderActiveOnly ?? false)

  const [financeCurrent, setFinanceCurrent] = useState(goal?.finance ? minorAmountInput(goal.finance.currentAmount) : '0')
  const [financeTarget, setFinanceTarget] = useState(goal?.finance ? minorAmountInput(goal.finance.targetAmount) : '')
  const [financeCurrency, setFinanceCurrency] = useState<NonNullable<Goal['finance']>['currency']>(
    goal?.finance?.currency ?? (currency === 'USD' || currency === 'EUR' ? currency : 'UAH'),
  )
  const parsedCurrent = parseMinorAmount(financeCurrent)
  const parsedTarget = parseMinorAmount(financeTarget)
  const finance = parsedCurrent !== null && parsedTarget !== null && parsedTarget > 0
    ? { currentAmount: parsedCurrent, targetAmount: parsedTarget, currency: financeCurrency }
    : null

  const [measureKey, setMeasureKey] = useState<MeasureChipKey>(initialMeasureKey)
  const [customUnit, setCustomUnit] = useState<string>(initialCustomUnit)
  const [currentValue, setCurrentValue] = useState<string>(initialCurrentValue)
  const [targetValue, setTargetValue] = useState<string>(initialTargetValue)
  const [boolValue, setBoolValue] = useState<boolean>(initialBoolValue)

  const [confirmReplaceManual, setConfirmReplaceManual] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(Boolean(goal && initialDelete))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const isDirty =
    !confirmDelete &&
    (title !== initialTitle ||
      sphereId !== initialSphereId ||
      deadline !== initialDeadline ||
      source !== initialSource ||
      (source === 'folder' && (folderId !== initialFolderId || folderActiveOnly !== (goal?.folderActiveOnly ?? false))) ||
      (source === 'project' && projectId !== goal?.projectId) ||
      (source === 'finance' && (parsedCurrent !== goal?.finance?.currentAmount || parsedTarget !== goal?.finance?.targetAmount || financeCurrency !== goal?.finance?.currency)) ||
      (source === 'manual' &&
        (measureKey !== initialMeasureKey ||
          customUnit !== initialCustomUnit ||
          currentValue !== initialCurrentValue ||
          targetValue !== initialTargetValue ||
          boolValue !== initialBoolValue)))

  const sourceOptions = [
    { value: 'manual' as const, label: t('goals.manual', undefined, locale) },
    { value: 'folder' as const, label: t('common.folder') },
    { value: 'project' as const, label: t('projects.project') },
    { value: 'finance' as const, label: t('goals.finance') },
  ]

  function buildManualMeasure(): Measure | null {
    if (measureKey === 'none') return null
    if (measureKey === 'boolean') return { kind: 'boolean', current: boolValue }

    const parsedCurrent = currentValue.trim() === '' ? 0 : Number(currentValue.replace(',', '.'))
    if (!Number.isFinite(parsedCurrent) || parsedCurrent < 0) {
      throw new RangeError(t('goals.errorCurrentNonNeg', undefined, locale))
    }
    const trimmedTarget = targetValue.trim()
    let parsedTarget: number | null = null
    if (trimmedTarget !== '') {
      parsedTarget = Number(trimmedTarget.replace(',', '.'))
      if (!Number.isFinite(parsedTarget) || parsedTarget <= 0) {
        throw new RangeError(t('goals.errorTargetPos', undefined, locale))
      }
    }
    const unit = measureKey === 'pcs' ? customUnit.trim() || 'pcs' : measureKey
    return { kind: 'numeric', unit, current: parsedCurrent, target: parsedTarget }
  }

  async function save(forceReplaceManual = false) {
    setError('')
    const effectiveStartDate = goal ? goal.startDate : today

    if (!title.trim()) {
      setError(t('goals.errorTitle', undefined, locale))
      return
    }
    if (!sphereId) {
      setError(t('goals.errorSphere', undefined, locale))
      return
    }
    if (deadline && deadline < effectiveStartDate) {
      setError(t('goals.errorDeadline', undefined, locale))
      return
    }
    if (source === 'folder' && !folderId) {
      setError(t('goals.errorFolder', undefined, locale))
      return
    }

    if (source === 'project' && !projectId) {
      setError(t('goals.chooseProject'))
      return
    }

    if (source === 'finance' && !finance) {
      setError(t('goals.financeInvalid'))
      return
    }

    let nextMeasure: Measure | null = null
    if (source === 'manual') {
      try {
        nextMeasure = buildManualMeasure()
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t('goals.errorMeasure', undefined, locale))
        return
      }
    }

    const linkingOverManual = Boolean(
      goal && !goal.folderId && goal.measure !== null && source === 'folder' && folderId,
    )

    if (linkingOverManual && !forceReplaceManual) {
      setConfirmReplaceManual(true)
      return
    }

    setBusy(true)
    const result = await attempt(async () => {
      if (!goal) {
        await commands.create('goals', {
          title,
          sphereId,
          startDate: effectiveStartDate,
          deadline: deadline || null,
          folderId: source === 'folder' ? folderId : null,
          folderActiveOnly: source === 'folder' && folderActiveOnly,
          projectId: source === 'project' ? projectId : null,
          finance: source === 'finance' ? finance : null,
          measure: source === 'manual' ? nextMeasure : null,
        })
        return
      }

      if (source === 'folder') {
        await commands.saveGoal(
          goal.id,
          {
            title,
            sphereId,
            deadline: deadline || null,
            folderActiveOnly,
            projectId: null,
          },
          goal.folderId === folderId
            ? { kind: 'keep' }
            : {
                kind: 'link',
                folderId,
                confirmation: forceReplaceManual ? 'replace-manual-measure' : undefined,
              },
        )
      } else {
        await commands.saveGoal(
          goal.id,
          {
            title,
            sphereId,
            deadline: deadline || null,
            measure: nextMeasure,
            projectId: source === 'project' ? projectId : null,
            finance: source === 'finance' ? finance : null,
          },
          goal.folderId ? { kind: 'unlink' } : { kind: 'keep' },
        )
      }
    })
    setBusy(false)
    if (result.ok) close()
    else setError(result.error.message)
  }

  async function runAction(fn: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    const result = await attempt(fn)
    setBusy(false)
    if (result.ok) close()
    else setError(result.error.message)
  }

  const canSubmit = !busy && Boolean(title.trim()) && Boolean(sphereId) && (source !== 'folder' || Boolean(folderId)) && (source !== 'project' || Boolean(projectId))

  return (
    <DsBottomSheet
      open
      title={
        confirmDelete
          ? t('common.deleting', undefined, locale)
          : goal
            ? t('common.edit', undefined, locale)
            : t('goals.newGoal', undefined, locale)
      }
      dirty={isDirty}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        !confirmDelete && !confirmReplaceManual ? (
          <DsButton type="submit" form={formId} variant="primary" disabled={!canSubmit}>
            {busy
              ? t('common.saving', undefined, locale)
              : goal
                ? t('common.save', undefined, locale)
                : t('common.create', undefined, locale)}
          </DsButton>
        ) : undefined
      }
    >
      {confirmDelete && goal ? (
        <div className="ds-stack-2">
          <p className="ds-t-body">{t('goals.deleteConfirm', { title: goal.title }, locale)}</p>
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
          <DsButton
            variant="danger"
            disabled={busy}
            onClick={() => {
              void runAction(() => commands.removeContainer('goals', goal.id))
            }}
          >
            {t('common.confirmDelete', undefined, locale)}
          </DsButton>
          <DsButton variant="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>
            {t('common.cancel', undefined, locale)}
          </DsButton>
        </div>
      ) : (
        <form
          id={formId}
          className="ds-stack-2"
          onSubmit={e => {
            e.preventDefault()
            void save(false)
          }}
        >
          <DsFormGroup>
            <div className="ds-form-row-input-wrap">
              <input
                type="text"
                className="ds-form-row-input"
                aria-label={t('common.name', undefined, locale)}
                placeholder={t('goals.titlePlaceholder', undefined, locale)}
                required
                maxLength={1000}
                disabled={busy}
                value={title}
                onChange={e => {
                  setTitle(e.target.value)
                  setError('')
                }}
              />
            </div>
          </DsFormGroup>

          <div className="ds-field">
            <span className="ds-field-label">{t('goals.sphere', undefined, locale)}</span>
            {sphereOptions.length === 0 ? (
              <p className="ds-t-meta">{t('goals.noActiveSpheres', undefined, locale)}</p>
            ) : (
              <div className="ds-chip-row-scroll" role="group" aria-label={t('goals.sphere', undefined, locale)}>
                {sphereOptions.map(sphere => (
                  <DsChip
                    key={sphere.id}
                    active={sphereId === sphere.id}
                    accentColor={sphere.color}
                    disabled={busy}
                    onClick={() => {
                      setSphereId(sphere.id)
                      setError('')
                    }}
                  >
                    <span className="ds-chip-dot" style={{ background: sphere.color }} aria-hidden="true" />
                    <span>{sphere.name}</span>
                  </DsChip>
                ))}
              </div>
            )}
          </div>

          <DsFormGroup>
            <DsDateField
              label={t('common.deadline', undefined, locale)}
              placeholder={t('goals.noDate')}
              allowClear
              value={deadline}
              onChange={iso => {
                setDeadline(iso)
                setError('')
              }}
            />
          </DsFormGroup>

          <div className="ds-field">
            <span className="ds-field-label">{t('common.progress', undefined, locale)}</span>
            <DsSegmented
              ariaLabel={t('common.progress', undefined, locale)}
              options={sourceOptions}
              value={source}
              onChange={next => {
                setSource(next)
                setConfirmReplaceManual(false)
                setError('')
                if (next === 'folder' && !folderId && folders[0]) {
                  setFolderId(folders[0].id)
                }
              }}
            />
          </div>

          {source === 'folder' ? (
            <div className="ds-field">
              <span className="ds-field-label">{t('common.folder', undefined, locale)}</span>
              {folders.length === 0 ? (
                <p className="ds-t-meta">{t('goals.noFolders', undefined, locale)}</p>
              ) : (
                <div className="ds-chip-row-scroll" role="group" aria-label={t('common.folder', undefined, locale)}>
                  {folders.map(folder => (
                    <DsChip
                      key={folder.id}
                      active={folderId === folder.id}
                      accentColor={folder.color}
                      disabled={busy}
                      onClick={() => {
                        setFolderId(folder.id)
                        setConfirmReplaceManual(false)
                        setError('')
                      }}
                    >
                      <span className="ds-chip-dot" style={{ background: folder.color }} aria-hidden="true" />
                      <span>{folder.title}</span>
                    </DsChip>
                  ))}
                </div>
              )}

              <label className="proj-check-option">
                <input type="checkbox" checked={folderActiveOnly} onChange={event => setFolderActiveOnly(event.target.checked)} />
                {t('goals.activeOnly')}
              </label>

              {confirmReplaceManual && (
                <div className="ds-card ds-stack-1" role="alert">
                  <p className="ds-t-meta">{t('goals.replaceMeasureWarning', undefined, locale)}</p>
                  <DsButton
                    variant="primary"
                    disabled={busy}
                    onClick={() => {
                      void save(true)
                    }}
                  >
                    {t('goals.confirmReplace', undefined, locale)}
                  </DsButton>
                </div>
              )}
            </div>
          ) : source === 'finance' ? (
            <DsFormGroup>
              <label className="ds-field">
                <span>{t('goals.financeCurrency')}</span>
                <select className="ds-input" aria-label={t('goals.financeCurrency')} value={financeCurrency} onChange={event => setFinanceCurrency(event.target.value as typeof financeCurrency)}>
                  {GOAL_CURRENCIES.map(code => <option key={code}>{code}</option>)}
                </select>
              </label>
              <label className="ds-field">
                <span>{t('goals.financeCurrent')}</span>
                <input className="ds-input" inputMode="decimal" value={financeCurrent} onChange={event => setFinanceCurrent(event.target.value)} />
              </label>
              <label className="ds-field">
                <span>{t('common.target')}</span>
                <input className="ds-input" inputMode="decimal" value={financeTarget} onChange={event => setFinanceTarget(event.target.value)} />
              </label>
              {finance && <p className="ds-t-meta ds-num">
                {financialAmountsLabel(finance)}<br />{financialDeadlineLabel(finance, deadline || null, today)}
              </p>}
            </DsFormGroup>
          ) : source === 'project' ? (
            <label className="ds-field">
              <span>{t('goals.chooseProject')}</span>
              <select className="ds-input" aria-label={t('goals.chooseProject')} value={projectId} onChange={event => setProjectId(event.target.value)}>
                <option value="">{t('goals.chooseProject')}</option>
                {projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}
              </select>
            </label>
          ) : (
            <div className="ds-stack-2">
              <div className="ds-field">
                <span className="ds-field-label">{t('common.measure', undefined, locale)}</span>
                <div className="ds-chip-row-scroll" role="group" aria-label={t('common.measure', undefined, locale)}>
                  {MEASURE_CHIPS.map(chip => (
                    <DsChip
                      key={chip.value}
                      active={measureKey === chip.value}
                      disabled={busy}
                      onClick={() => {
                        setMeasureKey(chip.value)
                        if (chip.value === '%' && !targetValue) setTargetValue('100')
                        setError('')
                      }}
                    >
                      {chip.value === 'currency'
                        ? CURRENCY_META[currency].label
                        : chip.labelKey
                          ? t(chip.labelKey, undefined, locale)
                          : chip.rawLabel}
                    </DsChip>
                  ))}
                </div>
              </div>

              {(measureKey === 'currency' || measureKey === 'pcs' || measureKey === '%') && (
                <DsFormGroup>
                  {measureKey === 'pcs' && (
                    <DsFormRow label={t('common.unit', undefined, locale)}>
                      <input
                        type="text"
                        className="ds-form-row-inline-num"
                        style={{ textAlign: 'left', width: '6.5rem' }}
                        placeholder={t('common.unitPlaceholder', undefined, locale)}
                        maxLength={24}
                        disabled={busy}
                        value={customUnit}
                        onChange={e => {
                          setCustomUnit(e.target.value)
                          setError('')
                        }}
                      />
                    </DsFormRow>
                  )}
                  <DsFormRow label={t('common.current', undefined, locale)}>
                    <input
                      type="text"
                      inputMode="decimal"
                      className="ds-form-row-inline-num"
                      placeholder="0"
                      disabled={busy}
                      value={currentValue}
                      onChange={e => {
                        setCurrentValue(e.target.value)
                        setError('')
                      }}
                    />
                  </DsFormRow>
                  <DsFormRow label={t('common.target', undefined, locale)}>
                    <input
                      type="text"
                      inputMode="decimal"
                      className="ds-form-row-inline-num"
                      placeholder={measureKey === '%' ? '100' : '10'}
                      disabled={busy}
                      value={targetValue}
                      onChange={e => {
                        setTargetValue(e.target.value)
                        setError('')
                      }}
                    />
                  </DsFormRow>
                </DsFormGroup>
              )}

              {measureKey === 'boolean' && (
                <DsFormGroup>
                  <DsFormRow label={t('common.completedState', undefined, locale)}>
                    <DsSwitch
                      checked={boolValue}
                      disabled={busy}
                      ariaLabel={t('goals.completionStateAria', undefined, locale)}
                      onChange={setBoolValue}
                    />
                  </DsFormRow>
                </DsFormGroup>
              )}
            </div>
          )}

          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}

          {goal && (
            <div className="ds-stack-1">
              <DsButton
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  void runAction(() => (goal.completedAt ? commands.reopenGoal(goal.id) : commands.completeGoal(goal.id)))
                }}
              >
                {goal.completedAt ? t('common.returnToActive', undefined, locale) : t('common.complete', undefined, locale)}
              </DsButton>
              <DsButton variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>
                {t('common.delete', undefined, locale)}
              </DsButton>
            </div>
          )}
        </form>
      )}
    </DsBottomSheet>
  )
}
