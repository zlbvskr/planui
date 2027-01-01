import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import type { GenerateContentResponse } from '@google/genai'
import { appendMessage, applyMemoryProposal } from '../data/assistant'
import type { AssistantMemoryRow } from '../data/assistant-schema'
import { PlannerCommands } from '../data/commands'
import { PlannerDatabase } from '../data/database'
import { StorageError } from '../data/errors'
import { readDataset } from '../data/repository'
import { TaskSchema } from '../domain/schemas'
import type { Dataset, TableName } from '../domain/types'
import { getLocale, setLocale } from '../i18n'
import { callGeminiWithRetry, runAssistantTurn } from './gemini'
import {
  applyPendingPlan,
  buildPendingPlanFromDataset,
  refreshPendingPlan,
  filterPendingPlanBySelection,
  formatPlanExecutionError,
  validatePendingPlanForDataset,
} from './plan-executor'
import {
  BASE_ASSISTANT_SYSTEM_PROMPT,
  DELETE_TOOL_NAMES,
  EDITABLE_DB_TABLES,
  READ_TOOL_NAMES,
  WRITE_TOOL_NAMES,
  executeReadTool,
  queryDatabaseRecords,
} from './tools'

const NOW = '2026-12-08T10:00:00.000000000Z'

const IDS = {
  sphereUsed: '11111111-1111-4111-8111-111111111111',
  sphereUnused: '22222222-2222-4222-8222-222222222222',
  folder: '33333333-3333-4333-8333-333333333333',
  project: '44444444-4444-4444-8444-444444444444',
  stage: '55555555-5555-4555-8555-555555555555',
  taskOpen: '66666666-6666-4666-8666-666666666666',
  taskDone: '77777777-7777-4777-8777-777777777777',
  event: '88888888-8888-4888-8888-888888888888',
  goal: '99999999-9999-4999-8999-999999999999',
  wish: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  routine: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  routineMark: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  shiftTpl: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  shift: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  balanceEntry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  placement: '12121212-1212-4121-8121-121212121212',
}

function makeDataset(): Dataset {
  return {
    settings: [],
    spheres: [
      {
        id: IDS.sphereUsed,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        name: 'Робота',
        color: '#5B46E5',
        tenDescription: 'Фокус',
        archivedAt: null,
        measure: null,
        order: 0,
      },
      {
        id: IDS.sphereUnused,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        name: 'Хобі',
        color: '#15803D',
        tenDescription: '',
        archivedAt: null,
        measure: null,
        order: 1,
      },
    ],
    balanceEntries: [
      {
        id: IDS.balanceEntry,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        sphereId: IDS.sphereUsed,
        score: 7,
        assessedAt: NOW,
        timeZone: 'Europe/Kyiv',
        localDate: '2026-12-08',
        tenDescriptionSnapshot: 'Фокус',
        sphereNameSnapshot: 'Робота',
      },
    ],
    goals: [
      {
        id: IDS.goal,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Запустити реліз',
        sphereId: IDS.sphereUsed,
        folderId: null,
        projectId: null,
        folderActiveOnly: false,
        finance: null,
        measure: null,
        deadline: '2026-12-30',
        startDate: '2026-12-01',
        completedAt: null,
        archivedAt: null,
        horizon: 'operational',
        order: 0,
      },
    ],
    folders: [
      {
        id: IDS.folder,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Продукт',
        color: '#5B46E5',
        deadline: null,
        measure: null,
        order: 0,
      },
    ],
    projects: [
      {
        id: IDS.project,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'PlanUI 2.0',
        folderId: IDS.folder,
        budgetGoalId: null,
        status: 'active',
        lifecycle: 'active',
        startDate: null,
        priority: 1,
        blocker: null,
        blockerRef: null,
        deadline: null,
        progressMode: 'tasks',
        measure: null,
        order: 0,
      },
    ],
    stages: [
      {
        id: IDS.stage,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Етап 1',
        projectId: IDS.project,
        number: 1,
        deadline: null,
        progressMode: 'tasks',
        measure: null,
        order: 0,
      },
    ],
    tasks: [
      {
        id: IDS.taskOpen,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Купити кабель',
        projectId: IDS.project,
        stageId: IDS.stage,
        isReady: true,
        state: 'open',
        readyState: 'ready',
        defaultDurationMinutes: 30,
        completedAt: null,
        completionContext: null,
        completionHistory: [],
        subtasks: [],
        deadline: null,
        measure: null,
        order: 0,
      },
      {
        id: IDS.taskDone,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Старе виконане завдання',
        projectId: null,
        stageId: null,
        isReady: false,
        state: 'completed',
        readyState: 'completed',
        defaultDurationMinutes: 30,
        completedAt: NOW,
        completionContext: { projectName: null, stageName: null, folderName: null },
        completionHistory: [],
        subtasks: [],
        deadline: null,
        measure: null,
        order: 1,
      },
    ],
    taskPlacements: [
      {
        id: IDS.placement,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        taskId: IDS.taskOpen,
        date: '2026-12-08',
        startInstant: '2026-12-08T08:00:00.000000000Z',
        endInstant: '2026-12-08T08:30:00.000000000Z',
        timeZone: 'Europe/Kyiv',
        durationMinutes: 30,
        activeTaskId: IDS.taskOpen,
        endedAt: null,
        endReason: null,
      },
    ],
    shiftTemplates: [
      {
        id: IDS.shiftTpl,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        label: 'Нічна',
        startTime: '20:00',
        endTime: '08:00',
        endDayOffset: 1,
        color: '#B45309',
        order: 0,
      },
    ],
    shifts: [
      {
        id: IDS.shift,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        templateId: IDS.shiftTpl,
        startDate: '2026-12-08',
        startInstant: '2026-12-08T18:00:00.000000000Z',
        endInstant: '2026-12-09T06:00:00.000000000Z',
        timeZone: 'Europe/Kyiv',
        label: 'Нічна',
        color: '#B45309',
        measure: null,
        order: 0,
      },
    ],
    events: [
      {
        id: IDS.event,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Огляд у стоматолога',
        date: '2026-12-10',
        timeZone: 'Europe/Kyiv',
        color: '#15803D',
        recurrence: null,
        timing: { kind: 'allDay' },
        measure: null,
        order: 0,
      },
    ],
    wishFolders: [],
    wishes: [
      {
        id: IDS.wish,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Монітор 4K',
        wishFolderId: null,
        kind: 'purchase',
        urgency: 'timely',
        currency: 'UAH',
        price: null,
        saved: null,
        deadline: null,
        tags: [],
        blockedByProjectId: null,
        unlocksProjectId: null,
        purchasedAt: null,
        measure: null,
        order: 0,
      },
    ],
    routines: [
      {
        id: IDS.routine,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        title: 'Ранкова зарядка',
        kind: 'daily',
        weeklyTarget: null,
      },
    ],
    routineMarks: [
      {
        id: IDS.routineMark,
        createdAt: NOW,
        updatedAt: NOW,
        schemaVersion: 1,
        routineId: IDS.routine,
        date: '2026-12-08',
      },
    ],
    learningTracks: [],
    learningLevels: [],
    learningTopics: [],
  }
}

