import { Temporal } from '@js-temporal/polyfill'
import type { Event, Inputs } from '../domain/types'
import { t } from '../i18n'
import type { PlannerCommands } from './commands'
import { StorageError } from './errors'

export type EventScope = 'only' | 'future' | 'all'
type Rule = NonNullable<Inputs['events']['recurrence']>

function withExceptions(rule: Rule, skipped: number[]) {
  const { skipped: _old, ...rest } = rule
  return skipped.length ? { ...rest, skipped } : rest
}

function hasOccurrences(date: string, rule: Rule) {
  if (!rule.untilDate) return true
  const days = Temporal.PlainDate.from(date).until(rule.untilDate).days
  const count = Math.floor(days / (rule.everyWeeks * 7)) + 1
  return new Set(rule.skipped?.filter(i => i < count)).size < count
}

const conflict = () => new StorageError('conflict', t('event.stale'))

// The original occurrence date is in the series zone, even for overnight events.
// A detached occurrence is an ordinary event. Both changes commit in one transaction.
export function changeEvent(commands: PlannerCommands, original: Event, date: string, scope: EventScope,
  input: Inputs['events'] | null) {
  return commands.runAtomic(async () => {
    const live = await commands.db.entity('events').get(original.id)
    if (!live || live.updatedAt !== original.updatedAt) throw conflict()
    const rule = live.recurrence
    const index = rule ? Temporal.PlainDate.from(live.date).until(date).days / (rule.everyWeeks * 7) : 0
    if (scope !== 'all' && (!rule || !Number.isInteger(index) || index < 0 ||
      rule.skipped?.includes(index) || (rule.untilDate && rule.untilDate < date))) throw conflict()

    const replace = !rule || scope === 'all' || (scope === 'future' && index === 0)
    const skipped = rule?.skipped ?? []
    const offset = scope === 'future' ? index : 0
    const recurrence = scope === 'only' || !input?.recurrence ? null
      : withExceptions(input.recurrence, skipped.filter(i => i >= offset).map(i => i - offset))
    const changes = input && { ...input, recurrence }
    if (changes && recurrence && !hasOccurrences(changes.date, recurrence)) {
      throw new StorageError('validation', t('event.emptySeries'))
    }
    if (replace && changes) {
      await commands.edit('events', live.id, changes)
      return
    }

    const remaining = !rule || replace ? null : scope === 'only'
      ? withExceptions(rule, [...skipped, index].sort((a, b) => a - b))
      : withExceptions({ ...rule, untilDate: Temporal.PlainDate.from(date).subtract({ days: 1 }).toString() },
        skipped.filter(i => i < index))
    const trimmed = remaining && hasOccurrences(live.date, remaining)
      ? await commands.edit('events', live.id, { recurrence: remaining }) : null
    if (!trimmed) await commands.deleteEvent(live.id, 'delete-event')
    if (changes) {
      await commands.create('events', { order: live.order, measure: live.measure, ...changes })
      return
    }

    return async () => {
      await commands.runAtomic(async () => {
        const current = await commands.db.entity('events').get(live.id)
        if (current?.updatedAt !== trimmed?.updatedAt) throw conflict()
        if (!trimmed) return commands.restoreRecords({ events: [live] })
        await commands.edit('events', live.id, { recurrence: rule })
      })
    }
  })
}
