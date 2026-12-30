import { useEffect } from 'react'
import type { AssistantMessageAttachment } from '../data/assistant-schema'
import { DsIcon, DsIconButton } from '../ds/components'
import { useOverlayPresence } from '../ds/useOverlayPresence'
import { t, type Locale } from '../i18n'
import { formatAttachmentSize, type PreparedAttachment } from './attachments'

export interface LightboxImageState {
  src: string
  name: string
  size: number
}

export function ComposerAttachmentsTray({
  attachments,
  disabled,
  locale,
  onRemove,
  onPreviewImage,
}: {
  attachments: readonly PreparedAttachment[]
  disabled: boolean
  locale: Locale
  onRemove: (id: string) => void
  onPreviewImage: (image: LightboxImageState) => void
}) {
  if (attachments.length === 0) return null

  return (
    <div className="assistant-attachments-tray" role="list" aria-label={t('assistant.attachFiles', undefined, locale)}>
      {attachments.map(att => (
        <div
          key={att.id}
          role="listitem"
          className={
            att.kind === 'image' && att.previewDataUrl
              ? 'assistant-draft-image-card'
              : 'assistant-draft-file-card'
          }
        >
          {att.kind === 'image' && att.previewDataUrl ? (
            <>
              <button
                type="button"
                className="assistant-draft-image-preview-btn"
                aria-label={t('assistant.previewAttachment', { name: att.name }, locale)}
                onClick={() =>
                  onPreviewImage({
                    src: att.previewDataUrl!,
                    name: att.name,
                    size: att.size,
                  })
                }
              >
                <img
                  src={att.previewDataUrl}
                  alt={att.name}
                  className="assistant-draft-image-thumb"
                />
              </button>
              <button
                type="button"
                className="assistant-draft-remove-badge"
                disabled={disabled}
                aria-label={t('assistant.removeAttachment', { name: att.name }, locale)}
                onClick={() => onRemove(att.id)}
              >
                <DsIcon name="close" size={12} />
              </button>
            </>
          ) : (
            <>
              <span className="assistant-draft-file-icon" aria-hidden="true">
                <DsIcon name={att.kind === 'image' ? 'image' : 'file'} size={16} />
              </span>
              <span className="assistant-draft-file-meta">
                <span className="assistant-draft-file-name" title={att.name}>
                  {att.name}
                </span>
                <span className="assistant-draft-file-size ds-num">
                  {formatAttachmentSize(att.size)}
                </span>
              </span>
              <button
                type="button"
                className="assistant-draft-file-remove"
                disabled={disabled}
                aria-label={t('assistant.removeAttachment', { name: att.name }, locale)}
                onClick={() => onRemove(att.id)}
              >
                <DsIcon name="close" size={14} />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  )
}

export function MessageAttachmentsList({
  attachments,
  previewsById,
  isUser,
  locale,
  onPreviewImage,
}: {
  attachments: readonly AssistantMessageAttachment[]
  previewsById: Record<string, string>
  isUser: boolean
  locale: Locale
  onPreviewImage: (image: LightboxImageState) => void
}) {
  if (attachments.length === 0) return null

  return (
    <div
      className={`assistant-msg-attachments ${isUser ? 'assistant-msg-attachments-user' : 'assistant-msg-attachments-model'}`}
    >
      {attachments.map(att => {
        const previewSrc = att.kind === 'image' ? previewsById[att.id] : undefined
        if (previewSrc) {
          return (
            <button
              key={att.id}
              type="button"
              className="assistant-msg-image-btn"
              aria-label={t('assistant.previewAttachment', { name: att.name }, locale)}
              onClick={() => onPreviewImage({ src: previewSrc, name: att.name, size: att.size })}
            >
              <img src={previewSrc} alt={att.name} className="assistant-msg-image" />
            </button>
          )
        }

        return (
          <div key={att.id} className="assistant-msg-file-chip">
            <span className="assistant-msg-file-icon" aria-hidden="true">
              <DsIcon name={att.kind === 'image' ? 'image' : 'file'} size={15} />
            </span>
            <span className="assistant-msg-file-meta">
              <span className="assistant-msg-file-name" title={att.name}>
                {att.name}
              </span>
              <span className="assistant-msg-file-size ds-num">
                {formatAttachmentSize(att.size)}
              </span>
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function AttachmentLightbox({
  image,
  locale,
  onClose,
}: {
  image: LightboxImageState | null
  locale: Locale
  onClose: () => void
}) {
  useEffect(() => {
    if (!image) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [image, onClose])

  const preview = useOverlayPresence(image)
  if (!preview) return null

  return (
    <div
      className="assistant-lightbox-backdrop ds-overlay-fade"
      data-state={image ? 'open' : 'closing'}
      inert={!image}
      role="dialog"
      aria-modal={image ? true : undefined}
      aria-label={preview.name}
      onClick={onClose}
    >
      <div className="assistant-lightbox-shell" onClick={e => e.stopPropagation()}>
        <div className="assistant-lightbox-bar">
          <div className="assistant-lightbox-caption">
            <span className="assistant-lightbox-name">{preview.name}</span>
            <span className="assistant-lightbox-size ds-num">{formatAttachmentSize(preview.size)}</span>
          </div>
          <DsIconButton
            variant="subtle"
            aria-label={t('common.close', undefined, locale)}
            onClick={onClose}
          >
            <DsIcon name="close" size={18} />
          </DsIconButton>
        </div>
        <div className="assistant-lightbox-stage">
          <img src={preview.src} alt={preview.name} className="assistant-lightbox-img" />
        </div>
      </div>
    </div>
  )
}
