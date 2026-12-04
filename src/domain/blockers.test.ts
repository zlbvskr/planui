import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeAutoUnblockedProjects,
  hasProjectBlockerCycle,
  resolveProjectBlocker,
} from './blockers'
import type { Goal, Project, Task } from './types'

const TS = '2026-12-01T10:00:00.000000000Z'
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function makeProject(overrides: Partial<Project> & { id: string; title: string }): Project {
  return {
    folderId: null,
    budgetGoalId: null,
    status: 'active',
    startDate: null,
    priority: 2,
    blocker: null,
    blockerRef: null,
    deadline: null,
    measure: null,
    progressMode: 'tasks',
    order: 0,
    schemaVersion: 1,
    createdAt: TS,
    updatedAt: TS,
    ...overrides,
  }
}

test('hasProjectBlockerCycle detects self-blocks and transitive project cycles', () => {
  const pA = makeProject({ id: uuid(1), title: 'A', blockerRef: { kind: 'projects', id: uuid(2) } })
  const pB = makeProject({ id: uuid(2), title: 'B', blockerRef: { kind: 'projects', id: uuid(3) } })
  const pC = makeProject({ id: uuid(3), title: 'C', blockerRef: null })
  const projects = [pA, pB, pC]

  assert.equal(hasProjectBlockerCycle(projects, pA.id, { kind: 'projects', id: pA.id }), true)
  assert.equal(hasProjectBlockerCycle(projects, pC.id, { kind: 'projects', id: pA.id }), true)
  assert.equal(hasProjectBlockerCycle(projects, pB.id, { kind: 'projects', id: pA.id }), true)
  assert.equal(hasProjectBlockerCycle(projects, pA.id, { kind: 'projects', id: pC.id }), false)
  assert.equal(hasProjectBlockerCycle(projects, pC.id, { kind: 'goals', id: uuid(99) }), false)
})

test('resolveProjectBlocker resolves linked goals, projects, tasks, and fallback text', () => {
  const goalId = uuid(10)
  const taskId = uuid(20)
  const goal: Goal = {
    id: goalId,
    title: 'Вийти на новий рівень',
    sphereId: uuid(9),
    folderId: null,
    projectId: null,
    folderActiveOnly: false,
    finance: null,
    startDate: '2026-12-01',
    deadline: null,
    measure: null,
    completedAt: null,
    archivedAt: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS,
    updatedAt: TS,
  }
  const task: Task = {
    id: taskId,
    title: 'Підписати договір',
    projectId: null,
    stageId: null,
    isReady: true,
    energy: null,
    subtasks: [],
    state: 'open',
    readyState: 'ready',
    defaultDurationMinutes: 30,
    completedAt: null,
    completionContext: null,
    completionHistory: [],
    deadline: null,
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS,
    updatedAt: TS,
  }
  const data = { goals: [goal], projects: [], tasks: [task] }

  const byGoal = resolveProjectBlocker(data, { blocker: null, blockerRef: { kind: 'goals', id: goalId } })
  assert.deepEqual(byGoal, { kind: 'goals', id: goalId, title: 'Вийти на новий рівень', active: true })

  const byTask = resolveProjectBlocker(data, { blocker: null, blockerRef: { kind: 'tasks', id: taskId } })
  assert.deepEqual(byTask, { kind: 'tasks', id: taskId, title: 'Підписати договір', active: true })

  const byText = resolveProjectBlocker(data, { blocker: 'Чекаю відповідь', blockerRef: null })
  assert.deepEqual(byText, { kind: 'text', title: 'Чекаю відповідь', active: true })
})

test('computeAutoUnblockedProjects clears blockerRef and auto-activates blocked projects when blocker disappears', () => {
  const blockerTaskId = uuid(50)
  const otherTaskId = uuid(51)

  const queuedProject = makeProject({
    id: uuid(1),
    title: 'Blocked queued',
    status: 'queued',
    blockerRef: { kind: 'tasks', id: blockerTaskId },
  })
  const inactiveProject = makeProject({
    id: uuid(2),
    title: 'Blocked inactive',
    status: 'inactive',
    blockerRef: { kind: 'tasks', id: blockerTaskId },
  })
  const projectWithWish = makeProject({
    id: uuid(3),
    title: 'Also waiting for wish',
    status: 'queued',
    blockerRef: { kind: 'tasks', id: blockerTaskId },
  })
  const projectWithManualText = makeProject({
    id: uuid(4),
    title: 'Also has text blocker',
    status: 'queued',
    blocker: 'Очікуємо бюджет',
    blockerRef: { kind: 'tasks', id: blockerTaskId },
  })
  const futureScheduled = makeProject({
    id: uuid(5),
    title: 'Scheduled future',
    status: 'scheduled',
    startDate: '2026-12-25',
    blockerRef: { kind: 'tasks', id: blockerTaskId },
  })
  const unrelatedProject = makeProject({
    id: uuid(6),
    title: 'Blocked by another task',
    status: 'queued',
    blockerRef: { kind: 'tasks', id: otherTaskId },
  })

  const updates = computeAutoUnblockedProjects({
    projects: [queuedProject, inactiveProject, projectWithWish, projectWithManualText, futureScheduled, unrelatedProject],
    wishes: [{ unlocksProjectId: projectWithWish.id, purchasedAt: null }],
    disappearedKind: 'tasks',
    disappearedIds: new Set([blockerTaskId]),
    today: '2026-12-03',
  })

  assert.equal(updates.length, 5)
  const byId = new Map(updates.map(u => [u.projectId, u]))

  assert.equal(byId.get(queuedProject.id)?.next.status, 'active')
  assert.equal(byId.get(queuedProject.id)?.next.blockerRef, null)
  assert.equal(byId.get(queuedProject.id)?.unblocked, true)

  assert.equal(byId.get(inactiveProject.id)?.next.status, 'active')
  assert.equal(byId.get(inactiveProject.id)?.unblocked, true)

  // Still blocked by unpurchased wish -> clears blockerRef but stays queued
  assert.equal(byId.get(projectWithWish.id)?.next.blockerRef, null)
  assert.equal(byId.get(projectWithWish.id)?.next.status, 'queued')

  // Still has manual blocker text -> clears blockerRef but stays queued
  assert.equal(byId.get(projectWithManualText.id)?.next.blockerRef, null)
  assert.equal(byId.get(projectWithManualText.id)?.next.status, 'queued')

  // Future scheduled project stays scheduled
  assert.equal(byId.get(futureScheduled.id)?.next.blockerRef, null)
  assert.equal(byId.get(futureScheduled.id)?.next.status, 'scheduled')

  // Unrelated project untouched
  assert.equal(byId.has(unrelatedProject.id), false)
})