test('queryDatabaseRecords filters events, routines, and shifts with exact IDs', () => {
  const ds = makeDataset()
  const eventsRes = queryDatabaseRecords(ds, { table: 'events', query: 'стоматолога' })
  assert.equal(eventsRes.count, 1)
  assert.equal((eventsRes.records as Array<{ id: string }>)[0]!.id, IDS.event)

  const routinesRes = queryDatabaseRecords(ds, { table: 'routines' })
  assert.equal(routinesRes.count, 1)
  assert.equal((routinesRes.records as Array<{ id: string }>)[0]!.id, IDS.routine)

  const shiftsRes = queryDatabaseRecords(ds, { table: 'shifts', query: '2026-12-08' })
  assert.equal(shiftsRes.count, 1)
  assert.equal((shiftsRes.records as Array<{ startDate: string }>)[0]!.startDate, '2026-12-08')
})

test('every delete tool is registered as a write tool requiring permission', () => {
  for (const name of DELETE_TOOL_NAMES) {
    assert.equal(WRITE_TOOL_NAMES.has(name), true, `${name} must be in WRITE_TOOL_NAMES`)
  }
})

test('buildPendingPlanFromDataset stages edits and deletes with accurate counts and details', () => {
  const ds = makeDataset()
  const plan = buildPendingPlanFromDataset(
    ds,
    [
      { name: 'editEvent', args: { id: IDS.event, changes: { title: 'Стоматолог о 11:00', date: '2026-12-11' } } },
      { name: 'deleteTask', args: { id: IDS.taskDone } },
      { name: 'deleteRoutine', args: { id: IDS.routine } },
      { name: 'eraseShifts', args: { dates: ['2026-12-08'] } },
    ],
    {},
    'uk',
    'Europe/Kyiv',
  )

  assert.deepEqual(plan.validationErrors, [])
  assert.equal(plan.hasDeletes, true)
  assert.equal(plan.editCount, 1)
  assert.equal(plan.deleteCount, 3)
  assert.equal(plan.items[0]!.kind, 'edit')
  assert.match(plan.items[0]!.detail ?? '', /Стоматолог о 11:00/)
  assert.equal(plan.items[1]!.kind, 'delete')
  assert.match(plan.items[1]!.detail ?? '', /історію виконань/i)
  assert.equal(plan.items[2]!.kind, 'delete')
  assert.equal(plan.items[3]!.kind, 'delete')
})

test('buildPendingPlanFromDataset allows deleting a used sphere with explicit cascade detail', () => {
  const ds = makeDataset()
  const usedPlan = buildPendingPlanFromDataset(
    ds,
    [{ name: 'deleteSphere', args: { id: IDS.sphereUsed, force: true } }],
    {},
    'uk',
    'Europe/Kyiv',
  )
  assert.deepEqual(usedPlan.validationErrors, [])
  assert.equal(usedPlan.hasDeletes, true)
  assert.match(usedPlan.items[0]!.detail ?? '', /цілей — 1/)
  assert.match(usedPlan.items[0]!.detail ?? '', /оцінок балансу — 1/)

  const unusedErrors = validatePendingPlanForDataset(
    ds,
    [{ name: 'deleteSphere', args: { id: IDS.sphereUnused } }],
    'en',
    'Europe/Kyiv',
  )
  assert.deepEqual(unusedErrors, [])
})

test('deleteDatabaseRecords and editDatabaseRecord expand into individual selectable permission items across all tables', () => {
  const ds = makeDataset()
  const plan = buildPendingPlanFromDataset(
    ds,
    [
      { name: 'deleteDatabaseRecords', args: { table: 'tasks', ids: [IDS.taskOpen, IDS.taskDone] } },
      { name: 'deleteDatabaseRecords', args: { table: 'balanceEntries', id: IDS.balanceEntry } },
      { name: 'deleteDatabaseRecords', args: { table: 'routineMarks', ids: [IDS.routineMark] } },
      { name: 'deleteDatabaseRecords', args: { table: 'taskPlacements', ids: [IDS.placement] } },
      { name: 'deleteDatabaseRecords', args: { table: 'shifts', ids: [IDS.shift] } },
      { name: 'editDatabaseRecord', args: { table: 'events', id: IDS.event, changes: { title: 'Оновлений стоматолог' } } },
    ],
    {},
    'uk',
    'Europe/Kyiv',
  )

  assert.deepEqual(plan.validationErrors, [])
  assert.equal(plan.deleteCount, 6)
  assert.equal(plan.editCount, 1)
  assert.equal(plan.writes.length, 7)
  assert.equal(plan.writes[0]!.name, 'deleteTask')
  assert.equal(plan.writes[1]!.name, 'deleteTask')
  assert.equal(plan.writes[2]!.name, 'deleteBalanceEntry')
  assert.equal(plan.writes[3]!.name, 'deleteRoutineMark')
  assert.equal(plan.writes[4]!.name, 'deletePlacement')
  assert.equal(plan.writes[5]!.name, 'deleteShift')
  assert.equal(plan.writes[6]!.name, 'editEvent')
})

