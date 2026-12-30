import { Temporal } from '@js-temporal/polyfill'
import { z } from 'zod'
import { ShiftTemplateSchema } from '../domain/schemas'
import type { Inputs, ShiftTemplate } from '../domain/types'
import { dayBounds, instantCompare, resolveLocal } from './intervals'
import type { MonthData } from '../data/month'
import { t } from '../i18n'

export type ShiftTemplateKind = 'shift' | 'dayMark'

export function isDayMark(value?: { kind?: ShiftTemplateKind }): boolean {
  return value?.kind === 'dayMark'
}

export type ShiftTemplateDraft = {
  kind: ShiftTemplateKind
  label: string
  startTime: string
  endTime: string
  endDayOffset: 0 | 1
  color: string
}

export type PaintTool =
  | { kind: 'template'; templateId: string }
  | { kind: 'eraser' }

export type AmbiguousShiftDate = {
  date: string
  endDate: string
  startOffsets: string[]
  endOffsets: string[]
}

const shiftTemplateFields = z.strictObject({
  kind: ShiftTemplateSchema.shape.kind,
  label: ShiftTemplateSchema.shape.label,
  startTime: ShiftTemplateSchema.shape.startTime,
  endTime: ShiftTemplateSchema.shape.endTime,
  endDayOffset: ShiftTemplateSchema.shape.endDayOffset,
  color: ShiftTemplateSchema.shape.color,
  order: ShiftTemplateSchema.shape.order.optional(),
})

export function shiftTemplateDraft(template?: ShiftTemplate): ShiftTemplateDraft {
  if (!template) {
    return { kind: 'shift', label: '', startTime: '08:00', endTime: '17:00', endDayOffset: 0, color: '#8DAFCD' }
  }
  return {
    kind: isDayMark(template) ? 'dayMark' : 'shift',
    label: template.label,
    startTime: template.startTime,
    endTime: template.endTime,
    endDayOffset: template.endDayOffset,
    color: template.color,
  }
}

export function shiftTemplateInput(draft: ShiftTemplateDraft): Inputs['shiftTemplates'] {
  if (draft.kind === 'dayMark') {
    return shiftTemplateFields.parse({
      kind: 'dayMark',
      label: draft.label,
      startTime: '00:00',
      endTime: '23:59',
      endDayOffset: 0,
      color: draft.color,
    })
  }
  if (draft.endDayOffset === 0 && draft.endTime <= draft.startTime) {
    throw new RangeError(t('time.shiftEndAfterStart'))
  }
  if (draft.endDayOffset === 1 && draft.endTime > draft.startTime) {
    throw new RangeError(t('time.overnightMax24h'))
  }
  return shiftTemplateFields.parse({ ...draft, kind: 'shift' })
}

function foldOffsets(date: string, time: string, zone: string): string[] {
  const early = resolveLocal(date, time, zone, 'earlier')
  const late = resolveLocal(date, time, zone, 'later')
  if (early === late) return []
  return [early, late].map(instant => Temporal.Instant.from(instant).toZonedDateTimeISO(zone).offset)
}

export function inspectShiftBatch(
  template: Pick<ShiftTemplate, 'kind' | 'startTime' | 'endTime' | 'endDayOffset'>,
  dates: readonly string[],
  zone: string,
): { ok: true; ambiguous: AmbiguousShiftDate[] } | { ok: false; error: string } {
  if (isDayMark(template)) return { ok: true, ambiguous: [] }
  const ambiguous: AmbiguousShiftDate[] = []
  for (const date of new Set(dates)) {
    const endDate = Temporal.PlainDate.from(date).add({ days: template.endDayOffset }).toString()
    try {
      const startOffsets = foldOffsets(date, template.startTime, zone)
      const endOffsets = foldOffsets(endDate, template.endTime, zone)
      const startMin = resolveLocal(date, template.startTime, zone, 'earlier')
      const endMax = resolveLocal(endDate, template.endTime, zone, 'later')
      if (instantCompare(startMin, endMax) >= 0) {
        return { ok: false, error: t('time.shiftNonPositive', { date }) }
      }
      if (startOffsets.length > 0 || endOffsets.length > 0) {
        ambiguous.push({ date, endDate, startOffsets, endOffsets })
      }
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : t('time.invalidLocalTime')
      return { ok: false, error: `${date}: ${detail}` }
    }
  }
  return { ok: true, ambiguous }
}

export function shiftDatesToErase(base: MonthData, dates: readonly string[], zone: string): string[] {
  const selected = new Set(dates)
  const targets = new Map<string, string>()
  for (const shift of base.timed) {
    if ((shift.kind !== 'shift' && shift.kind !== 'dayMark') || !shift.startDate) continue
    if (selected.has(shift.startDate)) targets.set(shift.startDate, shift.startDate)
    if (shift.kind === 'dayMark') continue

    // A shift starting on the selected day takes precedence over an overnight continuation.
    const lastDay = Temporal.Instant.from(shift.endInstant).subtract({ nanoseconds: 1 })
      .toZonedDateTimeISO(zone).toPlainDate().toString()
    if (selected.has(lastDay) && !targets.has(lastDay)) targets.set(lastDay, shift.startDate)
  }
  return [...new Set(targets.values())]
}

export function previewMonthData(
  base: MonthData,
  tool: PaintTool | null,
  visitedDates: readonly string[],
  template: ShiftTemplate | undefined,
  zone: string,
): MonthData {
  if (!tool || !visitedDates.length) return base
  const visitedSet = new Set(tool.kind === 'eraser' ? shiftDatesToErase(base, visitedDates, zone) : visitedDates)
  const filteredTimed = base.timed.filter(
    item => !((item.kind === 'shift' || item.kind === 'dayMark') && item.startDate && visitedSet.has(item.startDate)),
  )
  if (tool.kind === 'eraser' || !template) {
    return { allDay: base.allDay, timed: filteredTimed }
  }
  const previews: MonthData['timed'] = []
  const mark = isDayMark(template)
  for (const startDate of visitedSet) {
    try {
      if (mark) {
        const bounds = dayBounds(startDate, zone)
        previews.push({
          id: `preview-shift-${startDate}`,
          kind: 'dayMark',
          startDate,
          title: template.label,
          color: template.color,
          startInstant: bounds.startInstant,
          endInstant: bounds.endInstant,
          timeZone: zone,
          preview: true,
        })
        continue
      }
      const endDate = Temporal.PlainDate.from(startDate).add({ days: template.endDayOffset }).toString()
      const startInstant = resolveLocal(startDate, template.startTime, zone, 'earlier')
      const endInstant = resolveLocal(endDate, template.endTime, zone, 'later')
      if (instantCompare(startInstant, endInstant) >= 0) continue
      previews.push({
        id: `preview-shift-${startDate}`,
        kind: 'shift',
        startDate,
        title: template.label,
        color: template.color,
        startInstant,
        endInstant,
        timeZone: zone,
        preview: true,
      })
    } catch {
      // Gap date stays unpreviewed; commit reports exact DST rejection without partial writes.
    }
  }
  return { allDay: base.allDay, timed: [...filteredTimed, ...previews] }
}
