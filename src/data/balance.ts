import type { PlannerDatabase } from './database'
import type { BalanceAssessment, LifeArea } from '../domain/types'
import {
  activeSpheresSorted,
  archivedSpheresSorted,
  latestAssessmentsBySphere,
  sphereAssessmentHistory,
} from '../domain/balance'

export type BalanceSnapshot = {
  spheres: LifeArea[]
  activeSpheres: LifeArea[]
  archivedSpheres: LifeArea[]
  entries: BalanceAssessment[]
  latestBySphere: Map<string, BalanceAssessment>
  historyBySphere: Map<string, BalanceAssessment[]>
  goalCountsBySphere: Map<string, number>
}

export async function readBalanceSnapshot(db: PlannerDatabase): Promise<BalanceSnapshot> {
  return db.transaction(
    'r',
    [db.entity('spheres'), db.entity('balanceEntries'), db.entity('goals')],
    async () => {
      const [spheres, entries, goals] = await Promise.all([
        db.entity('spheres').toArray(),
        db.entity('balanceEntries').toArray(),
        db.entity('goals').toArray(),
      ])
      const activeSpheres = activeSpheresSorted(spheres)
      const archivedSpheres = archivedSpheresSorted(spheres)
      const latestBySphere = latestAssessmentsBySphere(entries)

      const historyBySphere = new Map<string, BalanceAssessment[]>()
      for (const sphere of spheres) {
        historyBySphere.set(sphere.id, sphereAssessmentHistory(sphere.id, entries))
      }

      const goalCountsBySphere = new Map<string, number>()
      for (const goal of goals) {
        goalCountsBySphere.set(goal.sphereId, (goalCountsBySphere.get(goal.sphereId) ?? 0) + 1)
      }

      return {
        spheres,
        activeSpheres,
        archivedSpheres,
        entries,
        latestBySphere,
        historyBySphere,
        goalCountsBySphere,
      }
    },
  )
}