test('filterPendingPlanBySelection retains only user-approved operations and recomputes destructive state', () => {
  const ds = makeDataset()
  const plan = buildPendingPlanFromDataset(
    ds,
    [
      { name: 'editEvent', args: { id: IDS.event, changes: { title: 'Оновлена подія' } } },
      { name: 'deleteWish', args: { id: IDS.wish } },
    ],
    { add: ['Не ставити зустрічі після 19:00'] },
    'uk',
    'Europe/Kyiv',
  )

  assert.equal(plan.hasDeletes, true)
  assert.equal(plan.items.length, 3)

  // User unchecks the deleteWish operation and approves only editEvent + memory note
  const approvedKeys = new Set([plan.items[0]!.key, plan.items[2]!.key])
  const filtered = filterPendingPlanBySelection(plan, approvedKeys)

  assert.equal(filtered.hasDeletes, false)
  assert.equal(filtered.deleteCount, 0)
  assert.equal(filtered.editCount, 1)
  assert.equal(filtered.memoryCount, 1)
  assert.equal(filtered.writes.length, 1)
  assert.equal(filtered.writes[0]!.name, 'editEvent')
  assert.deepEqual(filtered.memory.add, ['Не ставити зустрічі після 19:00'])
})

test('validatePendingPlanForDataset accepts both nested changes and flat edit fields', () => {
  const ds = makeDataset()
  const flatErrors = validatePendingPlanForDataset(
    ds,
    [{ name: 'editEvent', args: { id: IDS.event, title: 'Новий заголовок' } }],
    'uk',
    'Europe/Kyiv',
  )
  assert.deepEqual(flatErrors, [])

  const missingErrors = validatePendingPlanForDataset(
    ds,
    [{ name: 'editEvent', args: { id: IDS.event } }],
    'uk',
    'Europe/Kyiv',
  )
  assert.equal(missingErrors.length, 1)
})

test('validatePendingPlanForDataset auto-infers projectId from stageId and sanitizes empty optional strings', () => {
  const ds = makeDataset()
  const writes = [
    { name: 'createProject', args: { title: 'Перехід у СА', lifecycle: null, progressMode: '', saveAs: 'saProj' } },
    {
      name: 'createStage',
      args: {
        title: 'Підпроєкт 2: Базовий стек',
        projectId: '$saProj',
        number: 0,
        executionMode: null,
        dependsOnStageIds: null,
        saveAs: 'sub2',
      },
    },
    {
      name: 'createTask',
      args: {
        title: 'UML: Sequence, State Machine, Class/ER Diagram',
        stageId: '$sub2', // intentionally omitted projectId
        context: 'pc',
        stepSize: 'deep',
        waitingOn: '   ', // whitespace-only optional string
        deadline: '', // empty string optional date
        dependsOnTaskIds: null,
        subtasks: null,
        isReady: null,
        saveAs: 't1',
      },
    },
    {
      name: 'createTask',
      args: {
        title: 'Рев’ю наприкінці 3-го місяця',
        stageId: IDS.stage, // existing DB stage without projectId
        dependsOnTaskIds: ['$t1', '$t1', ''],
        subtasks: [{ title: 'Зібрати нотатки' }],
      },
    },
    {
      name: 'createWish',
      args: {
        title: 'Книга по SA',
        price: { amount: 1200, currency: 'uah' },
      },
    },
    {
      name: 'createEvent',
      args: {
        title: 'Технічна співбесіда',
        date: '2026-12-15',
      },
    },
  ]
  const errors = validatePendingPlanForDataset(ds, writes, 'uk', 'Europe/Kyiv')
  assert.deepEqual(errors, [])

  const plan = buildPendingPlanFromDataset(ds, writes, {}, 'uk', 'Europe/Kyiv')
  assert.deepEqual(plan.validationErrors, [])
  assert.doesNotMatch(plan.items[2]!.detail ?? '', /Зовнішня умова/)
  const depDetail = plan.items[3]!.detail ?? ''
  assert.equal(depDetail.split('UML: Sequence, State Machine, Class/ER Diagram').length - 1, 1)
})

test('validatePendingPlanForDataset catches full-schema cross-field rules and cycles with exact step and reason', () => {
  const prevLocale = getLocale()
  setLocale('uk', { persistCache: false })
  try {
    const ds = makeDataset()

    // Goal with deadline earlier than startDate
    const goalErrors = validatePendingPlanForDataset(
      ds,
      [
        {
          name: 'createGoal',
          args: {
            title: 'Отримати офер',
            sphereId: IDS.sphereUsed,
            startDate: '2026-12-20',
            deadline: '2026-12-10',
          },
        },
      ],
      'uk',
      'Europe/Kyiv',
    )
    assert.equal(goalErrors.length, 1)
    assert.match(goalErrors[0]!, /Крок 1/)
    assert.match(goalErrors[0]!, /Отримати офер/)
    assert.match(goalErrors[0]!, /Дедлайн раніше початку/)

    // Dependency cycle across tasks
    const cycleErrors = validatePendingPlanForDataset(
      ds,
      [
        { name: 'createTask', args: { title: 'Крок А', saveAs: 'a' } },
        { name: 'createTask', args: { title: 'Крок Б', dependsOnTaskIds: ['$a'], saveAs: 'b' } },
        { name: 'editTask', args: { id: '$a', changes: { dependsOnTaskIds: ['$b'] } } },
      ],
      'uk',
      'Europe/Kyiv',
    )
    assert.equal(cycleErrors.length, 1)
    assert.match(cycleErrors[0]!, /Цикліч|цикл/i)

    // Task assigned to stage from another project
    const mismatchErrors = validatePendingPlanForDataset(
      ds,
      [
        { name: 'createProject', args: { title: 'Інший проєкт', saveAs: 'otherProj' } },
        { name: 'createTask', args: { title: 'Помилкове завдання', projectId: '$otherProj', stageId: IDS.stage } },
      ],
      'uk',
      'Europe/Kyiv',
    )
    assert.equal(mismatchErrors.length, 1)
    assert.match(mismatchErrors[0]!, /Крок 2/)
    assert.match(mismatchErrors[0]!, /Помилкове завдання/)
  } finally {
    setLocale(prevLocale, { persistCache: false })
  }
})

