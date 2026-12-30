import { cycleDependencyLinks, MISSION_LINKS, type MissionDataset, type MissionKind } from './mission-graph'
import { instantCompare } from '../time/intervals'

export type MissionLinkPatch = { table: MissionKind; id: string; previous: Record<string, unknown>; detached: Record<string, unknown>; target: MissionKind }

export function detachMissionLinks(
  data: MissionDataset,
  shouldDetach: (target: MissionKind, id: string) => boolean,
): MissionLinkPatch[] {
  const changes: MissionLinkPatch[] = []
  for (const relation of MISSION_LINKS) for (const owner of data[relation.owner]) {
    const previous: unknown = Reflect.get(owner, relation.field)
    const detached = relation.many && Array.isArray(previous)
      ? previous.filter(id => !shouldDetach(relation.target, id))
      : typeof previous === 'string' && shouldDetach(relation.target, previous) ? null : previous
    const changed = Array.isArray(previous) && Array.isArray(detached) ? previous.length !== detached.length : previous !== detached
    if (changed) changes.push({
      table: relation.owner, id: owner.id, target: relation.target,
      previous: { [relation.field]: previous }, detached: { [relation.field]: detached },
    })
  }
  for (const project of data.projects) {
    const ref = project.blockerRef
    if (!ref || !shouldDetach(ref.kind, ref.id)) continue
    changes.push({ table: 'projects', id: project.id, target: ref.kind, previous: { blockerRef: ref }, detached: { blockerRef: null } })
  }
  return changes
}

/** Break cycles in a candidate dataset before validation. Every candidate edge is a persisted, editable link. */
export function repairMissionCycles(data: MissionDataset): MissionLinkPatch[] {
  const changes: MissionLinkPatch[] = []
  const rowById = new Map(Object.values(data).flatMap(rows => rows.map(row => [row.id, row] as const)))
  for (let cycle = cycleDependencyLinks(data); cycle.length; cycle = cycleDependencyLinks(data)) {
    const link = cycle.sort((a, b) =>
      instantCompare(rowById.get(b.owner.id)!.updatedAt, rowById.get(a.owner.id)!.updatedAt) ||
      b.owner.id.localeCompare(a.owner.id) || b.field.localeCompare(a.field) || b.target.id.localeCompare(a.target.id),
    )[0]!
    const owner = rowById.get(link.owner.id)!
    const previous: unknown = Reflect.get(owner, link.field)
    const detached = link.many && Array.isArray(previous) ? previous.filter(id => id !== link.target.id) : null
    Reflect.set(owner, link.field, detached)
    changes.push({
      table: link.owner.kind, id: link.owner.id, target: link.target.kind,
      previous: { [link.field]: previous }, detached: { [link.field]: detached },
    })
  }
  return changes
}
