import { useId, useRef, useState } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { usePlannerCommands } from '../data/queries'
import type { PlannerDatabase } from '../data/database'
import { attempt } from '../data/errors'
import {
  historyWithChangedTenDescriptions,
  scoreColor,
  scoreInkColor,
} from '../domain/balance'
import {
  formatAssessmentsCountUk,
  formatGoalsCountUk,
} from '../domain/ukrainian'
import type { BalanceAssessment, LifeArea } from '../domain/types'
import { balanceQuestion } from '../domain/life-areas'
import {
  DsBottomSheet,
  DsButton,
  DsChip,
  DsColorDots,
  DsField,
  DsIcon,
  DsIconButton,
  DsPrimaryButton,
  DsScoreSlider,
  DsTextArea,
} from '../ds/components'
import { formatNumericDate, t, useLocale } from '../i18n'
import { formatClockTime, useTimeFormat, type TimeFormatPreference } from '../settings/preferences'
import { showUndoToast } from '../ui/undo-toast'

function formatHistoryDate(entry: BalanceAssessment, timeFormat: TimeFormatPreference): string {
  const dateLabel = formatNumericDate(entry.localDate, { withYear: true })
  const zdt = Temporal.Instant.from(entry.assessedAt).toZonedDateTimeISO(entry.timeZone)
  return `${dateLabel} · ${formatClockTime(zdt.hour, zdt.minute, timeFormat)}`
}

