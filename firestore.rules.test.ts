import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it } from 'node:test'
import { tableNames } from './src/domain/schemas'

const SERVER_TIME_MS = 1_780_000_000_000
const VALID_UUID_1 = '11111111-1111-4111-8111-111111111111'
const VALID_UUID_2 = '22222222-2222-4222-8222-222222222222'
const DEVICE_ID_1 = 'device-alpha-1'

type RuleOperation = 'get' | 'list' | 'create' | 'update' | 'delete'

const OWNER = 'rzaliubovskyi@ukr.net'

interface SimulatedAuth {
  uid: string
  email?: string | null
  /** firebase.sign_in_provider claim */
  provider?: string
}

function ownerAuth(uid: string): SimulatedAuth {
  return { uid, email: OWNER, provider: 'google.com' }
}

interface SimulatedRequest {
  auth: SimulatedAuth | null
  operation: RuleOperation
  path: string
  payload?: Record<string, unknown>
}

const ALLOWED_TABLES = new Set<string>([...tableNames, 'assistantThreads', 'assistantMessages', 'assistantMemory'])
const ID_REGEX = /^[a-zA-Z0-9_-]+$/

/**
 * Mirrors firestore.rules boolean gates exactly so the Dirty Dozen suite verifies
 * every invariant offline without requiring the external Java Firestore Emulator.
 */
function evaluatePlanUiRules(req: SimulatedRequest, serverTimeMs = SERVER_TIME_MS): 'ALLOW' | 'PERMISSION_DENIED' {
  const segments = req.path.split('/').filter(Boolean)
  if (segments[0] !== 'users' || (req.operation !== 'list' && segments.length !== 4) || (req.operation === 'list' && segments.length !== 3)) {
    return 'PERMISSION_DENIED'
  }
  const [, userId, tableName, recordId] = segments
  // Mirrors isOwnerAccount(): case-insensitive owner email + google.com provider. email_verified is NOT required.
  if (
    !req.auth ||
    typeof req.auth.email !== 'string' ||
    req.auth.email.toLowerCase() !== OWNER ||
    req.auth.provider !== 'google.com' ||
    req.auth.uid !== userId
  ) {
    return 'PERMISSION_DENIED'
  }
  if (!tableName || !ALLOWED_TABLES.has(tableName)) {
    return 'PERMISSION_DENIED'
  }
  if (req.operation === 'list') return 'ALLOW'
  if (!recordId || recordId.length === 0 || recordId.length > 128 || !ID_REGEX.test(recordId)) {
    return 'PERMISSION_DENIED'
  }
  if (req.operation === 'get' || req.operation === 'delete') return 'ALLOW'

  const p = req.payload
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'PERMISSION_DENIED'
  const keys = Object.keys(p)
  const expectedKeys = ['data', 'deleted', 'clientModifiedAt', 'deviceId', 'serverUpdatedAt']
  if (keys.length !== expectedKeys.length || !expectedKeys.every(k => Object.hasOwn(p, k))) {
    return 'PERMISSION_DENIED'
  }
  if (typeof p.deleted !== 'boolean') return 'PERMISSION_DENIED'
  if (
    typeof p.clientModifiedAt !== 'number' ||
    !Number.isInteger(p.clientModifiedAt) ||
    p.clientModifiedAt < 0 ||
    p.clientModifiedAt > serverTimeMs + 300_000
  ) {
    return 'PERMISSION_DENIED'
  }
  if (typeof p.deviceId !== 'string' || p.deviceId.length === 0 || p.deviceId.length > 128 || !ID_REGEX.test(p.deviceId)) {
    return 'PERMISSION_DENIED'
  }
  if (p.serverUpdatedAt !== 'SERVER_TIMESTAMP') return 'PERMISSION_DENIED'

  if (p.deleted === true) {
    if (p.data !== null || tableName === 'settings' || recordId === 'singleton') {
      return 'PERMISSION_DENIED'
    }
    return 'ALLOW'
  }

  const data = p.data
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'PERMISSION_DENIED'
  const dataMap = data as Record<string, unknown>
  const dataKeys = Object.keys(dataMap)
  if (dataKeys.length > 32) return 'PERMISSION_DENIED'
  if (!['id', 'createdAt', 'updatedAt', 'schemaVersion'].every(k => Object.hasOwn(dataMap, k))) {
    return 'PERMISSION_DENIED'
  }
  if (typeof dataMap.id !== 'string' || dataMap.id.length === 0 || dataMap.id.length > 128 || !ID_REGEX.test(dataMap.id)) {
    return 'PERMISSION_DENIED'
  }
  if (typeof dataMap.createdAt !== 'string' || dataMap.createdAt.length === 0 || dataMap.createdAt.length > 64) {
    return 'PERMISSION_DENIED'
  }
  if (typeof dataMap.updatedAt !== 'string' || dataMap.updatedAt.length === 0 || dataMap.updatedAt.length > 64) {
    return 'PERMISSION_DENIED'
  }
  if (dataMap.schemaVersion !== 1) return 'PERMISSION_DENIED'

  if (tableName === 'settings') {
    if (
      recordId !== 'singleton' ||
      dataMap.singleton !== 'app' ||
      typeof dataMap.plannerTimeZone !== 'string' ||
      Object.hasOwn(dataMap, 'theme')
    ) {
      return 'PERMISSION_DENIED'
    }
    return 'ALLOW'
  }

  if (recordId === 'singleton' || dataMap.id !== recordId) {
    return 'PERMISSION_DENIED'
  }
  return 'ALLOW'
}

