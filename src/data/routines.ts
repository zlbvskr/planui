import type { PlannerDatabase } from './database'
import type { LearningLevel, Routine, RoutineMark } from '../domain/types'
import type { WeekStartPreference } from '../settings/preferences'
import { weekDates, Temporal } from '../calendar'

export type RoutineLinkedTrack = {
  trackId: string
  title: string
  activeLevelId?: string
  activeLevelCode?: string | null
}

export type RoutineView = {
  routine: Routine
  todayMarks: RoutineMark[]
  weekCount: number
  linkedTracks: RoutineLinkedTrack[]
}

export async function readRoutines(db: PlannerDatabase, date: string, weekStart: WeekStartPreference): Promise<RoutineView[]> {
  const week = weekDates(Temporal.PlainDate.from(date), undefined, weekStart)
  const first = week[0]!.toString()
  const last = week[6]!.toString()
  return db.transaction('r', ['routines', 'routineMarks', 'learningTracks', 'learningLevels'], async () => {
    const [routines, marks, tracks, levels] = await Promise.all([
      db.entity('routines').orderBy('id').toArray(),
      db.entity('routineMarks').where('date').between(first, last, true, true).toArray(),
      db.entity('learningTracks').toArray(),
      db.entity('learningLevels').toArray(),
    ])
    const levelsByTrack = new Map<string, LearningLevel[]>()
    for (const level of levels) {
      const list = levelsByTrack.get(level.trackId)
      if (list) list.push(level)
      else levelsByTrack.set(level.trackId, [level])
    }
    const tracksByRoutine = new Map<string, RoutineLinkedTrack[]>()
    for (const track of tracks) {
      if (track.status === 'archived' || !track.routineId) continue
      const trackLevels = [...(levelsByTrack.get(track.id) ?? [])].sort(
        (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      )
      const activeLevel = trackLevels.find(level => !level.completedAt) ?? trackLevels[0]
      const list = tracksByRoutine.get(track.routineId) ?? []
      list.push({
        trackId: track.id,
        title: track.title,
        activeLevelId: activeLevel?.id,
        activeLevelCode: activeLevel?.code ?? null,
      })
      tracksByRoutine.set(track.routineId, list)
    }
    return routines.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(routine => {
      const entries = marks.filter(mark => mark.routineId === routine.id)
      const todayMarks = entries.filter(mark => mark.date === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      return {
        routine,
        todayMarks,
        weekCount: entries.length,
        linkedTracks: tracksByRoutine.get(routine.id) ?? [],
      }
    })
  })
}