test('formatPlanExecutionError unwraps StorageError wrapping ZodError to expose exact field and refine message', () => {
  const prevLocale = getLocale()
  setLocale('uk', { persistCache: false })
  try {
    const parsed = TaskSchema.safeParse({
      id: IDS.taskOpen,
      createdAt: NOW,
      updatedAt: NOW,
      schemaVersion: 1,
      title: 'Задача без проєкту',
      projectId: null,
      stageId: IDS.stage,
      isReady: true,
      state: 'open',
      readyState: 'ready',
      defaultDurationMinutes: 30,
      completedAt: null,
      completionContext: null,
      completionHistory: [],
      subtasks: [],
      deadline: null,
      measure: null,
      order: 0,
    })
    assert.equal(parsed.success, false)
    const wrapped = new StorageError('validation', 'Перевірте введені значення.', parsed.error)
    const formatted = formatPlanExecutionError(wrapped, { index: 13, label: 'Рев’ю наприкінці 3-го місяця' }, 'uk')
    assert.match(formatted, /Крок 14/)
    assert.match(formatted, /Рев’ю наприкінці 3-го місяця/)
    assert.match(formatted, /Етап потребує проєкту/)
    assert.doesNotMatch(formatted, /^Перевірте введені значення\.$/)
  } finally {
    setLocale(prevLocale, { persistCache: false })
  }
})

test('forgetting a note requires its complete text and removes only approved, unchanged IDs', async () => {
  const notes = [
    { id: 'a', text: 'Чай' },
    { id: 'b', text: 'Чай без цукру' },
    { id: 'c', text: 'Чай' },
  ]
  const removed: string[] = []
  const db = {
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn(),
    assistantMemory: {
      where: () => ({ equals: () => ({ toArray: async () => notes }) }),
      bulkDelete: async (ids: string[]) => removed.push(...ids),
    },
  } as unknown as PlannerDatabase
  const partial = buildPendingPlanFromDataset(makeDataset(), [], { remove: ['цукру'] }, 'uk', 'UTC', notes)
  assert.equal(partial.items.length, 0)
  assert.equal(partial.validationErrors.length, 1)
  const plan = buildPendingPlanFromDataset(makeDataset(), [], { remove: ['чай'] }, 'uk', 'UTC', notes)
  assert.equal(plan.hasDeletes, true)
  assert.equal(plan.deleteCount, 2)
  assert.deepEqual(plan.memory.remove.map(n => n.id), ['a', 'c'])
  const approved = filterPendingPlanBySelection(plan, new Set([plan.items[1]!.key]))
  assert.equal(approved.deleteCount, 1)
  assert.equal(filterPendingPlanBySelection(plan, new Set()).hasDeletes, false)
  await applyMemoryProposal(db, approved.memory)
  assert.deepEqual(removed, ['c'])
  notes[2]!.text = 'Кава'
  await assert.rejects(applyMemoryProposal(db, plan.memory), { code: 'conflict' })
  assert.deepEqual(removed, ['c'])
})

function memoryPlanFixture() {
  const ds = makeDataset()
  const original: AssistantMemoryRow = {
    id: 'original', kind: 'note', source: 'user', text: 'Кава', createdAt: NOW, updatedAt: NOW, schemaVersion: 1,
  }
  let notes = new Map([[original.id, original]])
  const db = {
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn(),
    entity: (table: TableName) => ({
      toArray: async () => [...ds[table]],
      get: async (id: string) => ds[table].find(item => item.id === id),
      put: async (row: Dataset['tasks'][number]) => { ds.tasks[0] = row },
    }),
    assistantMemory: {
      where: () => ({ equals: () => ({ toArray: async () => [...notes.values()] }) }),
      get: async (id: string) => notes.get(id),
      put: async (row: AssistantMemoryRow) => notes.set(row.id, row),
      add: async (row: AssistantMemoryRow) => notes.set(row.id, row),
      delete: async (id: string) => notes.delete(id),
      bulkDelete: async (ids: string[]) => ids.forEach(id => notes.delete(id)),
    },
  } as unknown as PlannerDatabase
  const commands = {
    editTask: async (_id: string, changes: { title: string }) => { ds.tasks[0] = { ...ds.tasks[0]!, ...changes } },
    runAtomic: async (fn: () => Promise<unknown>) => {
      const initialNotes = new Map(notes)
      const initialTasks = [...ds.tasks]
      try { return await fn() } catch (error) {
        notes = initialNotes
        ds.tasks = initialTasks
        throw error
      }
    },
  } as unknown as PlannerCommands
  return { db, commands, ds, original, notes: () => [...notes.values()] }
}

test('memory-only undo restores original IDs and metadata without changing unrelated notes', async () => {
  const { db, commands, ds, original, notes } = memoryPlanFixture()
  const plan = buildPendingPlanFromDataset(ds, [], { remove: ['Кава'], add: ['Чай'] }, 'uk', 'UTC', notes())
  const undos: (() => Promise<void>)[] = []
  const result = await applyPendingPlan({ db, commands, plan, onShowUndo: toast => undos.push(toast.onUndo) })
  assert.equal(result.ok, true)
  assert.deepEqual(notes().map(row => row.text), ['Чай'])
  const unrelated = { ...original, id: 'other', text: 'Вода' }
  await db.assistantMemory.add(unrelated)
  await undos[0]!()
  assert.deepEqual(notes(), [unrelated, original])
})

