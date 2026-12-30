import { useEffect, useRef } from 'react'
import type { ShiftTemplate } from '../domain/types'
import type { PaintTool } from '../time/shifts'
import { DsButton, DsChip, DsIcon } from '../ds/components'
import { DRAG_LONG_PRESS_MS, LONG_PRESS_MOVE_SLOP, trySetPointerCapture } from '../ds/gestures'
import { haptic } from '../ds/haptic'
import { useDragReorder } from '../drag/useDragReorder'
import { t, useLocale } from '../i18n'

export function ShiftsOverlay({
  templates,
  tool,
  paintError,
  onSelectTemplate,
  onSelectEraser,
  onExit,
  onOpenTemplateEditor,
  onReorderTemplates,
}: {
  templates: readonly ShiftTemplate[]
  tool: PaintTool | null
  paintError: string
  onSelectTemplate: (id: string) => void
  onSelectEraser: () => void
  onExit: () => void
  onOpenTemplateEditor: (editor: { id?: string }) => void
  onReorderTemplates: (orderedIds: string[]) => void
}) {
  const locale = useLocale()
  const chipsScrollRef = useRef<HTMLDivElement>(null)

  const {
    dragState: templateDrag,
    dragStateRef: templateDragRef,
    registerEl: registerTemplateEl,
    start: startTemplateDrag,
    move: moveTemplateDrag,
    end: finishTemplateDrag,
    cancel: cancelTemplateDrag,
  } = useDragReorder<undefined>({
    axis: 'x',
    scrollerRef: chipsScrollRef,
    siblingGap: 8,
    fallbackSize: 72,
    swapRatio: 0.5,
    onCommit: onReorderTemplates,
    onUnchangedRelease: ({ id, maxTravel }) => {
      if (maxTravel < 8) onOpenTemplateEditor({ id })
    },
  })

  const templateHoldRef = useRef<{
    templateId: string
    pointerId: number
    startX: number
    startY: number
    timer: number
  } | null>(null)
  const suppressTemplateClickRef = useRef(false)

  const clearTemplateHold = () => {
    if (templateHoldRef.current) {
      window.clearTimeout(templateHoldRef.current.timer)
      templateHoldRef.current = null
    }
  }

  useEffect(() => () => clearTemplateHold(), [])

  const displayedTemplates = templateDrag
    ? templateDrag.orderIds
        .map(id => templates.find(t => t.id === id))
        .filter((t): t is ShiftTemplate => Boolean(t))
    : templates

  return (
    <section className="month-shifts-overlay" aria-label={t('month.shiftsPanelAria', undefined, locale)}>
      {paintError && (
        <p role="alert" className="ds-field-error">
          {paintError}
        </p>
      )}
      <DsChip active={tool?.kind === 'eraser'} onClick={onSelectEraser}>
        <DsIcon name="eraser" size={16} />
        <span>{t('month.eraser', undefined, locale)}</span>
      </DsChip>
      <div ref={chipsScrollRef} className="month-shifts-chips">
        {displayedTemplates.map(template => {
          const active = tool?.kind === 'template' && tool.templateId === template.id
          const isReordering = templateDrag?.id === template.id
          const isSettling = isReordering && Boolean(templateDrag?.settling)
          return (
            <DsChip
              key={template.id}
              ref={el => registerTemplateEl(template.id, el)}
              active={active}
              accentColor={template.color}
              className="month-template-chip"
              data-template-id={template.id}
              data-day-mark={template.kind === 'dayMark' ? 'true' : undefined}
              data-reordering={isReordering ? 'true' : undefined}
              data-settling={isSettling ? 'true' : undefined}
              style={
                isReordering
                  ? {
                      transform: `translate3d(${templateDrag.offset}px, 0, 0) scale(${isSettling ? 1 : 1.03})`,
                    }
                  : undefined
              }
              aria-label={t('month.templateAria', { label: template.label }, locale)}
              onPointerDown={e => {
                if (e.button !== 0 && e.pointerType === 'mouse') return
                suppressTemplateClickRef.current = false
                clearTemplateHold()
                const targetEl = e.currentTarget
                const pointerId = e.pointerId
                const startX = e.clientX
                const startY = e.clientY
                const timer = window.setTimeout(() => {
                  suppressTemplateClickRef.current = true
                  clearTemplateHold()
                  if (templates.length < 2) {
                    haptic('tick')
                    onOpenTemplateEditor({ id: template.id })
                    return
                  }
                  delete targetEl.dataset.pressed
                  delete targetEl.dataset.pressKind
                  trySetPointerCapture(targetEl, pointerId)
                  startTemplateDrag({
                    id: template.id,
                    pointerId,
                    clientPos: startX,
                    initialIds: templates.map(t => t.id),
                    meta: undefined,
                  })
                }, DRAG_LONG_PRESS_MS)
                templateHoldRef.current = {
                  templateId: template.id,
                  pointerId,
                  startX,
                  startY,
                  timer,
                }
              }}
              onPointerMove={e => {
                const activeDrag = templateDragRef.current
                if (activeDrag && activeDrag.pointerId === e.pointerId && !activeDrag.settling) {
                  e.preventDefault()
                  moveTemplateDrag(e.pointerId, e.clientX)
                  return
                }
                const state = templateHoldRef.current
                if (!state || state.pointerId !== e.pointerId) return
                if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) > LONG_PRESS_MOVE_SLOP) {
                  clearTemplateHold()
                }
              }}
              onPointerUp={e => {
                clearTemplateHold()
                if (templateDragRef.current && templateDragRef.current.pointerId === e.pointerId) {
                  finishTemplateDrag(e.pointerId)
                }
              }}
              onPointerCancel={e => {
                clearTemplateHold()
                cancelTemplateDrag(e.pointerId)
              }}
              onClick={() => {
                if (suppressTemplateClickRef.current) {
                  suppressTemplateClickRef.current = false
                  return
                }
                onSelectTemplate(template.id)
              }}
            >
              <span
                className={template.kind === 'dayMark' ? 'month-day-mark-swatch' : 'data-dot'}
                style={{ background: template.color }}
                aria-hidden="true"
              />
              <span>{template.label}</span>
            </DsChip>
          )
        })}
        <DsChip onClick={() => onOpenTemplateEditor({})}>
          <DsIcon name="plus" size={15} />
          <span>{t('month.addTemplate', undefined, locale)}</span>
        </DsChip>
      </div>
      <DsButton variant="primary" onClick={onExit}>
        {t('common.done', undefined, locale)}
      </DsButton>
    </section>
  )
}
