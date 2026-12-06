import test from 'node:test'
import assert from 'node:assert/strict'
import { validateDataset } from '../domain/integrity'
import { tableNames } from '../domain/schemas'
import type { Dataset, TableName } from '../domain/types'
import { repairDataset } from './repair'

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
}

const TS1 = '2026-12-01T10:00:00.000000000Z'
const TS2 = '2026-12-01T11:00:00.000000000Z'
const TS3 = '2026-12-01T12:00:00.000000000Z'

function makeBaseDataset(): Dataset {
  return {
    spheres: [
      {
        id: uuid(10),
        name: 'Work',
        color: '#8FB89A',
        order: 0,
        measure: null,
        tenDescription: '',
        archivedAt: null,
        schemaVersion: 1,
        createdAt: TS1,
        updatedAt: TS1,
      },
    ],
    balanceEntries: [],
    goals: [],
    folders: [],
    projects: [],
    stages: [],
    tasks: [],
    taskPlacements: [],
    shiftTemplates: [],
    shifts: [],
    events: [],
    wishFolders: [],
    wishes: [],
    routines: [],
    routineMarks: [],
    settings: [
      {
        id: uuid(1),
        singleton: 'app',
        plannerTimeZone: 'Europe/Kyiv',
        defaultDurationMinutes: 30,
        timeStepMinutes: 15,
        theme: 'dark',
        weekStart: 'monday',
        timeFormat: '24h',
        currency: 'UAH',
        language: 'uk',
        schemaVersion: 1,
        createdAt: TS1,
        updatedAt: TS1,
      },
    ],
  }
}

test('repairDataset merges multiple settings rows keeping local id and local theme while taking newest syncable fields', () => {
  const ds = makeBaseDataset()
  ds.settings.push({
    id: uuid(2),
    singleton: 'app',
    plannerTimeZone: 'America/New_York',
    defaultDurationMinutes: 45,
    timeStepMinutes: 10,
    theme: 'light',
    weekStart: 'sunday',
    timeFormat: '12h',
    currency: 'USD',
    language: 'en',
    schemaVersion: 1,
    createdAt: TS2,
    updatedAt: TS3,
  })

  const { dataset, log } = repairDataset(ds, { localSettingsId: uuid(1) })
  validateDataset(dataset)
  assert.equal(dataset.settings.length, 1)
  assert.equal(dataset.settings[0]!.id, uuid(1))
  assert.equal(dataset.settings[0]!.theme, 'dark')
  assert.equal(dataset.settings[0]!.currency, 'USD')
  assert.equal(dataset.settings[0]!.weekStart, 'sunday')
  assert.equal(dataset.settings[0]!.createdAt, TS1)
  assert.equal(dataset.settings[0]!.updatedAt, TS3)
  assert.ok(log.some(e => e.table === 'settings' && e.code === 'integrity.singleSettings' && e.action === 'merged'))
})

test('repairDataset creates default settings row when missing', () => {
  const ds = makeBaseDataset()
  ds.settings = []

  const { dataset, log } = repairDataset(ds, { localSettingsId: uuid(99), defaultTimeZone: 'Europe/Kyiv' })
  validateDataset(dataset)
  assert.equal(dataset.settings.length, 1)
  assert.equal(dataset.settings[0]!.id, uuid(99))
  assert.equal(dataset.settings[0]!.plannerTimeZone, 'Europe/Kyiv')
  assert.ok(log.some(e => e.table === 'settings' && e.code === 'integrity.singleSettings' && e.action === 'created'))
})

test('repairDataset repairs updatedAt < createdAt timestamps', () => {
  const ds = makeBaseDataset()
  ds.folders.push({
    id: uuid(20),
    title: 'Folder',
    color: '#7EA8BE',
    deadline: null,
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS2,
    updatedAt: TS1,
  })

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)
  assert.equal(dataset.folders[0]!.updatedAt, TS2)
  assert.ok(log.some(e => e.table === 'folders' && e.code === 'integrity.invalidTimestamps'))
})