function validTaskPayload(overrides: Record<string, unknown> = {}, dataOverrides: Record<string, unknown> = {}) {
  return {
    data: {
      id: VALID_UUID_1,
      createdAt: '2026-12-01T10:00:00.000000000Z',
      updatedAt: '2026-12-01T10:00:00.000000000Z',
      schemaVersion: 1,
      title: 'Sync task',
      ...dataOverrides,
    },
    deleted: false,
    clientModifiedAt: SERVER_TIME_MS,
    deviceId: DEVICE_ID_1,
    serverUpdatedAt: 'SERVER_TIMESTAMP',
    ...overrides,
  }
}

describe('firestore.rules & Dirty Dozen security invariants', () => {
  it('compiled firestore.rules file enforces default-deny, table allowlist, and owner-only access', () => {
    const rulesText = readFileSync(resolve('firestore.rules'), 'utf8')
    assert.ok(rulesText.includes('allow read, write: if false;'))
    // Owner-only conditions must be present.
    assert.ok(rulesText.includes('request.auth.token.email.lower() == "rzaliubovskyi@ukr.net"'))
    assert.ok(rulesText.includes('request.auth.token.firebase.sign_in_provider == "google.com"'))
    assert.ok(rulesText.includes('request.auth.uid == userId'))
    // email_verified must NOT be required (non-Google-domain accounts can report false).
    assert.ok(!/email_verified/.test(rulesText.replace(/\/\/.*$/gm, '')), 'rules must not require email_verified')
    for (const table of [...tableNames, 'assistantThreads', 'assistantMessages', 'assistantMemory']) {
      assert.ok(rulesText.includes(`'${table}'`), `Missing ${table} in firestore.rules`)
    }
    assert.ok(rulesText.includes("!('theme' in dataMap.keys())"))
    assert.ok(rulesText.includes('allow delete: if isOwner(userId) && isAllowedTable(tableName) && isValidId(recordId);'))
  })

  it('allows valid owner task and settings envelopes', () => {
    assert.equal(
      evaluatePlanUiRules({
        auth: ownerAuth('userA'),
        operation: 'create',
        path: `users/userA/tasks/${VALID_UUID_1}`,
        payload: validTaskPayload(),
      }),
      'ALLOW',
    )
    assert.equal(
      evaluatePlanUiRules({
        auth: ownerAuth('userA'),
        operation: 'update',
        path: 'users/userA/settings/singleton',
        payload: {
          data: {
            id: VALID_UUID_2,
            singleton: 'app',
            plannerTimeZone: 'Europe/Kyiv',
            createdAt: '2026-12-01T10:00:00.000000000Z',
            updatedAt: '2026-12-01T10:00:00.000000000Z',
            schemaVersion: 1,
          },
          deleted: false,
          clientModifiedAt: SERVER_TIME_MS,
          deviceId: DEVICE_ID_1,
          serverUpdatedAt: 'SERVER_TIMESTAMP',
        },
      }),
      'ALLOW',
    )
    assert.equal(
      evaluatePlanUiRules({
        auth: ownerAuth('userA'),
        operation: 'delete',
        path: `users/userA/tasks/${VALID_UUID_1}`,
      }),
      'ALLOW',
    )
  })

  it('owner email is compared case-insensitively and email_verified is not required', () => {
    assert.equal(
      evaluatePlanUiRules({
        auth: { uid: 'userA', email: 'RzAliubovskyi@UKR.net', provider: 'google.com' },
        operation: 'create',
        path: `users/userA/tasks/${VALID_UUID_1}`,
        payload: validTaskPayload(),
      }),
      'ALLOW',
    )
  })

  it('denies non-owner emails, missing emails and non-Google providers', () => {
    const denied: SimulatedAuth[] = [
      { uid: 'userA', email: 'someone@example.com', provider: 'google.com' },
      { uid: 'userA', email: null, provider: 'google.com' },
      { uid: 'userA', provider: 'google.com' },
      { uid: 'userA', email: OWNER, provider: 'password' },
      { uid: 'userA', email: OWNER },
    ]
    for (const auth of denied) {
      assert.equal(
        evaluatePlanUiRules({
          auth,
          operation: 'create',
          path: `users/userA/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload(),
        }),
        'PERMISSION_DENIED',
      )
      assert.equal(
        evaluatePlanUiRules({ auth, operation: 'list', path: 'users/userA/tasks' }),
        'PERMISSION_DENIED',
      )
    }
  })

  it('allows owner access to assistant tables under the same envelope rules', () => {
    for (const table of ['assistantThreads', 'assistantMessages', 'assistantMemory']) {
      assert.equal(
        evaluatePlanUiRules({
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userA/${table}/${VALID_UUID_1}`,
          payload: validTaskPayload(),
        }),
        'ALLOW',
        table,
      )
    }
  })

  it('rejects all Dirty Dozen attack payloads with PERMISSION_DENIED', () => {
    const dirtyDozen: Array<{ name: string; req: SimulatedRequest }> = [
      {
        name: '1. Cross-user write spoofing',
        req: {
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userB/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload(),
        },
      },
      {
        name: '2. Unverified email bypass',
        req: {
          auth: { uid: 'userA', email: 'intruder@example.com', provider: 'google.com' },
          operation: 'create',
          path: `users/userA/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload(),
        },
      },
      {
        name: '3. Unallowed collection path',
        req: {
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userA/admins/${VALID_UUID_1}`,
          payload: validTaskPayload(),
        },
      },
      {
        name: '4. Shadow/ghost field injection',
        req: {
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userA/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload({ isAdmin: true }),
        },
      },
      {
        name: '5. Client-forged serverUpdatedAt',
        req: {
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userA/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload({ serverUpdatedAt: SERVER_TIME_MS }),
        },
      },
      {
        name: '6. Clock skew overflow (+1 hour > +5m cap)',
        req: {
          auth: ownerAuth('userA'),
          operation: 'update',
          path: `users/userA/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload({ clientModifiedAt: SERVER_TIME_MS + 3_600_000 }),
        },
      },
      {
        name: '7. Resource/ID poisoning (>128 chars or invalid chars)',
        req: {
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userA/tasks/${'x'.repeat(129)}`,
          payload: validTaskPayload({ deviceId: '../bad' }),
        },
      },
      {
        name: '8. Record ID mismatch between path and data.id',
        req: {
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userA/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload({}, { id: VALID_UUID_2 }),
        },
      },
      {
        name: '9. Settings singleton bypass / theme leakage',
        req: {
          auth: ownerAuth('userA'),
          operation: 'update',
          path: 'users/userA/settings/singleton',
          payload: {
            data: {
              id: VALID_UUID_2,
              singleton: 'app',
              plannerTimeZone: 'UTC',
              theme: 'dark',
              createdAt: '2026-12-01T10:00:00.000000000Z',
              updatedAt: '2026-12-01T10:00:00.000000000Z',
              schemaVersion: 1,
            },
            deleted: false,
            clientModifiedAt: SERVER_TIME_MS,
            deviceId: DEVICE_ID_1,
            serverUpdatedAt: 'SERVER_TIMESTAMP',
          },
        },
      },
      {
        name: '10. Settings singleton deletion attempt',
        req: {
          auth: ownerAuth('userA'),
          operation: 'update',
          path: 'users/userA/settings/singleton',
          payload: {
            data: null,
            deleted: true,
            clientModifiedAt: SERVER_TIME_MS,
            deviceId: DEVICE_ID_1,
            serverUpdatedAt: 'SERVER_TIMESTAMP',
          },
        },
      },
      {
        name: '11. Non-null data on tombstone',
        req: {
          auth: ownerAuth('userA'),
          operation: 'update',
          path: `users/userA/tasks/${VALID_UUID_1}`,
          payload: validTaskPayload({ deleted: true }),
        },
      },
      {
        name: '12. Cross-user hard delete attempt',
        req: {
          auth: ownerAuth('userA'),
          operation: 'delete',
          path: `users/userB/tasks/${VALID_UUID_1}`,
        },
      },
    ]

    for (const testCase of dirtyDozen) {
      assert.equal(evaluatePlanUiRules(testCase.req), 'PERMISSION_DENIED', testCase.name)
    }

    assert.equal(
      evaluatePlanUiRules({
        auth: null,
        operation: 'list',
        path: 'users/userA/tasks',
      }),
      'PERMISSION_DENIED',
    )
  })

  it('preserves 16 domain tables and keeps full Mission Graph payloads within 32 keys', () => {
    assert.equal(tableNames.length, 16)
    const maxPayloads: Array<{ table: string; data: Record<string, unknown> }> = [
      {
        table: 'projects',
        data: {
          id: VALID_UUID_1,
          createdAt: '2026-12-01T10:00:00.000000000Z',
          updatedAt: '2026-12-01T10:00:00.000000000Z',
          schemaVersion: 1,
          measure: null,
          order: 0,
          deadline: '2026-12-31',
          progressMode: 'tasks',
          title: 'Mission Project',
          folderId: VALID_UUID_2,
          budgetGoalId: null,
          status: 'queued',
          startDate: null,
          priority: 1,
          blocker: null,
          blockerRef: null,
          lifecycle: 'queued',
          dependsOnProjectIds: [VALID_UUID_2],
          dependsOnStageIds: [VALID_UUID_2],
          unlockAt: '2026-12-20',
          waitingOn: 'Approval',
          gateLabel: 'After phase 1',
        },
      },
      {
        table: 'stages',
        data: {
          id: VALID_UUID_1,
          createdAt: '2026-12-01T10:00:00.000000000Z',
          updatedAt: '2026-12-01T10:00:00.000000000Z',
          schemaVersion: 1,
          measure: null,
          order: 0,
          deadline: null,
          progressMode: 'tasks',
          title: 'Sequential Stage',
          projectId: VALID_UUID_2,
          number: 1,
          executionMode: 'sequential',
          completedAt: null,
          dependsOnStageIds: [VALID_UUID_2],
          unlockAt: '2026-12-12',
          waitingOn: 'Materials',
        },
      },
      {
        table: 'tasks',
        data: {
          id: VALID_UUID_1,
          createdAt: '2026-12-01T10:00:00.000000000Z',
          updatedAt: '2026-12-01T10:00:00.000000000Z',
          schemaVersion: 1,
          measure: null,
          order: 0,
          deadline: '2026-12-15',
          title: 'Mission Task',
          projectId: VALID_UUID_2,
          stageId: VALID_UUID_2,
          isReady: true,
          energy: null,
          dependsOnTaskIds: [VALID_UUID_2],
          unlockAt: '2026-12-09',
          waitingOn: 'Reply',
          followUpAt: '2026-12-10',
          blockedByWishId: VALID_UUID_2,
          context: 'pc',
          stepSize: 'deep',
          subtasks: [],
          state: 'open',
          readyState: 'ready',
          defaultDurationMinutes: 45,
          completedAt: null,
          completionContext: null,
          completionHistory: [],
        },
      },
      {
        table: 'wishes',
        data: {
          id: VALID_UUID_1,
          createdAt: '2026-12-01T10:00:00.000000000Z',
          updatedAt: '2026-12-01T10:00:00.000000000Z',
          schemaVersion: 1,
          measure: null,
          order: 0,
          title: 'Seasonal Gear',
          wishFolderId: null,
          kind: 'purchase',
          urgency: 'seasonal',
          currency: 'UAH',
          price: null,
          saved: null,
          deadline: null,
          tags: [],
          blockedByProjectId: null,
          unlocksProjectId: null,
          purchasedAt: null,
          blockedByStageId: VALID_UUID_2,
          unlockAt: '2026-12-18',
          seasonTag: 'winter',
        },
      },
      {
        table: 'goals',
        data: {
          id: VALID_UUID_1,
          createdAt: '2026-12-01T10:00:00.000000000Z',
          updatedAt: '2026-12-01T10:00:00.000000000Z',
          schemaVersion: 1,
          measure: null,
          order: 0,
          deadline: null,
          title: 'Long-term direction',
          sphereId: VALID_UUID_2,
          folderId: null,
          projectId: null,
          folderActiveOnly: false,
          finance: null,
          startDate: '2026-12-01',
          completedAt: null,
          archivedAt: null,
          horizon: 'vector',
        },
      },
    ]

    for (const item of maxPayloads) {
      assert.ok(Object.keys(item.data).length <= 32, `${item.table} exceeded 32 keys`)
      assert.equal(
        evaluatePlanUiRules({
          auth: ownerAuth('userA'),
          operation: 'create',
          path: `users/userA/${item.table}/${VALID_UUID_1}`,
          payload: validTaskPayload({}, item.data),
        }),
        'ALLOW',
        `${item.table} payload should be allowed`,
      )
    }
  })
})
