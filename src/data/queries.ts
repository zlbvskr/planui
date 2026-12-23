import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { commands, database, ensureInitialized, repository } from './client'
import { PlannerCommands } from './commands'
import type { PlannerDatabase } from './database'
import { attempt } from './errors'
import type { Result } from './errors'
import type { AppSettings } from '../domain/types'
import { readTaskBoard } from './task-board'

type Board = Result<Awaited<ReturnType<typeof readTaskBoard>>>

// The navigation counters, day and task editor all use the same mission graph.
export const TaskBoardContext = createContext<{ db: PlannerDatabase; date: string; board?: Board } | null>(null)

export function useTaskBoard(db: PlannerDatabase, date: string, enabled = true) {
  const parent = useContext(TaskBoardContext)
  const shared = parent?.db === db && parent.date === date
  const local = useLiveQuery(
    () => enabled && !shared ? attempt(() => readTaskBoard(db, date)) : undefined,
    [db, date, enabled, shared],
  )
  return shared ? parent.board : local
}

export function useDatabase() {
  const [status, setStatus] = useState<Result<AppSettings> | null>(null)
  useEffect(() => {
    let active = true
    void attempt(ensureInitialized).then(result => { if (active) setStatus(result) })
    return () => { active = false }
  }, [])
  return status
}
export function useAppSettings(enabled: boolean) {
  return useLiveQuery(() => enabled ? attempt(() => repository.settings()) : undefined, [enabled])
}
export function usePlannerCommands(db: PlannerDatabase = database): PlannerCommands {
  return useMemo(() => (db === database ? commands : new PlannerCommands(db)), [db])
}
