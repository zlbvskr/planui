import type { TaskSubtask } from '../domain/types'
import {
  addSubtaskItem,
  countSubtasks,
  removeSubtaskItem,
  toggleSubtaskItem,
} from '../domain/subtasks'
import { DsCheckCircle, DsIcon, DsIconButton } from '../ds/components'
import { haptic } from '../ds/haptic'
import { t, useLocale } from '../i18n'

function SubtaskEditRow({
  subtask,
  disabled,
  onToggle,
  onRename,
  onRemove,
}: {
  subtask: TaskSubtask
  disabled: boolean
  onToggle: () => void
  onRename: (nextTitle: string) => void
  onRemove: () => void
}) {
  const locale = useLocale()

  return (
    <li className="proj-subtask-edit-row">
      <button
        type="button"
        className="proj-subtask-check-btn"
        aria-label={t('task.subtaskToggleAria', { title: subtask.title }, locale)}
        aria-pressed={subtask.done}
        disabled={disabled}
        onClick={onToggle}
      >
        <DsCheckCircle checked={subtask.done} iconSize={13} />
      </button>
      <input
        type="text"
        className={`proj-subtask-text-input ${subtask.done ? 'ds-row-title-done' : ''}`.trim()}
        aria-label={subtask.title}
        maxLength={1000}
        disabled={disabled}
        value={subtask.title}
        onChange={e => onRename(e.target.value)}
        onBlur={e => {
          if (!e.target.value.trim()) onRemove()
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.stopPropagation()
            ;(e.currentTarget as HTMLInputElement).blur()
          }
        }}
      />
      <DsIconButton
        variant="ghost"
        className="proj-subtask-del-btn"
        aria-label={t('task.subtaskDeleteAria', { title: subtask.title }, locale)}
        disabled={disabled}
        onClick={onRemove}
      >
        <DsIcon name="close" size={16} />
      </DsIconButton>
    </li>
  )
}

export function TaskSubtasksEditor({
  value,
  onChange,
  draft,
  setDraft,
  disabled = false,
}: {
  draft: string
  setDraft: (value: string) => void
  value: readonly TaskSubtask[]
  onChange: (next: TaskSubtask[]) => void
  disabled?: boolean
}) {
  const locale = useLocale()
  const { done, total } = countSubtasks(value)

  function handleAdd() {
    const trimmed = draft.trim()
    if (!trimmed || disabled) return
    haptic('tick')
    onChange(addSubtaskItem(value, trimmed))
    setDraft('')
  }

  return (
    <div className="ds-field">
      <div className="proj-subtasks-head">
        <span className="ds-field-label">{t('task.subtasks', undefined, locale)}</span>
        {total > 0 && (
          <span className="ds-t-meta ds-num">
            {done}/{total}
          </span>
        )}
      </div>

      <div className="proj-subtasks-box">
        {value.length > 0 && (
          <ul className="proj-subtasks-list">
            {value.map(subtask => (
              <SubtaskEditRow
                key={subtask.id}
                subtask={subtask}
                disabled={disabled}
                onToggle={() => {
                  haptic(subtask.done ? 'tick' : 'success')
                  onChange(toggleSubtaskItem(value, subtask.id))
                }}
                onRename={title => onChange(value.map(row => row.id === subtask.id ? { ...row, title } : row))}
                onRemove={() => {
                  haptic('tick')
                  onChange(removeSubtaskItem(value, subtask.id))
                }}
              />
            ))}
          </ul>
        )}

        <div className="proj-subtask-add-row">
          <input
            type="text"
            className="proj-subtask-add-input"
            aria-label={t('task.subtaskPlaceholder', undefined, locale)}
            placeholder={t('task.subtaskPlaceholder', undefined, locale)}
            maxLength={1000}
            enterKeyHint="done"
            disabled={disabled}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault()
                e.stopPropagation()
                handleAdd()
              }
            }}
          />
          <DsIconButton
            variant="ghost"
            className="proj-subtask-add-btn"
            aria-label={t('task.subtaskAddAria', undefined, locale)}
            disabled={disabled || !draft.trim()}
            onClick={handleAdd}
          >
            <DsIcon name="plus" size={18} />
          </DsIconButton>
        </div>
      </div>
    </div>
  )
}