export function SphereSheet({
  db,
  sphere,
  activeSpheres,
  latest,
  history,
  goalCount,
  initialAction,
  close,
}: {
  db: PlannerDatabase
  sphere: LifeArea
  activeSpheres: readonly LifeArea[]
  latest: BalanceAssessment | null
  history: readonly BalanceAssessment[]
  goalCount: number
  initialAction?: 'delete' | 'archive'
  close: () => void
}) {
  const locale = useLocale()
  const formId = useId()
  const dismissRef = useRef<() => void>(null)
  const timeFormat = useTimeFormat()
  const commands = usePlannerCommands(db)
  const [scoreDraft, setScoreDraft] = useState<number | null>(null)
  const [comment, setComment] = useState('')
  const [tenDraft, setTenDraft] = useState<string>(sphere.tenDescription)
  const [nameDraft, setNameDraft] = useState<string>(sphere.name)
  const [colorDraft, setColorDraft] = useState<string>(sphere.color)
  const [archiveConfirm, setArchiveConfirm] = useState(
    initialAction === 'delete' || initialAction === 'archive',
  )
  const [reassignTargetId, setReassignTargetId] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [deletingEntryId, setDeletingEntryId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const activeScore = scoreDraft ?? latest?.score ?? 5
  const working = busy || deletingEntryId !== null
  const otherActiveSpheres = activeSpheres.filter(s => s.id !== sphere.id)
  const historyRows = historyWithChangedTenDescriptions(history)
  const canSaveSettings =
    !working &&
    nameDraft.trim().length > 0 &&
    (nameDraft.trim() !== sphere.name || colorDraft.toUpperCase() !== sphere.color.toUpperCase())
  const dirty =
    !sphere.archivedAt &&
    ((scoreDraft !== null && scoreDraft !== (latest?.score ?? 5)) ||
      tenDraft !== sphere.tenDescription || comment !== '' ||
      nameDraft !== sphere.name ||
      colorDraft.toUpperCase() !== sphere.color.toUpperCase())

  async function saveAssessment() {
    setBusy(true)
    setError('')
    const r = await attempt(() => commands.assessBalance(sphere.id, activeScore, tenDraft, comment))
    setBusy(false)
    if (r.ok) dismissRef.current?.()
    else setError(r.error.message)
  }

  async function removeHistoryEntry(entry: BalanceAssessment) {
    if (working) return
    setDeletingEntryId(entry.id)
    setError('')
    const r = await attempt(() => commands.deleteBalanceEntry(entry.id))
    setDeletingEntryId(null)
    if (!r.ok) {
      setError(r.error.message)
      return
    }
    showUndoToast({
      message: t('balance.historyDeleted', { score: entry.score }, locale),
      onUndo: async () => {
        const restored = await attempt(() => commands.restoreRecords(r.value.records))
        if (!restored.ok) setError(restored.error.message)
      },
    })
  }

  async function saveSphereDetails() {
    setBusy(true)
    setError('')
    const r = await attempt(() =>
      commands.edit('spheres', sphere.id, { name: nameDraft, color: colorDraft }),
    )
    setBusy(false)
    if (!r.ok) setError(r.error.message)
  }

  async function confirmArchive() {
    setBusy(true)
    setError('')
    const r = await attempt(() =>
      commands.archiveSphere(sphere.id, reassignTargetId || null),
    )
    setBusy(false)
    if (r.ok) close()
    else setError(r.error.message)
  }

  async function confirmPermanentDelete() {
    setBusy(true)
    setError('')
    const r = await attempt(() => commands.deleteUnusedSphere(sphere.id, 'delete-unused-sphere'))
    setBusy(false)
    if (r.ok) close()
    else setError(r.error.message)
  }

  async function restoreFromArchive() {
    setBusy(true)
    setError('')
    const r = await attempt(() => commands.restoreSphere(sphere.id))
    setBusy(false)
    if (r.ok) close()
    else setError(r.error.message)
  }

  return (
    <DsBottomSheet
      dismissRef={dismissRef}
      open
      title={sphere.name}
      dirty={dirty}
      onClose={() => {
        if (!working) close()
      }}
      footer={
        !sphere.archivedAt ? (
          <DsPrimaryButton type="submit" form={formId} disabled={working}>
            {busy ? t('common.saving') : t('common.save')}
          </DsPrimaryButton>
        ) : (
          <DsPrimaryButton
            disabled={working}
            onClick={() => {
              void restoreFromArchive()
            }}
          >
            {busy ? t('common.restoring') : t('common.restore')}
          </DsPrimaryButton>
        )
      }
    >
      {!sphere.archivedAt ? (
        <form
          id={formId}
          className="ds-stack-3"
          onSubmit={e => {
            e.preventDefault()
            void saveAssessment()
          }}
        >
          <DsScoreSlider
            label={balanceQuestion(sphere.name, locale)}
            value={activeScore}
            onChange={next => {
              setScoreDraft(next)
              setError('')
            }}
          />

          <DsTextArea label={t('balance.assessmentComment')} rows={2} maxLength={280}
            disabled={working} value={comment} onChange={e => setComment(e.target.value)} />

          <DsTextArea
            label={t('balance.tenDescription')}
            placeholder={t('balance.tenPlaceholder')}
            rows={2}
            disabled={working}
            maxLength={4000}
            value={tenDraft}
            onChange={e => {
              setTenDraft(e.target.value)
              setError('')
            }}
          />

          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
        </form>
      ) : (
        <div className="ds-stack-3">
          <div className="balance-archived-head">
            <p className="ds-t-meta">{t('balance.archivedSphere')}</p>
          </div>
          {error && (
            <p className="ds-field-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}

      <section className="balance-history-section" aria-label={t('balance.historyAria')}>
        <span className="ds-t-meta ds-num">{t('balance.historyCount', { count: history.length })}</span>
        {historyRows.length === 0 ? (
          <p className="ds-t-meta">{t('balance.noAssessments')}</p>
        ) : (
          <ul className="balance-history-list">
            {historyRows.map(({ entry, showTenDescription }) => {
              const formattedDate = formatHistoryDate(entry, timeFormat)
              return (
                <li key={entry.id} className="balance-history-item" data-entry-id={entry.id}>
                  <div className="balance-history-head">
                    <span className="ds-t-meta ds-num">{formattedDate}</span>
                    <div className="balance-history-head-actions">
                      <span
                        className="balance-score-pill"
                        style={{
                          background: scoreColor(entry.score),
                          color: scoreInkColor(entry.score),
                        }}
                      >
                        {entry.score}
                      </span>
                      <DsIconButton
                        variant="ghost"
                        className="balance-history-delete"
                        disabled={working}
                        aria-label={t('balance.deleteHistoryEntry', { date: formattedDate, score: entry.score }, locale)}
                        onClick={() => {
                          void removeHistoryEntry(entry)
                        }}
                      >
                        <DsIcon name="trash" size={16} />
                      </DsIconButton>
                    </div>
                  </div>
                  {entry.comment && <p className="balance-history-desc">{entry.comment}</p>}
                  {showTenDescription && (
                    <p className="balance-history-desc">{entry.tenDescriptionSnapshot.trim()}</p>
                  )}
                  {entry.sphereNameSnapshot !== sphere.name && (
                    <span className="ds-t-meta">{entry.sphereNameSnapshot}</span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {!sphere.archivedAt && (
        <details
          className="balance-manage-details"
          open={initialAction === 'delete' || initialAction === 'archive'}
        >
          <summary>{t('balance.sphereSettings')}</summary>
          <div className="balance-manage-body">
            <DsField
              label={t('common.name')}
              required
              maxLength={1000}
              value={nameDraft}
              disabled={working}
              onChange={e => {
                setNameDraft(e.target.value)
                setError('')
              }}
            />

            <div className="ds-field">
              <span className="ds-field-label">{t('common.color')}</span>
              <DsColorDots
                value={colorDraft}
                onChange={next => {
                  setColorDraft(next)
                  setError('')
                }}
              />
            </div>

            <DsButton
              variant="secondary"
              disabled={!canSaveSettings}
              onClick={() => {
                void saveSphereDetails()
              }}
            >
              {t('balance.saveSettings')}
            </DsButton>

            {!archiveConfirm ? (
              <DsButton
                variant="danger"
                disabled={working}
                onClick={() => setArchiveConfirm(true)}
              >
                {t('common.delete')}
              </DsButton>
            ) : (
              <div className="balance-confirm-box">
                <p className="ds-t-meta ds-num">
                  {formatAssessmentsCountUk(history.length)} · {formatGoalsCountUk(goalCount)}
                </p>

                {goalCount > 0 && otherActiveSpheres.length > 0 && (
                  <div className="ds-field">
                    <span className="ds-field-label">{t('balance.reassignGoals')}</span>
                    <div className="ds-chip-row" role="group" aria-label={t('balance.reassignGoals')}>
                      <DsChip
                        active={reassignTargetId === ''}
                        onClick={() => setReassignTargetId('')}
                      >
                        {t('balance.keepAsIs')}
                      </DsChip>
                      {otherActiveSpheres.map(other => (
                        <DsChip
                          key={other.id}
                          active={reassignTargetId === other.id}
                          onClick={() => setReassignTargetId(other.id)}
                        >
                          <span
                            className="balance-reassign-dot"
                            style={{ background: other.color }}
                            aria-hidden="true"
                          />
                          {other.name}
                        </DsChip>
                      ))}
                    </div>
                  </div>
                )}

                <DsButton
                  variant="secondary"
                  disabled={working}
                  onClick={() => {
                    void confirmArchive()
                  }}
                >
                  {t('common.toArchive')}
                </DsButton>

                {history.length === 0 && goalCount === 0 && (
                  <DsButton
                    variant="danger"
                    disabled={working}
                    onClick={() => {
                      void confirmPermanentDelete()
                    }}
                  >
                    {t('balance.deleteForever')}
                  </DsButton>
                )}
              </div>
            )}
          </div>
        </details>
      )}
    </DsBottomSheet>
  )
}
