export type MapEdge = { from: string; to: string }
export type Point = { x: number; y: number }

export const MISSION_NODE_WIDTH = 176
export const MISSION_NODE_HEIGHT = 66

const MARGIN = 20
const COLUMN_GAP = 28
const LAYER_GAP = 62

export function layoutMissionMap(ids: readonly string[], edges: readonly MapEdge[]) {
  const keys = [...new Set(ids)].sort()
  const outgoing = new Map(keys.map(id => [id, new Set<string>()]))
  for (const edge of edges) {
    if (edge.from !== edge.to && outgoing.has(edge.to)) outgoing.get(edge.from)?.add(edge.to)
  }

  // A folder projection can have reciprocal project links even when its task graph is acyclic.
  // Collapse each mutually reachable group before assigning its layer.
  const traversal = new Map<string, number>()
  const lowest = new Map<string, number>()
  const pending = new Set<string>()
  const stack: string[] = []
  const components: string[][] = []
  function visit(id: string) {
    const index = traversal.size
    traversal.set(id, index)
    lowest.set(id, index)
    stack.push(id)
    pending.add(id)
    for (const next of [...outgoing.get(id)!].sort()) {
      if (!traversal.has(next)) {
        visit(next)
        lowest.set(id, Math.min(lowest.get(id)!, lowest.get(next)!))
      } else if (pending.has(next)) {
        lowest.set(id, Math.min(lowest.get(id)!, traversal.get(next)!))
      }
    }
    if (lowest.get(id) !== index) return
    const component: string[] = []
    for (let member = stack.pop()!; ; member = stack.pop()!) {
      pending.delete(member)
      component.push(member)
      if (member === id) break
    }
    components.push(component.sort())
  }
  for (const id of keys) if (!traversal.has(id)) visit(id)

  const componentOf = new Map(components.flatMap((members, i) => members.map(id => [id, i] as const)))
  const layers = components.map(() => 0)
  // Tarjan emits sinks before the nodes that link to them.
  for (let i = components.length - 1; i >= 0; i--) {
    for (const member of components[i]!) {
      for (const target of outgoing.get(member)!) {
        const descendant = componentOf.get(target)!
        if (descendant !== i) layers[descendant] = Math.max(layers[descendant]!, layers[i]! + 1)
      }
    }
  }

  const rows: string[][] = []
  for (const id of keys) (rows[layers[componentOf.get(id)!]!] ??= []).push(id)
  const width = Math.max(1, ...rows.map(row => row.length)) * (MISSION_NODE_WIDTH + COLUMN_GAP) - COLUMN_GAP + MARGIN * 2
  const height = Math.max(1, rows.length) * (MISSION_NODE_HEIGHT + LAYER_GAP) - LAYER_GAP + MARGIN * 2
  const positions = new Map<string, Point>()
  for (const [layer, row] of rows.entries()) {
    const rowWidth = row.length * (MISSION_NODE_WIDTH + COLUMN_GAP) - COLUMN_GAP
    for (const [column, id] of row.entries()) {
      positions.set(id, {
        x: (width - rowWidth) / 2 + column * (MISSION_NODE_WIDTH + COLUMN_GAP),
        y: MARGIN + layer * (MISSION_NODE_HEIGHT + LAYER_GAP),
      })
    }
  }
  return { positions, width, height }
}

export function traceMissionPath(selected: string, edges: readonly MapEdge[]) {
  function traverse(reverse: boolean) {
    const links = new Map<string, string[]>()
    for (const edge of edges) {
      const [from, to] = reverse ? [edge.to, edge.from] : [edge.from, edge.to]
      const existing = links.get(from)
      if (existing) existing.push(to)
      else links.set(from, [to])
    }
    const visited = new Set([selected])
    const queue = [selected]
    for (let index = 0; index < queue.length; index++) {
      for (const target of links.get(queue[index]!) ?? []) {
        if (visited.has(target)) continue
        visited.add(target)
        queue.push(target)
      }
    }
    visited.delete(selected)
    return visited
  }

  return { incoming: traverse(true), outgoing: traverse(false) }
}
