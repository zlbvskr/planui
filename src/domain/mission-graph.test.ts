import assert from 'node:assert/strict'
import test from 'node:test'
import { parseEntity } from './integrity'
import { buildMissionGraph, computeCriticalPath, computeUnlockImpact, detectDependencyCycles, type MissionDataset } from './mission-graph'
import type { Entities, Inputs, TableName } from './types'

const date = '2026-12-06'
const stamp = `${date}T12:00:00Z`
const uuid = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function row<K extends TableName>(table: K, id: number, fields: Inputs[K]): Entities[K] {
  return parseEntity(table, { ...fields, id: uuid(id), createdAt: stamp, updatedAt: stamp })
}

function fixture(): MissionDataset {
  const projects = [row('projects', 1, { title: 'Garden' })]
  const stages = [row('stages', 2, { title: 'Preparation', projectId: uuid(1), executionMode: 'sequential' })]
  const tasks = [
    row('tasks', 3, { title: 'Plan', projectId: uuid(1), stageId: uuid(2), order: 0 }),
    row('tasks', 4, { title: 'Prepare', projectId: uuid(1), stageId: uuid(2), order: 1 }),
    row('tasks', 5, { title: 'Plant', projectId: uuid(1), dependsOnTaskIds: [uuid(4)] }),
  ]
  return { projects, stages, tasks, wishes: [], goals: [] }
}

test('mission states inherit external, date and linked-entity blockers and preserve done', () => {
  const data = fixture()
  data.projects[0]!.waitingOn = 'Permit'
  data.stages[0]!.unlockAt = '2026-12-07'
  data.wishes = [row('wishes', 6, { title: 'Seeds', blockedByStageId: uuid(2) })]
  data.tasks[0]!.blockedByWishId = uuid(6)
  const graph = buildMissionGraph(data, date)
  assert.equal(graph.project(uuid(1)).state, 'waiting')
  assert.equal(graph.stage(uuid(2)).state, 'waiting')
  assert.equal(graph.task(uuid(3)).state, 'locked')
  assert.deepEqual(new Set(graph.task(uuid(3)).blockedBy.map(ref => ref.kind)), new Set(['external', 'date', 'wishes']))
  assert.equal(graph.wish(uuid(6)).state, 'locked')
  data.projects[0]!.waitingOn = null
  data.tasks[0]!.blockedByWishId = null
  data.stages[0]!.completedAt = stamp
  const next = buildMissionGraph(data, '2026-12-07')
  assert.equal(next.project(uuid(1)).state, 'available')
  assert.equal(next.stage(uuid(2)).state, 'done')
  assert.equal(next.wish(uuid(6)).state, 'available')
})

test('a sequential stage follows task order; impact and longest path include cascades', () => {
  const data = fixture()
  const graph = buildMissionGraph(data, date)
  assert.equal(graph.task(uuid(3)).state, 'available')
  assert.deepEqual(graph.task(uuid(4)).blockedBy.map(ref => ref.title), ['Plan'])
  assert.equal(computeUnlockImpact(data).get(uuid(3)), 2)
  assert.deepEqual(computeCriticalPath(uuid(1), data).map(ref => ref.id), [uuid(2), uuid(3), uuid(4), uuid(5)])
  data.tasks[1]!.order = -1
  const reordered = buildMissionGraph(data, date)
  assert.equal(reordered.task(uuid(4)).state, 'available')
  assert.deepEqual(reordered.task(uuid(3)).blockedBy.map(ref => ref.title), ['Prepare'])
})

test('detects dependency cycles made of multiple entity kinds and implied sequential edges', () => {
  const data = fixture()
  data.tasks[0]!.dependsOnTaskIds = [uuid(4)]
  assert.deepEqual(detectDependencyCycles(data).flatMap(cycle => cycle.map(ref => ref.id)).sort(), [uuid(3), uuid(4)])
  data.tasks[0]!.dependsOnTaskIds = []
  data.projects[0]!.dependsOnStageIds = [uuid(2)]
  assert.deepEqual(detectDependencyCycles(data).flatMap(cycle => cycle.map(ref => ref.id)).sort(), [uuid(1), uuid(2)])
})