test('a failed undo notification leaves the approved plan applied once', async t => {
  const { db, commands, ds } = memoryPlanFixture()
  const plan = buildPendingPlanFromDataset(ds, [
    { name: 'editTask', args: { id: ds.tasks[0]!.id, changes: { title: 'Готово' } } },
  ], {}, 'uk')
  const warn = t.mock.method(console, 'warn', () => {})
  const result = await applyPendingPlan({
    db, commands, plan,
    onShowUndo: () => { throw new Error('Notification unavailable') },
  })
  assert.equal(warn.mock.callCount(), 1)
  assert.equal(result.ok, true)
  assert.equal(result.appliedWrites, 1)
  assert.deepEqual(result.errors, [])
  assert.equal(ds.tasks[0]!.title, 'Готово')
})

test('approval rejects a stale title atomically, while unchecked edits do not block other tasks', async () => {
  const { db, commands, ds } = memoryPlanFixture()
  const plan = buildPendingPlanFromDataset(ds, ds.tasks.slice(0, 2).map(task => ({
    name: 'editTask', args: { id: task.id, changes: { title: 'approved' } },
  })), {}, 'en')
  const original = ds.tasks[0]!.title
  ds.tasks[1] = { ...ds.tasks[1]!, title: 'changed elsewhere' }
  const apply = (proposed: typeof plan) => applyPendingPlan({ db, commands, plan: proposed, locale: 'en', onShowUndo: () => {} })
  const result = await apply(plan)
  assert.equal(result.ok, false)
  assert.match(result.errors.join(' '), /changed after the preview/)
  assert.equal(result.stalePreview, true)
  const refreshed = await refreshPendingPlan(db, plan, 'en', 'UTC')
  assert.match(refreshed.items[1]!.label, /changed elsewhere/)
  assert.equal(ds.tasks[0]!.title, original)
  const selected = filterPendingPlanBySelection(plan, new Set([plan.items[0]!.key]))
  assert.equal((await apply(selected)).ok, true)
  assert.equal(ds.tasks[0]!.title, 'approved')
  assert.equal(ds.tasks[1]!.title, 'changed elsewhere')
})

test('deleting a routine cannot silently remove marks added since approval', async () => {
  const { db, commands, ds } = memoryPlanFixture()
  const plan = buildPendingPlanFromDataset(ds, [{ name: 'deleteRoutine', args: { id: IDS.routine } }], {}, 'en')
  ds.routineMarks.push({ ...ds.routineMarks[0]!, id: crypto.randomUUID() })
  const result = await applyPendingPlan({ db, commands, plan, locale: 'en' })
  assert.equal(result.ok, false)
  assert.match(result.errors.join(' '), /changed after the preview/)
})

test('mixed undo is atomic and does not overwrite newer task or note edits', async () => {
  const { db, commands, ds, original, notes } = memoryPlanFixture()
  const task = ds.tasks[0]!
  const plan = buildPendingPlanFromDataset(ds, [
    { name: 'editTask', args: { id: task.id, changes: { title: 'Готово' } } },
  ], { remove: ['Кава'] }, 'uk', 'UTC', notes())
  const undos: (() => Promise<void>)[] = []
  const result = await applyPendingPlan({ db, commands, plan, onShowUndo: toast => undos.push(toast.onUndo) })
  assert.equal(result.ok, true)
  const changed = ds.tasks[0]!
  assert.equal(changed.title, 'Готово')
  assert.deepEqual(notes(), [])
  ds.tasks[0] = { ...changed, title: 'Нова правка' }
  await assert.rejects(undos[0]!(), { code: 'conflict' })
  assert.deepEqual(notes(), [])
  ds.tasks[0] = changed
  await db.assistantMemory.put({ ...original, text: 'Кава лише до 12:00' })
  await assert.rejects(undos[0]!(), { code: 'conflict' })
  assert.deepEqual(ds.tasks[0], changed)
  await db.assistantMemory.delete(original.id)
  await undos[0]!()
  assert.deepEqual(ds.tasks[0], task)
  assert.deepEqual(notes(), [original])
})

test('late replies do not save messages to a deleted thread', async () => {
  let saved = false
  const db = {
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn(),
    assistantThreads: { get: async () => undefined },
    assistantMessages: { add: async () => { saved = true } },
  } as unknown as PlannerDatabase
  await assert.rejects(appendMessage(db, { threadId: 'deleted', role: 'assistant', text: 'Reply' }), { code: 'conflict' })
  assert.equal(saved, false)
})

test('a stalled model request times out even when the transport ignores cancellation', async () => {
  const controller = new AbortController()
  let transport: AbortSignal | undefined
  const request = callGeminiWithRetry({ model: 'test', contents: [] }, 'test-key', {
    signal: controller.signal,
    timeoutMs: 10,
    generateContent: params => {
      transport = params.config?.abortSignal
      return new Promise(() => {})
    },
  })
  await assert.rejects(request, { code: 'timeout' })
  assert.equal(transport?.aborted, true)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})

test('stopping during retry backoff prevents the second request and releases listeners', async () => {
  const controller = new AbortController()
  let attempts = 0
  const request = callGeminiWithRetry({ model: 'test', contents: [] }, 'test-key', {
    signal: controller.signal,
    generateContent: async () => {
      attempts += 1
      throw { status: 429 }
    },
    sleep: async () => { controller.abort() },
  })
  await assert.rejects(request, { code: 'cancelled' })
  assert.equal(attempts, 1)
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
})

