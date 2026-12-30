import type { Dataset } from '../domain/types'
import { tableNames } from '../domain/schemas'
import type { ProposedWriteCall } from './plan-executor'

// Plans can be reviewed for minutes and applied in parts. Keep dependencies per
// operation so a change to an unchecked proposal cannot block an unrelated edit.
function references(value: unknown, into = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return into
  for (const [field, child] of Object.entries(value)) {
    if ((field === 'id' || field.endsWith('Id')) && typeof child === 'string') into.add(child)
    else if (field.endsWith('Ids') && Array.isArray(child)) {
      for (const id of child) if (typeof id === 'string') into.add(id)
    } else if (typeof child === 'object') references(child, into)
  }
  return into
}

export function planSnapshots(data: Dataset, writes: readonly ProposedWriteCall[]) {
  const rows = new Map<string, unknown>()
  const related = new Map<string, Set<string>>()
  for (const table of tableNames) {
    for (const row of data[table]) {
      rows.set(row.id, row)
      for (const parent of references(row)) {
        if (parent === row.id) continue
        if (!related.has(parent)) related.set(parent, new Set())
        related.get(parent)!.add(row.id)
      }
    }
  }

  return writes.map(call => {
    const ids = references(call.args)
    if (call.name === 'assignShifts' || call.name === 'eraseShifts') {
      const dates = call.args.dates
      if (Array.isArray(dates)) {
        for (const shift of data.shifts) if (dates.includes(shift.startDate)) ids.add(shift.id)
      }
    }
    if (call.name.startsWith('delete') || call.name === 'archiveSphere') {
      // Set iteration visits newly added descendants too, including placements,
      // incoming links and children created after the preview.
      for (const id of ids) for (const child of related.get(id) ?? []) ids.add(child)
    }
    if (['scheduleTask', 'unscheduleTask', 'completeTask', 'restoreTask'].includes(call.name)) {
      for (const placement of data.taskPlacements) {
        if (ids.has(placement.taskId) && !placement.endedAt) ids.add(placement.id)
      }
    }
    if (call.name === 'recordRoutine') {
      for (const mark of data.routineMarks) {
        if (mark.routineId === call.args.routineId && mark.date === call.args.date) ids.add(mark.id)
      }
    }
    return Object.fromEntries([...ids].map(id => [id, rows.get(id) ?? null]))
  })
}
