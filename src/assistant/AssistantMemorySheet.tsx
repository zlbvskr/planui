import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useAuth } from '../auth/AuthProvider'
import {
  addMemoryNote,
  deleteMemoryNote,
  getAboutMe,
  listMemoryNotes,
  saveAboutMe,
  updateMemoryNote,
} from '../data/assistant'
import { database } from '../data/client'
import {
  DsBottomSheet,
  DsButton,
  DsEmptyState,
  DsIcon,
  DsIconButton,
  DsTextArea,
} from '../ds/components'
import { t, useLocale } from '../i18n'
import { ABOUT_ME_MAX_CHARS, MEMORY_NOTE_MAX_CHARS, MEMORY_NOTES_MAX } from './limits'

export function AssistantMemorySheet({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const locale = useLocale()
  const { user } = useAuth()
  const aboutMeRow = useLiveQuery(() => getAboutMe(database), [])
  const notes = useLiveQuery(() => listMemoryNotes(database), []) ?? []

  const [aboutMeDraft, setAboutMeDraft] = useState('')
  const [newNoteDraft, setNewNoteDraft] = useState('')
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [editingNoteText, setEditingNoteText] = useState('')

  useEffect(() => {
    setAboutMeDraft(aboutMeRow?.text ?? '')
  }, [aboutMeRow?.text])

  useEffect(() => {
    if (!open) {
      setEditingNoteId(null)
      setEditingNoteText('')
    }
  }, [open])

  const aboutDirty = aboutMeDraft !== (aboutMeRow?.text ?? '')

  async function handleSaveAboutMe() {
    await saveAboutMe(database, aboutMeDraft)
  }

  async function handleAddNote() {
    const text = newNoteDraft.trim()
    if (!text || notes.length >= MEMORY_NOTES_MAX) return
    await addMemoryNote(database, text, 'user')
    setNewNoteDraft('')
  }

  async function handleSaveEditNote(id: string) {
    const text = editingNoteText.trim()
    if (!text) return
    await updateMemoryNote(database, id, text)
    setEditingNoteId(null)
    setEditingNoteText('')
  }

  return (
    <DsBottomSheet
      open={open}
      title={t('assistant.settings.memoryTitle', undefined, locale)}
      onClose={onClose}
    >
      <div className="ds-stack-3">
        <div className="assistant-memory-sync-pill" data-synced={user ? 'true' : undefined}>
          <DsIcon name={user ? 'cloud' : 'cloudOff'} size={15} />
          <span>
            {user
              ? t('assistant.memory.cloudSynced', undefined, locale)
              : t('assistant.memory.localOnly', undefined, locale)}
          </span>
        </div>

        <p className="ds-t-meta">{t('assistant.memory.hint', undefined, locale)}</p>

        <div className="ds-stack-1">
          <DsTextArea
            label={t('assistant.settings.aboutMeLabel', undefined, locale)}
            placeholder={t('assistant.settings.aboutMePlaceholder', undefined, locale)}
            maxLength={ABOUT_ME_MAX_CHARS}
            value={aboutMeDraft}
            onChange={e => setAboutMeDraft(e.target.value.slice(0, ABOUT_ME_MAX_CHARS))}
            onBlur={() => { void handleSaveAboutMe() }}
          />
          <div className="assistant-memory-about-meta">
            <span className="ds-t-tertiary ds-num">
              {aboutMeDraft.length} / {ABOUT_ME_MAX_CHARS}
            </span>
            {aboutDirty && (
              <DsButton
                variant="secondary"
                className="assistant-memory-save-btn"
                onClick={() => { void handleSaveAboutMe() }}
              >
                {t('common.save', undefined, locale)}
              </DsButton>
            )}
          </div>
        </div>

        <div className="ds-stack-2">
          <h4 className="ds-t-card">
            {t('assistant.memory.notesHeading', { count: notes.length, max: MEMORY_NOTES_MAX }, locale)}
          </h4>

          <form
            className="assistant-memory-add-form"
            onSubmit={e => {
              e.preventDefault()
              void handleAddNote()
            }}
          >
            <input
              className="ds-input"
              maxLength={MEMORY_NOTE_MAX_CHARS}
              placeholder={t('assistant.settings.memoryAddPlaceholder', undefined, locale)}
              value={newNoteDraft}
              disabled={notes.length >= MEMORY_NOTES_MAX}
              onChange={e => setNewNoteDraft(e.target.value)}
            />
            <DsButton
              type="submit"
              variant="primary"
              className="assistant-memory-add-btn"
              disabled={!newNoteDraft.trim() || notes.length >= MEMORY_NOTES_MAX}
            >
              {t('assistant.settings.memoryAddBtn', undefined, locale)}
            </DsButton>
          </form>

          {notes.length === 0 ? (
            <DsEmptyState compact icon="bookmark" message={t('assistant.settings.memoryEmpty', undefined, locale)} />
          ) : (
            <div className="ds-stack-1">
              {notes.map(note => (
                <div key={note.id} className="ds-panel-inset ds-stack-1 assistant-memory-note-card">
                  {editingNoteId === note.id ? (
                    <form
                      className="assistant-thread-rename-form"
                      onSubmit={e => {
                        e.preventDefault()
                        void handleSaveEditNote(note.id)
                      }}
                    >
                      <input
                        className="ds-input assistant-thread-rename-input"
                        maxLength={MEMORY_NOTE_MAX_CHARS}
                        value={editingNoteText}
                        autoFocus
                        onChange={e => setEditingNoteText(e.target.value)}
                      />
                      <DsIconButton
                        type="submit"
                        variant="subtle"
                        disabled={!editingNoteText.trim()}
                        aria-label={t('common.save', undefined, locale)}
                      >
                        <DsIcon name="check" size={16} />
                      </DsIconButton>
                      <DsIconButton
                        type="button"
                        variant="ghost"
                        aria-label={t('common.cancel', undefined, locale)}
                        onClick={() => {
                          setEditingNoteId(null)
                          setEditingNoteText('')
                        }}
                      >
                        <DsIcon name="close" size={16} />
                      </DsIconButton>
                    </form>
                  ) : (
                    <div className="assistant-memory-note-row">
                      <div className="ds-stack-1" style={{ flex: 1, minWidth: 0 }}>
                        <p className="ds-t-body assistant-memory-note-text">{note.text}</p>
                        <span className="assistant-memory-badge">
                          {note.source === 'assistant'
                            ? t('assistant.settings.memorySourceAssistant', undefined, locale)
                            : t('assistant.settings.memorySourceUser', undefined, locale)}
                        </span>
                      </div>
                      <div className="assistant-thread-actions">
                        <DsIconButton
                          variant="ghost"
                          aria-label={t('common.edit', undefined, locale)}
                          onClick={() => {
                            setEditingNoteId(note.id)
                            setEditingNoteText(note.text)
                          }}
                        >
                          <DsIcon name="edit" size={16} />
                        </DsIconButton>
                        <DsIconButton
                          variant="ghost"
                          aria-label={t('common.delete', undefined, locale)}
                          onClick={() => { void deleteMemoryNote(database, note.id) }}
                        >
                          <DsIcon name="trash" size={16} />
                        </DsIconButton>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </DsBottomSheet>
  )
}