test('runAssistantTurn automatically feeds validation errors back to Gemini and returns the self-repaired plan', async () => {
  const prevLocale = getLocale()
  setLocale('uk', { persistCache: false })
  try {
    const ds = makeDataset()
    const emptyQuery = {
      filter: () => emptyQuery,
      reverse: () => emptyQuery,
      limit: () => emptyQuery,
      sortBy: async () => [],
      first: async () => undefined,
      toArray: async () => [],
    }
    const fakeDb = {
      domainTables: [],
      entity: (table: TableName) => ({
        toArray: async () => ds[table],
        count: async () => ds[table].length,
        get: async () => undefined,
        bulkGet: async () => [],
        toCollection: () => emptyQuery,
        filter: () => emptyQuery,
        orderBy: () => emptyQuery,
        where: () => ({
          between: () => emptyQuery,
          equals: () => emptyQuery,
          anyOf: () => emptyQuery,
          above: () => emptyQuery,
          below: () => emptyQuery,
          belowOrEqual: () => emptyQuery,
          aboveOrEqual: () => emptyQuery,
        }),
      }),
      transaction: async (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn(),
      assistantThreads: { get: async () => undefined },
      assistantMemory: {
        get: async () => undefined,
        toArray: async () => [],
        where: () => ({ equals: () => ({ toArray: async () => [] }) }),
      },
      assistantMessages: {
        where: () => ({
          equals: () => ({
            toArray: async () => [],
          }),
        }),
      },
    } as unknown as PlannerDatabase

    let callCount = 0
    let secondCallContentsText = ''

    const result = await runAssistantTurn({
      db: fakeDb,
      threadId: 'thread-1',
      userText: 'Створи ціль на грудень',
      apiKey: 'test-key',
      today: '2026-12-08',
      timeZone: 'Europe/Kyiv',
      locale: 'uk',
      isOnline: () => true,
      generateContent: async params => {
        callCount += 1
        if (callCount === 1) {
          // Invalid plan: deadline is earlier than startDate
          return {
            text: 'Пропоную створити ціль.',
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    {
                      functionCall: {
                        id: 'fc-1',
                        name: 'createGoal',
                        args: {
                          title: 'Отримати офер SA',
                          sphereId: IDS.sphereUsed,
                          startDate: '2026-12-20',
                          deadline: '2026-12-05',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          } as unknown as GenerateContentResponse
        }

        secondCallContentsText = JSON.stringify(params.contents)
        // Repaired plan: deadline >= startDate
        return {
          text: 'Підготував виправлений план цілі.',
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    functionCall: {
                      id: 'fc-2',
                      name: 'createGoal',
                      args: {
                        title: 'Отримати офер SA',
                        sphereId: IDS.sphereUsed,
                        startDate: '2026-12-08',
                        deadline: '2026-12-28',
                      },
                    },
                  },
                ],
              },
            },
          ],
        } as unknown as GenerateContentResponse
      },
    })

    assert.equal(callCount, 2, 'Should trigger 1 automatic self-repair round')
    assert.match(secondCallContentsText, /rejectedValidation/)
    assert.match(secondCallContentsText, /Дедлайн раніше початку/)
    assert.ok(result.pendingPlan)
    assert.deepEqual(result.pendingPlan.validationErrors, [])
    assert.equal(result.pendingPlan.writes.length, 1)
    assert.equal(result.pendingPlan.writes[0]!.args.deadline, '2026-12-28')
  } finally {
    setLocale(prevLocale, { persistCache: false })
  }
})

test('assessBalance preserves existing tenDescription when description is omitted and surfaces comment/10/10 details', async () => {
  const ds = makeDataset()
  const sphere = ds.spheres[0]!
  assert.equal(sphere.tenDescription, 'Фокус')

  const planWithoutDesc = buildPendingPlanFromDataset(ds, [
    { name: 'assessBalance', args: { sphereId: sphere.id, score: 8, comment: 'Гарний тиждень' } },
  ], { add: [], remove: [] }, 'uk', 'Europe/Kyiv', [])
  assert.deepEqual(planWithoutDesc.validationErrors, [])
  assert.equal(planWithoutDesc.items[0]?.detail, 'Гарний тиждень')

  const calls: Array<{ sphereId: string; score: number; description: string; comment?: string }> = []
  const db = {
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn(),
    entity: (table: TableName) => ({
      toArray: async () => [...ds[table]],
      get: async (id: string) => ds[table].find(item => item.id === id),
    }),
    assistantMemory: {
      where: () => ({ equals: () => ({ toArray: async () => [] }) }),
    },
  } as unknown as PlannerDatabase
  const commands = {
    db,
    runAtomic: async (fn: () => Promise<unknown>) => fn(),
    assessBalance: async (sphereId: string, score: number, description: string, comment?: string) => {
      calls.push({ sphereId, score, description, comment })
    },
  } as unknown as PlannerCommands

  const applied = await applyPendingPlan({ db, commands, plan: planWithoutDesc, locale: 'uk' })
  assert.equal(applied.ok, true)
  assert.deepEqual(calls, [{ sphereId: sphere.id, score: 8, description: 'Фокус', comment: 'Гарний тиждень' }])

  const planWithNewDesc = buildPendingPlanFromDataset(ds, [
    { name: 'assessBalance', args: { sphereId: sphere.id, score: 9, comment: 'Стабільний прогрес', description: 'Спокійна робота без авралів' } },
  ], { add: [], remove: [] }, 'uk', 'Europe/Kyiv', [])
  assert.deepEqual(planWithNewDesc.validationErrors, [])
  assert.equal(planWithNewDesc.items[0]?.detail, 'Стабільний прогрес · 10/10: Спокійна робота без авралів')
})

test('queryDatabaseRecords includes sphereId for folders', () => {
  const ds = makeDataset()
  ds.folders[0] = { ...ds.folders[0]!, sphereId: IDS.sphereUsed }
  const res = queryDatabaseRecords(ds, { table: 'folders' })
  const records = res.records as Array<Record<string, unknown>>
  assert.equal(records.length, 1)
  assert.equal(records[0]?.sphereId, IDS.sphereUsed)
})