test('repairDataset resolves global UUID collisions keeping earliest createdAt (tie -> smaller id)', () => {
  const ds = makeBaseDataset()
  const sharedId = uuid(30)
  ds.folders.push({
    id: sharedId,
    title: 'Older folder',
    color: '#7EA8BE',
    deadline: null,
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.events.push({
    id: sharedId,
    title: 'Newer colliding event',
    date: '2026-12-01',
    timeZone: 'Europe/Kyiv',
    color: '#D6B65A',
    recurrence: null,
    timing: { kind: 'allDay' },
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS2,
    updatedAt: TS2,
  })

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)
  assert.equal(dataset.folders.length, 1)
  assert.equal(dataset.events.length, 0)
  assert.ok(log.some(e => e.table === 'events' && e.code === 'integrity.duplicateUuid' && e.action === 'removed'))
})

test('repairDataset removes dangling required foreign keys (balanceEntries, goals->spheres, stages, placements, routineMarks)', () => {
  const ds = makeBaseDataset()
  const missingSphere = uuid(900)
  const missingProject = uuid(901)
  const missingTask = uuid(902)
  const missingRoutine = uuid(903)

  ds.balanceEntries.push({
    id: uuid(40),
    sphereId: missingSphere,
    score: 7,
    assessedAt: TS1,
    localDate: '2026-12-01',
    timeZone: 'Europe/Kyiv',
    tenDescriptionSnapshot: '',
    sphereNameSnapshot: 'Ghost',
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.goals.push({
    id: uuid(41),
    title: 'Orphan goal',
    sphereId: missingSphere,
    folderId: null,
    projectId: null,
    folderActiveOnly: false,
    finance: null,
    measure: null,
    deadline: null,
    startDate: '2026-12-01',
    completedAt: null,
    archivedAt: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.stages.push({
    id: uuid(42),
    title: 'Orphan stage',
    projectId: missingProject,
    number: null,
    deadline: null,
    measure: null,
    progressMode: 'none',
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.taskPlacements.push({
    id: uuid(43),
    taskId: missingTask,
    activeTaskId: missingTask,
    startInstant: TS1,
    endInstant: TS2,
    timeZone: 'Europe/Kyiv',
    durationMinutes: 60,
    date: '2026-12-01',
    endedAt: null,
    endReason: null,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.routineMarks.push({
    id: uuid(44),
    routineId: missingRoutine,
    date: '2026-12-01',
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)
  assert.equal(dataset.balanceEntries.length, 0)
  assert.equal(dataset.goals.length, 0)
  assert.equal(dataset.stages.length, 0)
  assert.equal(dataset.taskPlacements.length, 0)
  assert.equal(dataset.routineMarks.length, 0)
  assert.equal(log.filter(e => e.code === 'integrity.missingRef' && e.action === 'removed').length, 5)
})

test('repairDataset detaches dangling nullable foreign keys (goals, projects, tasks, shifts, wishFolders, wishes)', () => {
  const ds = makeBaseDataset()
  const missingId = uuid(950)

  ds.goals.push({
    id: uuid(50),
    title: 'Goal with missing links',
    sphereId: uuid(10),
    folderId: missingId,
    projectId: null,
    folderActiveOnly: true,
    finance: null,
    measure: null,
    deadline: null,
    startDate: '2026-12-01',
    completedAt: null,
    archivedAt: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.goals.push({
    id: uuid(51),
    title: 'Non-financial goal',
    sphereId: uuid(10),
    folderId: null,
    projectId: missingId,
    folderActiveOnly: false,
    finance: null,
    measure: null,
    deadline: null,
    startDate: '2026-12-01',
    completedAt: null,
    archivedAt: null,
    order: 1,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.projects.push({
    id: uuid(52),
    title: 'Project with dangling refs',
    folderId: missingId,
    budgetGoalId: uuid(51), // non-financial goal
    status: 'queued',
    startDate: null,
    priority: 2,
    blocker: null,
    blockerRef: { kind: 'tasks', id: missingId },
    deadline: null,
    measure: null,
    progressMode: 'none',
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.tasks.push({
    id: uuid(53),
    title: 'Task with missing project',
    projectId: missingId,
    stageId: missingId,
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
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.shifts.push({
    id: uuid(54),
    templateId: missingId,
    startDate: '2026-12-01',
    startInstant: TS1,
    endInstant: TS2,
    timeZone: 'Europe/Kyiv',
    label: 'Day',
    color: '#7EA8BE',
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.wishFolders.push({
    id: uuid(55),
    title: 'Wish folder',
    parentFolderId: missingId,
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.wishes.push({
    id: uuid(56),
    title: 'Wish',
    wishFolderId: missingId,
    kind: 'purchase',
    urgency: 'flexible',
    currency: 'UAH',
    price: null,
    saved: null,
    deadline: null,
    tags: [],
    blockedByProjectId: missingId,
    unlocksProjectId: uuid(951),
    purchasedAt: null,
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)
  assert.equal(dataset.goals[0]!.folderId, null)
  assert.equal(dataset.goals[0]!.folderActiveOnly, false)
  assert.equal(dataset.goals[1]!.projectId, null)
  assert.equal(dataset.projects[0]!.folderId, null)
  assert.equal(dataset.projects[0]!.budgetGoalId, null)
  assert.equal(dataset.projects[0]!.blockerRef, null)
  assert.equal(dataset.tasks[0]!.projectId, null)
  assert.equal(dataset.tasks[0]!.stageId, null)
  assert.equal(dataset.shifts[0]!.templateId, null)
  assert.equal(dataset.wishFolders[0]!.parentFolderId, null)
  assert.equal(dataset.wishes[0]!.wishFolderId, null)
  assert.equal(dataset.wishes[0]!.blockedByProjectId, null)
  assert.equal(dataset.wishes[0]!.unlocksProjectId, null)
  assert.ok(log.some(e => e.code === 'goals.invalidBudgetGoal'))
})

test('repairDataset detaches task.stageId belonging to another project and closes active placement on completed task', () => {
  const ds = makeBaseDataset()
  ds.projects.push(
    {
      id: uuid(60),
      title: 'P1',
      folderId: null,
      budgetGoalId: null,
      status: 'active',
      startDate: null,
      priority: 2,
      blocker: null,
      blockerRef: null,
      deadline: null,
      measure: null,
      progressMode: 'none',
      order: 0,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
    {
      id: uuid(61),
      title: 'P2',
      folderId: null,
      budgetGoalId: null,
      status: 'active',
      startDate: null,
      priority: 2,
      blocker: null,
      blockerRef: null,
      deadline: null,
      measure: null,
      progressMode: 'none',
      order: 1,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
  )
  ds.stages.push({
    id: uuid(62),
    title: 'Stage in P2',
    projectId: uuid(61),
    number: null,
    deadline: null,
    measure: null,
    progressMode: 'none',
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.tasks.push({
    id: uuid(63),
    title: 'Completed task in P1 with P2 stage',
    projectId: uuid(60),
    stageId: uuid(62),
    isReady: false,
    energy: null,
    subtasks: [],
    state: 'completed',
    readyState: 'completed',
    defaultDurationMinutes: 30,
    completedAt: TS2,
    completionContext: { projectName: 'P1', stageName: null, folderName: null },
    completionHistory: [],
    deadline: null,
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS2,
  })
  ds.taskPlacements.push({
    id: uuid(64),
    taskId: uuid(63),
    activeTaskId: uuid(63),
    startInstant: TS1,
    endInstant: TS2,
    timeZone: 'Europe/Kyiv',
    durationMinutes: 60,
    date: '2026-12-01',
    endedAt: null,
    endReason: null,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)
  assert.equal(dataset.tasks[0]!.stageId, null)
  assert.equal(dataset.taskPlacements[0]!.endedAt, TS2)
  assert.equal(dataset.taskPlacements[0]!.endReason, 'completed')
  assert.equal(dataset.taskPlacements[0]!.activeTaskId, null)
  assert.ok(log.some(e => e.code === 'integrity.stageOtherProject'))
  assert.ok(log.some(e => e.code === 'integrity.completedTaskNotSchedulable'))
})

test('repairDataset enforces uniqueness for goals.folderId, taskPlacements.activeTaskId, shifts.startDate, and daily routineMarks (earliest createdAt wins)', () => {
  const ds = makeBaseDataset()
  ds.folders.push({
    id: uuid(70),
    title: 'Shared folder',
    color: '#7EA8BE',
    deadline: null,
    measure: { kind: 'numeric', unit: 'pcs', current: 2, target: 10 },
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  // Tie on createdAt -> smaller id (71) wins over (72)
  ds.goals.push(
    {
      id: uuid(72),
      title: 'Later/larger goal',
      sphereId: uuid(10),
      folderId: uuid(70),
      projectId: null,
      folderActiveOnly: false,
      finance: null,
      measure: null,
      deadline: null,
      startDate: '2026-12-01',
      completedAt: null,
      archivedAt: null,
      order: 1,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS2,
    },
    {
      id: uuid(71),
      title: 'Smaller id goal',
      sphereId: uuid(10),
      folderId: uuid(70),
      projectId: null,
      folderActiveOnly: false,
      finance: null,
      measure: null,
      deadline: null,
      startDate: '2026-12-01',
      completedAt: null,
      archivedAt: null,
      order: 0,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
  )

  ds.tasks.push({
    id: uuid(73),
    title: 'Open task',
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
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.taskPlacements.push(
    {
      id: uuid(74),
      taskId: uuid(73),
      activeTaskId: uuid(73),
      startInstant: TS1,
      endInstant: TS2,
      timeZone: 'Europe/Kyiv',
      durationMinutes: 60,
      date: '2026-12-01',
      endedAt: null,
      endReason: null,
      schemaVersion: 1,
      createdAt: TS2,
      updatedAt: TS2,
    },
    {
      id: uuid(75),
      taskId: uuid(73),
      activeTaskId: uuid(73),
      startInstant: TS2,
      endInstant: TS3,
      timeZone: 'Europe/Kyiv',
      durationMinutes: 60,
      date: '2026-12-01',
      endedAt: null,
      endReason: null,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
  )

  ds.shifts.push(
    {
      id: uuid(76),
      templateId: null,
      startDate: '2026-12-01',
      startInstant: TS1,
      endInstant: TS2,
      timeZone: 'Europe/Kyiv',
      label: 'Shift A',
      color: '#7EA8BE',
      measure: null,
      order: 0,
      schemaVersion: 1,
      createdAt: TS2,
      updatedAt: TS2,
    },
    {
      id: uuid(77),
      templateId: null,
      startDate: '2026-12-01',
      startInstant: TS1,
      endInstant: TS2,
      timeZone: 'Europe/Kyiv',
      label: 'Shift B (earlier)',
      color: '#8FB89A',
      measure: null,
      order: 1,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
  )

  ds.routines.push({
    id: uuid(78),
    title: 'Water',
    kind: 'daily',
    weeklyTarget: null,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })
  ds.routineMarks.push(
    { id: uuid(79), routineId: uuid(78), date: '2026-12-01', schemaVersion: 1, createdAt: TS2, updatedAt: TS2 },
    { id: uuid(80), routineId: uuid(78), date: '2026-12-01', schemaVersion: 1, createdAt: TS1, updatedAt: TS1 },
  )

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)

  // goals.folderId
  const goal71 = dataset.goals.find(g => g.id === uuid(71))!
  const goal72 = dataset.goals.find(g => g.id === uuid(72))!
  assert.equal(goal71.folderId, uuid(70))
  assert.equal(goal72.folderId, null)
  assert.deepEqual(goal72.measure, { kind: 'numeric', unit: 'pcs', current: 2, target: 10 })

  // active placement
  const p75 = dataset.taskPlacements.find(p => p.id === uuid(75))!
  const p74 = dataset.taskPlacements.find(p => p.id === uuid(74))!
  assert.equal(p75.endedAt, null)
  assert.equal(p75.activeTaskId, uuid(73))
  assert.equal(p74.endReason, 'unscheduled')
  assert.equal(p74.activeTaskId, null)

  // shifts
  assert.equal(dataset.shifts.length, 1)
  assert.equal(dataset.shifts[0]!.id, uuid(77))

  // daily routineMarks
  assert.equal(dataset.routineMarks.length, 1)
  assert.equal(dataset.routineMarks[0]!.id, uuid(80))

  assert.ok(log.some(e => e.code === 'integrity.folderAlreadyLinked'))
  assert.ok(log.some(e => e.code === 'integrity.taskAlreadyPlaced'))
  assert.ok(log.some(e => e.code === 'integrity.shiftDateTaken'))
  assert.ok(log.some(e => e.code === 'routines.dailyDuplicate'))
})

test('repairDataset breaks blockerRef cycles and wishFolders parent cycles deterministically', () => {
  const ds = makeBaseDataset()
  ds.projects.push(
    {
      id: uuid(81),
      title: 'P1',
      folderId: null,
      budgetGoalId: null,
      status: 'queued',
      startDate: null,
      priority: 2,
      blocker: null,
      blockerRef: { kind: 'projects', id: uuid(82) },
      deadline: null,
      measure: null,
      progressMode: 'none',
      order: 0,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
    {
      id: uuid(82),
      title: 'P2',
      folderId: null,
      budgetGoalId: null,
      status: 'queued',
      startDate: null,
      priority: 2,
      blocker: null,
      blockerRef: { kind: 'projects', id: uuid(81) },
      deadline: null,
      measure: null,
      progressMode: 'none',
      order: 1,
      schemaVersion: 1,
      createdAt: TS2,
      updatedAt: TS2,
    },
  )

  ds.wishFolders.push(
    {
      id: uuid(83),
      title: 'WF1',
      parentFolderId: uuid(84),
      measure: null,
      order: 0,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
    {
      id: uuid(84),
      title: 'WF2',
      parentFolderId: uuid(85),
      measure: null,
      order: 1,
      schemaVersion: 1,
      createdAt: TS2,
      updatedAt: TS2,
    },
    {
      id: uuid(85),
      title: 'WF3',
      parentFolderId: uuid(83),
      measure: null,
      order: 2,
      schemaVersion: 1,
      createdAt: TS3,
      updatedAt: TS3,
    },
  )

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)
  assert.deepEqual(dataset.projects.find(p => p.id === uuid(81))?.blockerRef, { kind: 'projects', id: uuid(82) })
  assert.equal(dataset.projects.find(p => p.id === uuid(82))?.blockerRef, null)
  assert.equal(dataset.wishFolders.find(f => f.id === uuid(85))?.parentFolderId, null)
  assert.ok(log.some(e => e.code === 'projects.blockerCycleError'))
  assert.ok(log.some(e => e.code === 'wishes.folderCycle'))
})

test('repairDataset detaches dangling mission links and breaks mission dependency cycles deterministically', () => {
  const ds = makeBaseDataset()
  const missingId = uuid(999)
  ds.projects.push(
    {
      id: uuid(101),
      title: 'Older Project',
      folderId: null,
      budgetGoalId: null,
      status: 'active',
      lifecycle: 'active',
      startDate: null,
      priority: 2,
      blocker: null,
      blockerRef: null,
      dependsOnProjectIds: [missingId],
      dependsOnStageIds: [uuid(103)],
      deadline: null,
      measure: null,
      progressMode: 'none',
      order: 0,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
    {
      id: uuid(102),
      title: 'Newer Project',
      folderId: null,
      budgetGoalId: null,
      status: 'queued',
      lifecycle: 'queued',
      startDate: null,
      priority: 2,
      blocker: null,
      blockerRef: null,
      dependsOnProjectIds: [uuid(101)],
      dependsOnStageIds: [missingId],
      deadline: null,
      measure: null,
      progressMode: 'none',
      order: 1,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS3,
    },
  )
  ds.stages.push({
    id: uuid(103),
    title: 'Seq Stage',
    projectId: uuid(102),
    number: 1,
    executionMode: 'sequential',
    dependsOnStageIds: [missingId],
    deadline: null,
    measure: null,
    progressMode: 'none',
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS2,
  })
  ds.tasks.push(
    {
      id: uuid(104),
      title: 'Step 1',
      projectId: uuid(102),
      stageId: uuid(103),
      isReady: true,
      energy: null,
      dependsOnTaskIds: [uuid(105)],
      blockedByWishId: missingId,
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
      createdAt: TS1,
      updatedAt: TS3,
    },
    {
      id: uuid(105),
      title: 'Step 2',
      projectId: uuid(102),
      stageId: uuid(103),
      isReady: false,
      energy: null,
      dependsOnTaskIds: [missingId],
      subtasks: [],
      state: 'open',
      readyState: 'waiting',
      defaultDurationMinutes: 30,
      completedAt: null,
      completionContext: null,
      completionHistory: [],
      deadline: null,
      measure: null,
      order: 1,
      schemaVersion: 1,
      createdAt: TS1,
      updatedAt: TS1,
    },
  )
  ds.wishes.push({
    id: uuid(106),
    title: 'Seasonal tool',
    wishFolderId: null,
    kind: 'purchase',
    urgency: 'flexible',
    currency: 'UAH',
    price: null,
    saved: null,
    deadline: null,
    tags: [],
    blockedByProjectId: null,
    blockedByStageId: missingId,
    unlocksProjectId: null,
    purchasedAt: null,
    measure: null,
    order: 0,
    schemaVersion: 1,
    createdAt: TS1,
    updatedAt: TS1,
  })

  const { dataset, log } = repairDataset(ds)
  validateDataset(dataset)

  // Dangling links detached
  assert.deepEqual(dataset.projects.find(p => p.id === uuid(101))?.dependsOnProjectIds, [])
  assert.deepEqual(dataset.stages[0]?.dependsOnStageIds, [])
  assert.deepEqual(dataset.tasks.find(t => t.id === uuid(105))?.dependsOnTaskIds, [])
  assert.equal(dataset.tasks.find(t => t.id === uuid(104))?.blockedByWishId, null)
  assert.equal(dataset.wishes[0]?.blockedByStageId, null)

  // Cycles broken deterministically: Newer Project -> Older Project broken (TS3 > TS1), Step 1 -> Step 2 broken
  assert.deepEqual(dataset.projects.find(p => p.id === uuid(102))?.dependsOnProjectIds, [])
  assert.deepEqual(dataset.tasks.find(t => t.id === uuid(104))?.dependsOnTaskIds, [])
  assert.ok(log.some(e => e.code === 'integrity.missingRef' && e.action === 'detached'))
  assert.ok(log.some(e => e.code === 'integrity.missionCycle' && e.action === 'detached'))
})

test('property-style: repairDataset always produces a dataset passing validateDataset and is deterministic', () => {
  // Deterministic PRNG (Mulberry32)
  let seed = 0x51a7b001
  const rand = () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let tVal = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    tVal = (tVal + Math.imul(tVal ^ (tVal >>> 7), 61 | tVal)) ^ tVal
    return ((tVal ^ (tVal >>> 14)) >>> 0) / 4294967296
  }
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!
  const timestamps = [TS1, TS2, TS3]
  const idPool = Array.from({ length: 12 }, (_, i) => uuid(500 + i))

  for (let trial = 0; trial < 60; trial++) {
    const raw = Object.fromEntries(tableNames.map(tName => [tName, []])) as unknown as Record<TableName, unknown[]>
    const settingsCount = Math.floor(rand() * 3)
    for (let i = 0; i < settingsCount; i++) {
      raw.settings.push({
        id: pick(idPool),
        singleton: 'app',
        plannerTimeZone: 'Europe/Kyiv',
        theme: pick(['dark', 'light', 'system']),
        currency: pick(['UAH', 'USD', 'EUR']),
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
        schemaVersion: 1,
      })
    }
    for (let i = 0; i < 4; i++) {
      raw.spheres.push({
        id: pick(idPool),
        name: `Sphere ${i}`,
        color: '#8FB89A',
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.folders.push({
        id: pick(idPool),
        title: `Folder ${i}`,
        color: '#7EA8BE',
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.projects.push({
        id: pick(idPool),
        title: `Project ${i}`,
        folderId: rand() < 0.7 ? pick(idPool) : null,
        budgetGoalId: rand() < 0.5 ? pick(idPool) : null,
        status: pick(['active', 'queued', 'scheduled', 'completed']),
        lifecycle: pick(['active', 'limited', 'queued', 'frozen', 'completed']),
        startDate: rand() < 0.5 ? '2026-12-01' : null,
        blockerRef: rand() < 0.6 ? { kind: pick(['goals', 'projects', 'tasks']), id: pick(idPool) } : null,
        dependsOnProjectIds: rand() < 0.5 ? [pick(idPool)] : [],
        dependsOnStageIds: rand() < 0.4 ? [pick(idPool)] : [],
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.stages.push({
        id: pick(idPool),
        title: `Stage ${i}`,
        projectId: pick(idPool),
        executionMode: pick(['parallel', 'sequential']),
        dependsOnStageIds: rand() < 0.5 ? [pick(idPool)] : [],
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      const completedAt = rand() < 0.4 ? TS2 : null
      raw.tasks.push({
        id: pick(idPool),
        title: `Task ${i}`,
        projectId: rand() < 0.7 ? pick(idPool) : null,
        stageId: rand() < 0.6 ? pick(idPool) : null,
        isReady: rand() < 0.5,
        dependsOnTaskIds: rand() < 0.5 ? [pick(idPool)] : [],
        blockedByWishId: rand() < 0.3 ? pick(idPool) : null,
        state: completedAt ? 'completed' : 'open',
        readyState: completedAt ? 'completed' : 'waiting',
        completedAt,
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.taskPlacements.push({
        id: pick(idPool),
        taskId: pick(idPool),
        activeTaskId: null,
        startInstant: TS1,
        endInstant: TS2,
        timeZone: 'Europe/Kyiv',
        durationMinutes: 60,
        date: '2026-12-01',
        endedAt: rand() < 0.3 ? TS2 : null,
        endReason: null,
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.goals.push({
        id: pick(idPool),
        title: `Goal ${i}`,
        sphereId: pick(idPool),
        folderId: rand() < 0.5 ? pick(idPool) : null,
        projectId: rand() < 0.4 ? pick(idPool) : null,
        finance: rand() < 0.3 ? { currentAmount: 100, targetAmount: 1000, currency: 'UAH' } : null,
        startDate: '2026-12-01',
        deadline: rand() < 0.3 ? '2026-11-01' : '2026-12-31',
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.shifts.push({
        id: pick(idPool),
        templateId: rand() < 0.5 ? pick(idPool) : null,
        startDate: pick(['2026-12-01', '2026-12-02']),
        startInstant: TS1,
        endInstant: TS2,
        timeZone: 'Europe/Kyiv',
        label: 'Shift',
        color: '#7EA8BE',
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.wishFolders.push({
        id: pick(idPool),
        title: `WF ${i}`,
        parentFolderId: rand() < 0.7 ? pick(idPool) : null,
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.wishes.push({
        id: pick(idPool),
        title: `Wish ${i}`,
        wishFolderId: rand() < 0.6 ? pick(idPool) : null,
        blockedByProjectId: rand() < 0.5 ? pick(idPool) : null,
        blockedByStageId: rand() < 0.4 ? pick(idPool) : null,
        unlocksProjectId: rand() < 0.5 ? pick(idPool) : null,
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.routines.push({
        id: pick(idPool),
        title: `Routine ${i}`,
        kind: pick(['daily', 'weekly']),
        weeklyTarget: rand() < 0.5 ? 3 : null,
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.routineMarks.push({
        id: pick(idPool),
        routineId: pick(idPool),
        date: pick(['2026-12-01', '2026-12-02']),
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
      raw.balanceEntries.push({
        id: pick(idPool),
        sphereId: pick(idPool),
        score: 5,
        assessedAt: TS1,
        localDate: '2026-12-01',
        timeZone: 'Europe/Kyiv',
        tenDescriptionSnapshot: '',
        sphereNameSnapshot: 'S',
        createdAt: pick(timestamps),
        updatedAt: pick(timestamps),
      })
    }

    const first = repairDataset(raw)
    const second = repairDataset(raw)
    assert.deepEqual(first.dataset, second.dataset)
    assert.deepEqual(first.log, second.log)
    validateDataset(first.dataset)
  }
})
