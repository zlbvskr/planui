import type { PlannerDatabase } from './database'
import type { Routine, RoutineMark } from '../domain/types'
import type { WeekStartPreference } from '../settings/preferences'
import { weekDates, Temporal } from '../calendar'

export type RoutineView = {
  routine: Routine
  todayMarks: RoutineMark[]
  weekCount: number
}

export async function readRoutines(db: PlannerDatabase, date: string, weekStart: WeekStartPreference): Promise<RoutineView[]> {
  const week = weekDates(Temporal.PlainDate.from(date), undefined, weekStart)
  const first = week[0]!.toString()
  const last = week[6]!.toString()
  return db.transaction('r', ['routines', 'routineMarks'], async () => {
    const [routines, marks] = await Promise.all([
      db.entity('routines').orderBy('id').toArray(),
      db.entity('routineMarks').where('date').between(first, last, true, true).toArray(),
    ])
    return routines.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(routine => {
      const entries = marks.filter(mark => mark.routineId === routine.id)
      const todayMarks = entries.filter(mark => mark.date === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      return { routine, todayMarks, weekCount: entries.length }
    })
  })
}
