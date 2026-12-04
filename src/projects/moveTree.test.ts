import test from 'node:test'
import assert from 'node:assert/strict'
import { buildMoveDestinationTree, computeProjectReorderUpdates } from './moveTree'
import type { Folder, Project, Stage, Task } from '../domain/types'

const TS = '2026-12-01T10:00:00.000000000Z'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const fWork: Folder = { id: uuid(1), title: 'Робота', color: '#7EA8BE', deadline: null, measure: null, order: 0, schemaVersion: 1, createdAt: TS, updatedAt: TS }
const fHome: Folder = { id: uuid(2), title: 'Дім', color: '#8FB89A', deadline: null, measure: null, order: 1, schemaVersion: 1, createdAt: TS, updatedAt: TS }

const pSite: Project = {
  id: uuid(10), title: 'Сайт', folderId: fWork.id, budgetGoalId: null, status: 'active', startDate: null,
  priority: 1, blocker: null, blockerRef: null, deadline: null, measure: null, progressMode: 'tasks', order: 0,
  schemaVersion: 1, createdAt: TS, updatedAt: TS,
}
const pRepair: Project = {
  id: uuid(11), title: 'Ремонт', folderId: fHome.id, budgetGoalId: null, status: 'active', startDate: null,
  priority: 2, blocker: null, blockerRef: null, deadline: null, measure: null, progressMode: 'tasks', order: 0,
  schemaVersion: 1, createdAt: TS, updatedAt: TS,
}
const pSolo: Project = {
  id: uuid(12), title: 'Особистий', folderId: null, budgetGoalId: null, status: 'active', startDate: null,
  priority: 2, blocker: null, blockerRef: null, deadline: null, measure: null, progressMode: 'tasks', order: 1,
  schemaVersion: 1, createdAt: TS, updatedAt: TS,
}
const pDone: Project = {
  id: uuid(13), title: 'Архівний', folderId: fWork.id, budgetGoalId: null, status: 'completed', startDate: null,
  priority: 2, blocker: null, blockerRef: null, deadline: null, measure: null, progressMode: 'tasks', order: 2,
  schemaVersion: 1, createdAt: TS, updatedAt: TS,
}

const sDesign: Stage = {
  id: uuid(20), title: 'Дизайн', projectId: pSite.id, number: 1, deadline: null, measure: null, progressMode: 'tasks',
  order: 0, schemaVersion: 1, createdAt: TS, updatedAt: TS,
}
const sDev: Stage = {
  id: uuid(21), title: 'Розробка', projectId: pSite.id, number: 2, deadline: null, measure: null, progressMode: 'tasks',
  order: 1, schemaVersion: 1, createdAt: TS, updatedAt: TS,
}

const tHero: Task = {
  id: uuid(30), title: 'Головний екран', projectId: pSite.id, stageId: sDesign.id, isReady: false, energy: null,
  subtasks: [], state: 'open', readyState: 'waiting', defaultDurationMinutes: 30, completedAt: null,
  completionContext: null, completionHistory: [], deadline: null, measure: null, order: 0,
  schemaVersion: 1, createdAt: TS, updatedAt: TS,
}

const dataset = {
  folders: [fHome, fWork],
  projects: [pSolo, pRepair, pDone, pSite],
  stages: [sDev, sDesign],
  tasks: [tHero],
}

test('buildMoveDestinationTree groups tasks hierarchically by Folder -> Project -> Stages and excludes completed projects', () => {
  const tree = buildMoveDestinationTree(dataset, 'tasks', tHero.id)
  assert.equal(tree.kind, 'tasks')
  assert.equal(tree.includeRootOption, true)
  assert.equal(tree.groups.length, 3)

  // Ordered by folder order: Робота, Дім, then unfoldered (null)
  assert.equal(tree.groups[0]?.title, 'Робота')
  assert.equal(tree.groups[0]?.projects.length, 1) // pDone excluded
  assert.equal(tree.groups[0]?.projects[0]?.title, 'Сайт')
  assert.deepEqual(
    tree.groups[0]?.projects[0]?.stages.map(s => s.title),
    ['Дизайн', 'Розробка'],
  )
  assert.equal(tree.groups[0]?.projects[0]?.stages[0]?.isCurrent, true)

  assert.equal(tree.groups[1]?.title, 'Дім')
  assert.equal(tree.groups[2]?.folderId, null)
  assert.equal(tree.groups[2]?.projects[0]?.title, 'Особистий')
})

test('buildMoveDestinationTree filters by stage title while preserving parent folder and project context', () => {
  const tree = buildMoveDestinationTree(dataset, 'tasks', tHero.id, 'розроб')
  assert.equal(tree.kind, 'tasks')
  assert.equal(tree.groups.length, 1)
  assert.equal(tree.groups[0]?.title, 'Робота')
  assert.equal(tree.groups[0]?.projects[0]?.title, 'Сайт')
  assert.deepEqual(tree.groups[0]?.projects[0]?.stages.map(s => s.title), ['Розробка'])
})

test('computeProjectReorderUpdates adjusts moved project priority only when crossing priority boundary', () => {
  const movedUp = computeProjectReorderUpdates(
    [
      { id: 'B', priority: 2 },
      { id: 'A', priority: 1 },
      { id: 'C', priority: 2 },
    ],
    'B',
  )
  assert.deepEqual(movedUp, [
    { id: 'B', order: 0, priority: 1 },
    { id: 'A', order: 1, priority: 1 },
    { id: 'C', order: 2, priority: 2 },
  ])

  const movedDown = computeProjectReorderUpdates(
    [
      { id: 'B', priority: 2 },
      { id: 'A', priority: 1 },
      { id: 'C', priority: 2 },
    ],
    'A',
  )
  assert.deepEqual(movedDown, [
    { id: 'B', order: 0, priority: 2 },
    { id: 'A', order: 1, priority: 2 },
    { id: 'C', order: 2, priority: 2 },
  ])
})
