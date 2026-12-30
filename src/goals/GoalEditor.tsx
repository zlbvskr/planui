import { useId, useRef, useState } from 'react'
import { financialAmountsLabel, financialDeadlineLabel, minorAmountInput, parseMinorAmount } from '../domain/money'
import { GOAL_CURRENCIES } from '../domain/schemas'
import { goalProjects } from '../domain/progress'
import type { PlannerDatabase } from '../data/database'
import { usePlannerCommands } from '../data/queries'
import { attempt } from '../data/errors'
import type { Folder, Goal, LifeArea, Measure, Project } from '../domain/types'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsChipScroll,
  DsDateField,
  DsFormGroup,
  DsFormRow,
  DsPrimaryButton,
  DsSegmented,
  DsSwitch,
} from '../ds/components'
import { isCurrencyMeasureUnit, t, useLocale, type TranslationKey } from '../i18n'
import { shouldAutoFocusOnOpen } from '../ds/useVisualViewport'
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

const CURRENCY_OPTIONS = GOAL_CURRENCIES.map(code => ({ value: code, label: code }))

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
  initialProjectId,
  onCreated,
  spheres,
  folders,
  projects,
  today,
  initialDelete = false,
  close,
}: {
  db: PlannerDatabase
  goal?: Goal
  initialProjectId?: string
  onCreated?: (id: string) => void
  spheres: readonly LifeArea[]
  folders: readonly Folder[]
  projects: readonly Project[]
  today: string
  initialDelete?: boolean
  close: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const dismissRef = useRef<() => void>(null)
  const currency = useCurrency()
  const commands = usePlannerCommands(db)
  const activeSpheres = spheres.filter(s => !s.archivedAt)
  const sphereOptions = goal && !activeSpheres.some(s => s.id === goal.sphereId)
    ? [...activeSpheres, ...spheres.filter(s => s.id === goal.sphereId)]
    : activeSpheres

  const initialTitle = goal?.title ?? ''
  const initialSphereId = goal?.sphereId ?? activeSpheres[0]?.id ?? ''
  const initialDeadline = goal?.deadline ?? ''
  const initialHorizon = goal?.horizon ?? 'operational'
  const initialSource: ProgressSource = goal?.finance ? 'finance' : goal?.folderId ? 'folder'
    : initialProjectId || goal?.projectId || (!goal?.measure && goal?.linkedProjectIds?.length) ? 'project' : 'manual'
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
  const [horizon, setHorizon] = useState<'operational' | 'vector'>(initialHorizon)
  const [source, setSource] = useState<ProgressSource>(initialSource)
  const [folderId, setFolderId] = useState(initialFolderId)
  const [links, setLinks] = useState<string[] | undefined>(initialProjectId ? [initialProjectId] : goal?.linkedProjectIds)
  const [progressProjectId, setProgressProjectId] = useState(goal?.projectId ?? '')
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
  const linkedIds = links ?? (source === 'folder'
    ? projects.filter(project => project.folderId === folderId && (!folderActiveOnly || project.status === 'active')).map(project => project.id)
    : goal ? goalProjects(goal, projects).map(project => project.id) : [])
  const projectId = source !== 'project' ? null : linkedIds.length === 1 ? linkedIds[0]!
    : linkedIds.includes(progressProjectId) ? progressProjectId : null
  const linkPatch = links !== undefined || goal?.linkedProjectIds !== undefined ? { linkedProjectIds: linkedIds } : {}

  const isDirty =
    !confirmDelete &&
    (title !== initialTitle ||
      sphereId !== initialSphereId ||
      deadline !== initialDeadline ||
      horizon !== initialHorizon ||
      source !== initialSource ||
      (source === 'folder' && (folderId !== initialFolderId || folderActiveOnly !== (goal?.folderActiveOnly ?? false))) ||
      (goal && links !== goal.linkedProjectIds) ||
      (source === 'project' && projectId !== (goal?.projectId ?? null)) ||
      (source === 'finance' && (parsedCurrent !== goal?.finance?.currentAmount || parsedTarget !== goal?.finance?.targetAmount || financeCurrency !== goal?.finance?.currency)) ||
      (source === 'manual' &&
        (measureKey !== initialMeasureKey ||
          customUnit !== initialCustomUnit ||
          currentValue !== initialCurrentValue ||
          targetValue !== initialTargetValue ||
          boolValue !== initialBoolValue)))

  const sourceOptions = [
    { value: 'manual' as const, label: t('goals.manual', undefined, locale) },
    { value: 'folder' as const, label: t('common.folder', undefined, locale) },
    { value: 'project' as const, label: t('roadmap.projects', undefined, locale) },
    { value: 'finance' as const, label: t('goals.finance', undefined, locale) },
  ]

  function buildManualMeasure(): Measure | null {
    if (measureKey === 'none') return null
    if (measureKey === 'boolean') return { kind: 'boolean', current: boolValue }

    const parsedCurrentNum = currentValue.trim() === '' ? 0 : Number(currentValue.replace(',', '.'))
    if (!Number.isFinite(parsedCurrentNum) || parsedCurrentNum < 0) {
      throw new RangeError(t('goals.errorCurrentNonNeg', undefined, locale))
    }
    const trimmedTarget = targetValue.trim()
    let parsedTargetNum: number | null = null
    if (trimmedTarget !== '') {
      parsedTargetNum = Number(trimmedTarget.replace(',', '.'))
      if (!Number.isFinite(parsedTargetNum) || parsedTargetNum <= 0) {
        throw new RangeError(t('goals.errorTargetPos', undefined, locale))
      }
    }
    const unit = measureKey === 'pcs' ? customUnit.trim() || 'pcs' : measureKey
    return { kind: 'numeric', unit, current: parsedCurrentNum, target: parsedTargetNum }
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

    if (source === 'project' && !linkedIds.length) {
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
        const created = await commands.create('goals', {
          title,
          sphereId,
          startDate: effectiveStartDate,
          horizon,
          deadline: deadline || null,
          folderId: source === 'folder' ? folderId : null,
          folderActiveOnly: source === 'folder' && folderActiveOnly,
          projectId,
          ...linkPatch,
          finance: source === 'finance' ? finance : null,
          measure: source === 'manual' ? nextMeasure : null,
        })
        return created.id
      }

      if (source === 'folder') {
        await commands.saveGoal(
          goal.id,
          {
            title,
            sphereId,
            horizon,
            deadline: deadline || null,
            folderActiveOnly,
            projectId: null,
            ...linkPatch,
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
            horizon,
            deadline: deadline || null,
            measure: nextMeasure,
            projectId,
            ...linkPatch,
            finance: source === 'finance' ? finance : null,
          },
          goal.folderId ? { kind: 'unlink' } : { kind: 'keep' },
        )
      }
    })
    setBusy(false)
    if (result.ok) {
      if (result.value) onCreated?.(result.value)
      dismissRef.current?.()
    } else setError(result.error.message)
  }

  async function runAction(fn: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    const result = await attempt(fn)
    setBusy(false)
    if (result.ok) dismissRef.current?.()
    else setError(result.error.message)
  }

  const canSubmit = !busy && Boolean(title.trim()) && Boolean(sphereId) && (source !== 'folder' || Boolean(folderId)) && (source !== 'project' || linkedIds.length > 0)

  return (
    <DsBottomSheet
      dismissRef={dismissRef}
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
          <DsPrimaryButton type="submit" form={formId} disabled={!canSubmit}>
            {busy
              ? t('common.saving', undefined, locale)
              : goal
                ? t('common.save', undefined, locale)
                : t('common.create', undefined, locale)}
          </DsPrimaryButton>
        ) : undefined
      }
    >
      {confirmDelete && goal ? (
        <div className="ds-stack-3">
          <p className="ds-t-body">{t('goals.deleteConfirm', { title: goal.title }, locale)}</p>
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
          <div className="ds-stack-1">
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
        </div>
      ) : (
        <form
          id={formId}
          className="ds-stack-3"
          onSubmit={e => {
            e.preventDefault()
            void save(false)
          }}
        >
          <input
            type="text"
            className="ds-quick-input"
            aria-label={t('common.name', undefined, locale)}
            placeholder={t('goals.titlePlaceholder', undefined, locale)}
            required
            maxLength={1000}
            autoFocus={!goal && shouldAutoFocusOnOpen()}
            disabled={busy}
            value={title}
            onChange={e => {
              setTitle(e.target.value)
              setError('')
            }}
          />

          <div className="ds-field">
            <span className="ds-field-label">{t('goals.sphere', undefined, locale)}</span>
            {sphereOptions.length === 0 ? (
              <p className="ds-t-meta">{t('goals.noActiveSpheres', undefined, locale)}</p>
            ) : (
              <DsChipScroll activeKey={sphereId} ariaLabel={t('goals.sphere', undefined, locale)}>
                {sphereOptions.map(sphere => (
                  <DsChip
                    key={sphere.id}
                    active={sphereId === sphere.id}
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
              </DsChipScroll>
            )}
          </div>

          <div className="ds-field">
            <span className="ds-field-label">{t('goals.horizon', undefined, locale)}</span>
            <DsSegmented
              ariaLabel={t('goals.horizon', undefined, locale)}
              options={(['operational', 'vector'] as const).map(value => ({ value, label: t(`goals.horizon.${value}`, undefined, locale) }))}
              value={horizon}
              disabled={busy}
              onChange={setHorizon}
            />
          </div>

          <DsFormGroup>
            <DsDateField
              label={t('common.deadline', undefined, locale)}
              placeholder={t('goals.noDate', undefined, locale)}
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
              disabled={busy}
              onChange={next => {
                if (next !== 'folder' && source === 'folder' && !links) setLinks(linkedIds)
                if (next === 'folder' && source !== 'folder') setLinks(undefined)
                if (next !== 'project' && source === 'project' && !links) setLinks(linkedIds)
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
            <div className="ds-stack-3">
              <div className="ds-field">
                <span className="ds-field-label">{t('common.folder', undefined, locale)}</span>
                {folders.length === 0 ? (
                  <p className="ds-t-meta">{t('goals.noFolders', undefined, locale)}</p>
                ) : (
                  <DsChipScroll activeKey={folderId} ariaLabel={t('common.folder', undefined, locale)}>
                    {folders.map(folder => (
                      <DsChip
                        key={folder.id}
                        active={folderId === folder.id}
                        disabled={busy}
                        onClick={() => {
                          setFolderId(folder.id)
                          setLinks(undefined)
                          setConfirmReplaceManual(false)
                          setError('')
                        }}
                      >
                        <span className="ds-chip-dot" style={{ background: folder.color }} aria-hidden="true" />
                        <span>{folder.title}</span>
                      </DsChip>
                    ))}
                  </DsChipScroll>
                )}
              </div>

              <DsFormGroup>
                <DsFormRow label={t('goals.activeOnly', undefined, locale)}>
                  <DsSwitch
                    checked={folderActiveOnly}
                    disabled={busy}
                    ariaLabel={t('goals.activeOnly', undefined, locale)}
                    onChange={value => {
                      setFolderActiveOnly(value)
                      setLinks(undefined)
                    }}
                  />
                </DsFormRow>
              </DsFormGroup>

              {confirmReplaceManual && (
                <div className="ds-card ds-stack-2" role="alert">
                  <p className="ds-t-meta">{t('goals.replaceMeasureWarning', undefined, locale)}</p>
                  <DsPrimaryButton
                    disabled={busy}
                    onClick={() => {
                      void save(true)
                    }}
                  >
                    {t('goals.confirmReplace', undefined, locale)}
                  </DsPrimaryButton>
                </div>
              )}
            </div>
          ) : source === 'finance' ? (
            <div className="ds-stack-3">
              <div className="ds-field">
                <span className="ds-field-label">{t('goals.financeCurrency', undefined, locale)}</span>
                <DsSegmented
                  ariaLabel={t('goals.financeCurrency', undefined, locale)}
                  options={CURRENCY_OPTIONS}
                  value={financeCurrency}
                  disabled={busy}
                  onChange={setFinanceCurrency}
                />
              </div>

              <DsFormGroup>
                <DsFormRow label={t('goals.financeCurrent', undefined, locale)}>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="ds-form-row-inline-num"
                    placeholder="0"
                    disabled={busy}
                    value={financeCurrent}
                    onChange={event => setFinanceCurrent(event.target.value)}
                  />
                </DsFormRow>
                <DsFormRow label={t('common.target', undefined, locale)}>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="ds-form-row-inline-num"
                    placeholder="1000"
                    disabled={busy}
                    value={financeTarget}
                    onChange={event => setFinanceTarget(event.target.value)}
                  />
                </DsFormRow>
              </DsFormGroup>

              {finance && (
                <p className="ds-t-meta ds-num">
                  {financialAmountsLabel(finance)}
                  <br />
                  {horizon === 'operational' && financialDeadlineLabel(finance, deadline || null, today)}
                </p>
              )}
            </div>
          ) : source === 'project' ? null : (
            <div className="ds-stack-3">
              <div className="ds-field">
                <span className="ds-field-label">{t('common.measure', undefined, locale)}</span>
                <DsChipScroll activeKey={measureKey} ariaLabel={t('common.measure', undefined, locale)}>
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
                </DsChipScroll>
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

          <fieldset className="roadmap-links" disabled={busy}>
            <legend className="ds-t-card">{t('roadmap.linkedProjects')}</legend>
            {projects.length === 0 && <p className="ds-t-meta">{t('roadmap.noProjects')}</p>}
            {projects.map(project => (
              <label key={project.id} className="roadmap-link-option">
                <input
                  type="checkbox"
                  checked={linkedIds.includes(project.id)}
                  onChange={e => {
                    setLinks(e.target.checked ? [...linkedIds, project.id] : linkedIds.filter(id => id !== project.id))
                    setError('')
                  }}
                />
                <span>{project.title}</span>
              </label>
            ))}
          </fieldset>

          {source === 'project' && linkedIds.length > 1 && (
            <label className="ds-field">
              <span className="ds-field-label">{t('roadmap.progressSource')}</span>
              <select className="roadmap-progress-source" value={projectId ?? ''} disabled={busy}
                onChange={event => setProgressProjectId(event.target.value)}>
                <option value="">{t('roadmap.allTasks')}</option>
                {projects.filter(project => linkedIds.includes(project.id)).map(project => (
                  <option key={project.id} value={project.id}>{project.title}</option>
                ))}
              </select>
            </label>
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