test('createShiftTemplate accepts dayMark templates without explicit times', async () => {
  const ds = makeDataset()
  const plan = buildPendingPlanFromDataset(
    ds,
    [{ name: 'createShiftTemplate', args: { label: 'Відпустка', kind: 'dayMark', color: '#C4B48A' } }],
    {},
    'uk',
    'Europe/Kyiv',
  )
  assert.deepEqual(plan.validationErrors, [])
  assert.equal(plan.writes.length, 1)
  assert.equal(plan.writes[0]?.args.kind, 'dayMark')

  const created: Array<{ table: string; input: Record<string, unknown> }> = []
  const db = {
    transaction: (_mode: string, _tables: unknown, fn: () => Promise<unknown>) => fn(),
    entity: (table: TableName) => ({
      toArray: async () => [...ds[table]],
      get: async (id: string) => ds[table].find(item => item.id === id),
    }),
    assistantMemory: {
      where: () => ({ equals: () => ({ toArray: async () => [] }) }),
    },
  } as unknown as PlannerDatabase
  const commands = {
    db,
    runAtomic: async (fn: () => Promise<unknown>) => fn(),
    create: async (table: string, input: Record<string, unknown>) => {
      created.push({ table, input })
      return { id: 'created-daymark-id' }
    },
  } as unknown as PlannerCommands

  const applied = await applyPendingPlan({ db, commands, plan, locale: 'uk' })
  assert.equal(applied.ok, true)
  assert.equal(created.length, 1)
  assert.equal(created[0]?.table, 'shiftTemplates')
  assert.equal(created[0]?.input.kind, 'dayMark')
  assert.equal(created[0]?.input.startTime, '00:00')
  assert.equal(created[0]?.input.endTime, '23:59')
  assert.equal(created[0]?.input.endDayOffset, 0)
})

test('assistant system prompt and tool registries include full Learning Portal support', () => {
  assert.match(BASE_ASSISTANT_SYSTEM_PROMPT, /18 таблиць/)
  assert.match(BASE_ASSISTANT_SYSTEM_PROMPT, /learningTracks/)
  assert.match(BASE_ASSISTANT_SYSTEM_PROMPT, /learningLevels/)
  assert.match(BASE_ASSISTANT_SYSTEM_PROMPT, /learningTopics/)
  assert.match(BASE_ASSISTANT_SYSTEM_PROMPT, /readLearningPortal/)
  assert.match(BASE_ASSISTANT_SYSTEM_PROMPT, /НЕ створюй задачі у Дні/)

  assert.equal(READ_TOOL_NAMES.has('readLearningPortal'), true)
  for (const name of ['deleteLearningTrack', 'deleteLearningLevel', 'deleteLearningTopic']) {
    assert.equal(DELETE_TOOL_NAMES.has(name), true)
    assert.equal(WRITE_TOOL_NAMES.has(name), true)
  }
  for (const table of ['learningTracks', 'learningLevels', 'learningTopics'] as const) {
    assert.equal((EDITABLE_DB_TABLES as readonly string[]).includes(table), true)
  }
})

