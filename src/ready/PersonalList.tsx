import { useId, useState } from 'react'
import { attempt } from '../data/errors'
import { usePlannerCommands } from '../data/queries'
import type { readTaskBoard, TaskView } from '../data/task-board'
import { getProjectLifecycle } from '../domain/mission-graph'
import type { ListNote } from '../domain/types'
import {
  DsBottomSheet, DsButton, DsCheckCircle, DsIcon, DsIconButton, DsPrimaryButton,
  DsSegmented, DsSelect, DsTextArea,
} from '../ds/components'
import { shouldAutoFocusOnOpen } from '../ds/useVisualViewport'
import { t, useLocale } from '../i18n'
import { blockerTitle } from '../projects/projectHelpers'
import './personal-list.css'

export type PersonalBoard = Pick<Awaited<ReturnType<typeof readTaskBoard>>, 'personal' | 'notes' | 'folders' | 'projects' | 'projectTasks'>
type ListEditor = { task?: TaskView; note?: ListNote; folderId?: string }
type EntryKind = 'item' | 'note' | 'existing'

function PersonalListEditor({ board, editor, close, openTask }: {
  board: PersonalBoard
  editor: ListEditor
  close: () => void
  openTask: (id: string) => void
}) {
  useLocale()
  const commands = usePlannerCommands()
  const formId = useId()
  const { task: view, note } = editor
  const task = view?.task
  const initialText = task?.title ?? note?.text ?? ''
  const [text, setText] = useState(initialText)
  const [kind, setKind] = useState<EntryKind>(note ? 'note' : 'item')
  const [folderId, setFolderId] = useState(task?.listFolderId ?? editor.folderId ?? '')
  const [projectId, setProjectId] = useState(task?.projectId ?? '')
  const [existingId, setExistingId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const title = note ? t('personal.editNote') : task ? t('personal.edit') :
    kind === 'note' ? t('personal.addNote') : t('personal.add')
  const canLink = kind !== 'note' && !task?.projectId && !task?.completedAt
  const projects = board.projects.filter(project =>
    (!folderId || project.folderId === folderId) && ['active', 'limited'].includes(getProjectLifecycle(project)),
  )
  const available = board.projectTasks.filter(item =>
    item.task.listOrder == null && item.mission.state === 'available' && !item.placement &&
    projects.some(project => project.id === item.task.projectId) && (!projectId || item.task.projectId === projectId),
  )
  const dirty = text !== initialText || Boolean(existingId) || projectId !== (task?.projectId ?? '') ||
    folderId !== (task?.listFolderId ?? editor.folderId ?? '')
  const canSave = kind === 'existing' ? available.some(item => item.task.id === existingId) : Boolean(text.trim())

  async function run(action: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await attempt(action)
    setBusy(false)
    if (result.ok) close()
    else setError(result.error.message)
  }

  function save() {
    if (!canSave) return
    if (kind === 'note') return run(() => commands.saveListNote(text, note?.id))
    if (kind === 'existing') return run(() => commands.addToPersonalList(existingId))
    const listFolderId = projectId ? null : folderId || null
    if (!task) return run(() => commands.createTask({ title: text, projectId: projectId || null, listFolderId, listOrder: Date.now() }))
    return run(() => commands.runAtomic(async () => {
      if (text.trim() !== task.title || listFolderId !== (task.listFolderId ?? null)) {
        await commands.editTask(task.id, { title: text, listFolderId })
      }
      if (!task.projectId && projectId) await commands.moveTask(task.id, projectId)
    }))
  }

  return (
    <DsBottomSheet open title={title} dirty={dirty} onClose={() => { if (!busy) close() }}
      footer={!confirmDelete && (
        <DsPrimaryButton type="submit" form={formId} disabled={busy || !canSave}>
          {busy ? t('common.saving') : task || note ? t('common.save') : t('common.add')}
        </DsPrimaryButton>
      )}>
      {confirmDelete && note ? (
        <div className="ds-stack-2">
          <p className="ds-t-body">{t('personal.deleteNote')}</p>
          <DsButton variant="danger" disabled={busy} onClick={() => void run(() => commands.deleteListNote(note.id))}>
            {t('common.confirmDelete')}
          </DsButton>
          <DsButton onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</DsButton>
        </div>
      ) : (
        <form id={formId} className="ds-stack-3 personal-form" onSubmit={event => { event.preventDefault(); void save() }}>
          {!task && !note && (
            <DsSegmented<EntryKind> ariaLabel={t('common.type')} value={kind}
              options={[
                { value: 'item', label: t('personal.item') },
                { value: 'note', label: t('personal.note') },
                { value: 'existing', label: t('personal.fromProject') },
              ]}
              onChange={value => { setKind(value); setError('') }} />
          )}
          {kind === 'note' && (
            <DsTextArea label={t('personal.note')} placeholder={t('personal.notePlaceholder')} autoFocus={shouldAutoFocusOnOpen()}
              maxLength={4000} rows={4} value={text} onChange={event => setText(event.target.value)} />
          )}
          {kind === 'item' && (
            <input className="ds-quick-input" aria-label={t('personal.item')} placeholder={t('personal.placeholder')}
              autoFocus={shouldAutoFocusOnOpen()} enterKeyHint="done" maxLength={1000} disabled={busy} value={text}
              onChange={event => { setText(event.target.value); setError('') }} />
          )}
          {view?.context && <p className="ds-t-meta">{[view.folderName, view.context].filter(Boolean).join(' · ')}</p>}
          {canLink && (board.projects.length > 0 || board.folders.length > 0) && (
            <div className="ds-stack-2">
              {board.folders.length > 0 && (
                <DsSelect label={t('common.folder')} value={folderId}
                  options={[{ value: '', label: t(kind === 'existing' ? 'roadmap.allFolders' : 'common.noFolder') },
                    ...board.folders.map(folder => ({ value: folder.id, label: folder.title }))]}
                  onChange={id => { setFolderId(id); setProjectId(''); setExistingId('') }} />
              )}
              {projects.length > 0 && <DsSelect label={t('projects.project')} value={projectId}
                options={[{ value: '', label: t(kind === 'existing' ? 'personal.pickProject' : 'common.noProject') },
                  ...projects.map(project => ({ value: project.id, label: project.title }))]}
                onChange={id => { setProjectId(id); setExistingId('') }} />}
            </div>
          )}
          {kind === 'existing' && (
            <div className="personal-choices">
              {available.length === 0 && <p className="ds-t-meta">{t('personal.noTasks')}</p>}
              {available.map(item => (
                <button key={item.task.id} type="button" aria-pressed={existingId === item.task.id}
                  onClick={() => setExistingId(item.task.id)}>
                  <span><strong>{item.task.title}</strong><small>{item.context}</small></span>
                  {existingId === item.task.id && <DsIcon name="check" size={18} />}
                </button>
              ))}
            </div>
          )}
          {task && (
            <div className="ds-stack-1">
              <DsButton disabled={busy} onClick={() => { close(); openTask(task.id) }}>{t('personal.details')}</DsButton>
              <DsButton disabled={busy} onClick={() => void run(() => commands.removeFromPersonalList(task.id))}>
                {t(!task.projectId && !task.completedAt && !view?.placement ? 'personal.moveToReady' : 'personal.remove')}
              </DsButton>
            </div>
          )}
          {note && <DsButton variant="danger" onClick={() => setConfirmDelete(true)}>{t('common.delete')}</DsButton>}
        </form>
      )}
      {error && <p className="ds-field-error" role="alert">{error}</p>}
    </DsBottomSheet>
  )
}

export function PersonalList({ board, shiftLabel, shiftColor, busy, complete, restore, openTask, error, grouped, onGroupChange }: {
  board: PersonalBoard
  shiftLabel?: string
  shiftColor?: string
  busy: boolean
  complete: (id: string) => void
  restore: (id: string) => void
  openTask: (id: string) => void
  error?: string
  grouped: boolean
  onGroupChange: (value: boolean) => void
}) {
  useLocale()
  const [editor, setEditor] = useState<ListEditor | null>(null)
  const done = board.personal.filter(item => item.task.completedAt).length
  const total = board.personal.length
  const groups = new Map<string, TaskView[]>()
  if (grouped) {
    for (const item of board.personal) {
      const key = item.folderId ?? (item.task.projectId ? 'unfiled' : '')
      const group = groups.get(key) ?? []
      group.push(item)
      groups.set(key, group)
    }
  }
  function list(items: TaskView[]) {
    return (
      <ul className="personal-items">
        {items.map(item => {
          const { task, mission } = item
          const checked = Boolean(task.completedAt)
          const blocked = !checked && mission.state !== 'available'
          const context = [!grouped && item.folderName, item.context].filter(Boolean).join(' · ')
          const status = blocked ? mission.blockedBy.map(blockerTitle).join(' · ') : null
          const edit = () => setEditor({ task: item })
          return (
            <li key={task.id} data-completed={checked}>
              <button type="button" className="personal-check" role="checkbox" aria-checked={checked}
                aria-label={task.title} disabled={busy || blocked}
                onClick={() => checked ? restore(task.id) : complete(task.id)}>
                {blocked ? <DsIcon name="lock" size={19} /> : <DsCheckCircle checked={checked} />}
              </button>
              <button type="button" className="personal-title" onClick={edit}>
                <span>{task.title}</span>
                {context && <small>{item.color && <span className="data-dot" style={{ background: item.color }} />}{context}</small>}
                {status && <small>{status}</small>}
              </button>
              <DsIconButton aria-label={t('personal.editAria', { title: task.title })} onClick={edit}>
                <DsIcon name="more" size={18} />
              </DsIconButton>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <section className="personal-list" aria-label={t('personal.title')}>
      {(shiftLabel || total > 0) && <div className="personal-summary">
        <span className={shiftColor ? 'personal-shift-indicator' : undefined}>
          {shiftColor && <span className="data-dot" style={{ background: shiftColor }} aria-hidden="true" />}
          {shiftLabel || t('personal.allDays')}
        </span>
        {total > 0 && (
          <>
            <span className="ds-num" aria-label={t('personal.taskStatus', { done, total })}>{done}/{total}</span>
            <DsIconButton aria-pressed={grouped} aria-label={t(grouped ? 'personal.ungroup' : 'personal.group')}
              onClick={() => onGroupChange(!grouped)}>
              <DsIcon name="projects" size={18} />
            </DsIconButton>
          </>
        )}
      </div>}
      <DsButton className="personal-add" onClick={() => setEditor({})}>
        <DsIcon name="plus" size={21} />{t('personal.add')}
      </DsButton>
      {error && <p className="ds-field-error" role="alert">{error}</p>}
      {total === 0 && !board.notes.length && (
        <div className="personal-empty">
          <DsIcon name="bookmark" size={24} />
          <p className="ds-t-meta">{t('personal.empty')}</p>
        </div>
      )}
      {grouped ? [...groups].map(([id, items]) => {
        const folder = board.folders.find(item => item.id === id)
        const title = folder?.title ?? t(id === 'unfiled' ? 'common.noFolder' : 'personal.misc')
        return (
          <details key={id} className="personal-group" open>
            <summary>
              <span style={{ color: folder?.color }}><DsIcon name="projects" size={19} /></span>
              <span>{title}</span>
              <DsIconButton aria-label={t('personal.addToFolder', { title })}
                onClick={event => { event.preventDefault(); setEditor({ folderId: folder?.id }) }}>
                <DsIcon name="plus" size={18} />
              </DsIconButton>
              <DsIcon name="chevronDown" size={16} />
            </summary>
            {list(items)}
          </details>
        )
      }) : list(board.personal)}
      {board.notes.length > 0 && (
        <div className="personal-notes">
          {board.notes.map(note => (
            <button key={note.id} type="button" onClick={() => setEditor({ note })}>
              <DsIcon name="file" size={18} /><span>{note.text}</span>
            </button>
          ))}
        </div>
      )}
      {editor && <PersonalListEditor board={board} editor={editor} close={() => setEditor(null)} openTask={openTask} />}
    </section>
  )
}
