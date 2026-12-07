import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { commands, database, ensureInitialized, repository } from './client'
import { PlannerCommands } from './commands'
import type { PlannerDatabase } from './database'
import { attempt } from './errors'
import type { Result } from './errors'
import type { AppSettings } from '../domain/types'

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