test('assistant creates, reads, edits, appends items, completes, undoes, and cascades deletes for Learning Portal', async t => {
  const db = new PlannerDatabase('assistant-learning-' + crypto.randomUUID())
  t.after(() => db.delete())
  const commands = new PlannerCommands(db)
  await commands.initialize('Europe/Kyiv')

  const spheres = await db.entity('spheres').toArray()
  const folders = await db.entity('folders').toArray()
  const folder = folders[0]!
  const sphere = spheres.find(s => s.id === folder.sphereId) ?? spheres[0]!
  const goal = await commands.create('goals', {
    title: 'Впевнена англійська',
    sphereId: sphere.id,
    folderId: null,
    projectId: null,
    folderActiveOnly: false,
    finance: null,
    measure: null,
    startDate: '2026-12-01',
    deadline: null,
    completedAt: null,
    archivedAt: null,
    order: 0,
  })
  const routine = await commands.create('routines', {
    title: 'Англійська практика',
    kind: 'daily',
    weeklyTarget: null,
  })

  // 1. Multi-step $alias course creation with auto-inferred trackId on topic
  const initialDs = await readDataset(db)
  const createPlan = buildPendingPlanFromDataset(
    initialDs,
    [
      {
        name: 'createLearningTrack',
        args: {
          saveAs: 'eng',
          title: 'English B2',
          folderId: folder.id,
          goalId: goal.id,
          routineId: routine.id,
          profile: {
            goal: 'Work fluency',
            currentLevel: 'A2',
            preferredFormats: ['video', 'practiceFirst'],
            methodologySummary: 'Short active recall sessions',
          },
        },
      },
      {
        name: 'createLearningLevel',
        args: {
          saveAs: 'lv1',
          trackId: '$eng',
          code: 'A1–A2',
          title: 'Foundation',
          outcome: 'Speak clearly about daily topics',
        },
      },
      {
        name: 'createLearningTopic',
        args: {
          levelId: '$lv1',
          title: 'Present Simple vs Continuous',
          estimatedMinutes: 25,
          theoryResources: [{ title: 'Visual guide', kind: 'interactive', searchQuery: 'present simple vs continuous interactive' }],
          practiceItems: [{ title: '3-sentence contrast', kind: 'recall', instructions: 'Compare routine vs right now' }],
          quiz: {
            passScorePercent: 80,
            questions: [{ prompt: 'Right now I ___ coding.', options: ['am', 'do'], correctIndex: 0 }],
          },
        },
      },
      {
        name: 'createLearningLevel',
        args: {
          trackId: '$eng',
          code: 'B1',
          title: 'Confidence',
        },
      },
    ],
    {},
    'uk',
    'Europe/Kyiv',
  )
  assert.deepEqual(createPlan.validationErrors, [])
  assert.equal(createPlan.createCount, 4)

  let undoFn: (() => Promise<void>) | undefined
  const appliedCreate = await applyPendingPlan({
    db,
    commands,
    plan: createPlan,
    locale: 'uk',
    defaultTimeZone: 'Europe/Kyiv',
    onShowUndo: toast => { undoFn = toast.onUndo },
  })
  assert.equal(appliedCreate.ok, true)
  assert.ok(undoFn)

  const tracks = await db.entity('learningTracks').toArray()
  const levels = (await db.entity('learningLevels').toArray()).sort((a, b) => a.order - b.order)
  const topics = await db.entity('learningTopics').toArray()
  assert.equal(tracks.length, 1)
  assert.equal(levels.length, 2)
  assert.equal(topics.length, 1)
  assert.equal(topics[0]!.trackId, tracks[0]!.id)
  assert.equal(topics[0]!.levelId, levels[0]!.id)

  // Verify readLearningPortal returns resolved stage states and full topic details when trackId is passed
  const readRes = await executeReadTool(db, 'readLearningPortal', { trackId: tracks[0]!.id }, 'Europe/Kyiv') as {
    tracks: Array<{
      id: string
      levels: Array<{ id: string; state: string; topics?: Array<{ id: string; title: string; remainingRequirements: string[] }> }>
    }>
  }
  assert.equal(readRes.tracks.length, 1)
  assert.equal(readRes.tracks[0]!.levels[0]!.state, 'active')
  assert.equal(readRes.tracks[0]!.levels[1]!.state, 'locked')
  assert.equal(readRes.tracks[0]!.levels[0]!.topics?.[0]?.title, 'Present Simple vs Continuous')

  // Verify atomic Undo rolls back all 3 learning tables cleanly
  await undoFn!()
  assert.equal((await db.entity('learningTracks').toArray()).length, 0)
  assert.equal((await db.entity('learningLevels').toArray()).length, 0)
  assert.equal((await db.entity('learningTopics').toArray()).length, 0)

  // Re-apply to test partial profile edit, append items, force complete, and universal delete expansion
  const reApplied = await applyPendingPlan({
    db,
    commands,
    plan: buildPendingPlanFromDataset(await readDataset(db), createPlan.writes, {}, 'uk', 'Europe/Kyiv'),
    locale: 'uk',
    defaultTimeZone: 'Europe/Kyiv',
  })
  assert.equal(reApplied.ok, true)

  const track = (await db.entity('learningTracks').toArray())[0]!
  const levelList = (await db.entity('learningLevels').toArray()).sort((a, b) => a.order - b.order)
  const topic = (await db.entity('learningTopics').toArray())[0]!

  // 2. Partial profile edit preserves untouched fields, append keeps existing items, force-complete unlocks next level & marks routine
  const updatePlan = buildPendingPlanFromDataset(
    await readDataset(db),
    [
      {
        name: 'editDatabaseRecord',
        args: {
          table: 'learningTracks',
          id: track.id,
          changes: { profile: { currentLevel: 'B1' } },
        },
      },
      {
        name: 'addLearningTopicItems',
        args: {
          topicId: topic.id,
          theoryResources: [{ title: 'Short YouTube breakdown', kind: 'youtube', searchQuery: 'present simple continuous youtube' }],
        },
      },
      {
        name: 'completeLearningTopic',
        args: { id: topic.id },
      },
    ],
    {},
    'uk',
    'Europe/Kyiv',
  )
  assert.deepEqual(updatePlan.validationErrors, [])
  assert.equal(updatePlan.writes[0]!.name, 'editLearningTrack')
  assert.match(updatePlan.items[1]!.detail ?? '', /Матеріалів: 1/)

  const appliedUpdate = await applyPendingPlan({
    db,
    commands,
    plan: updatePlan,
    locale: 'uk',
    defaultTimeZone: 'Europe/Kyiv',
  })
  assert.equal(appliedUpdate.ok, true)

  const trackAfter = (await db.entity('learningTracks').get(track.id))!
  assert.equal(trackAfter.profile.currentLevel, 'B1')
  assert.equal(trackAfter.profile.goal, 'Work fluency')
  assert.equal(trackAfter.profile.methodologySummary, 'Short active recall sessions')

  const topicAfter = (await db.entity('learningTopics').get(topic.id))!
  assert.equal(topicAfter.theoryResources.length, 2)
  assert.ok(topicAfter.completedAt)
  assert.ok(topicAfter.theoryResources.every(item => item.completed))
  assert.ok(topicAfter.quiz?.passedAt)

  const level1After = (await db.entity('learningLevels').get(levelList[0]!.id))!
  assert.ok(level1After.completedAt)
  assert.equal((await db.entity('routineMarks').toArray()).length, 1)

  // 3. deleteDatabaseRecords expands for learning tables with cascade details
  const deletePlan = buildPendingPlanFromDataset(
    await readDataset(db),
    [
      { name: 'deleteDatabaseRecords', args: { table: 'learningTracks', ids: [track.id] } },
      { name: 'deleteDatabaseRecords', args: { table: 'learningLevels', ids: [levelList[0]!.id] } },
      { name: 'deleteDatabaseRecords', args: { table: 'learningTopics', ids: [topic.id] } },
    ],
    {},
    'uk',
    'Europe/Kyiv',
  )
  assert.deepEqual(deletePlan.validationErrors, [])
  assert.equal(deletePlan.deleteCount, 3)
  assert.equal(deletePlan.writes[0]!.name, 'deleteLearningTrack')
  assert.equal(deletePlan.writes[1]!.name, 'deleteLearningLevel')
  assert.equal(deletePlan.writes[2]!.name, 'deleteLearningTopic')
  assert.match(deletePlan.items[0]!.detail ?? '', /рівнів — 2, тем — 1/)
  assert.match(deletePlan.items[1]!.detail ?? '', /1/)

  const trackDeleteOnly = buildPendingPlanFromDataset(
    await readDataset(db),
    [{ name: 'deleteDatabaseRecords', args: { table: 'learningTracks', ids: [track.id] } }],
    {},
    'uk',
    'Europe/Kyiv',
  )
  const deletedRes = await applyPendingPlan({ db, commands, plan: trackDeleteOnly, locale: 'uk', defaultTimeZone: 'Europe/Kyiv' })
  assert.equal(deletedRes.ok, true)
  assert.equal((await db.entity('learningTracks').toArray()).length, 0)
  assert.equal((await db.entity('learningLevels').toArray()).length, 0)
  assert.equal((await db.entity('learningTopics').toArray()).length, 0)
})


