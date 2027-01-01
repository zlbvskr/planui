import 'fake-indexeddb/auto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { PlannerDatabase } from './database'
import { PlannerCommands } from './commands'
import { readDataset } from './repository'
import { inspectBackup, migrateBackupData, serializeBackup } from '../backup/json'
import { repairDataset } from '../sync/repair'
import { tableNames } from '../domain/schemas'
import type { Dataset } from '../domain/types'

async function makeTestEnv() {
  const db = new PlannerDatabase(`planui-learning-test-${crypto.randomUUID()}`)
  const commands = new PlannerCommands(db)
  await commands.initialize('Europe/Kyiv')
  return { db, commands }
}

test('sequential gating is enforced in commands and completes levels automatically', async () => {
  const { db, commands } = await makeTestEnv()
  try {
    const folders = await db.entity('folders').toArray()
    const folderId = folders[0]!.id

    const created = await commands.saveLearningCoursePlan({
      track: {
        title: 'Англійська мова',
        folderId,
        description: 'Тестовий курс',
        status: 'active',
        profile: {
          goal: 'Подорожі',
          currentLevel: 'A1',
          preferredFormats: ['noDryTheory', 'video'],
          avoidNotes: 'Без сухої теорії',
          weeklyHours: 4,
          methodologySummary: 'Active Recall',
        },
      },
      levels: [
        {
          code: 'A1',
          title: 'Level A1',
          topics: [
            {
              title: 'Topic 1',
              theoryResources: [{ title: 'Video 1', kind: 'youtube', searchQuery: 'video 1' }],
              practiceItems: [{ title: 'Practice 1', kind: 'exercise', instructions: 'Do it' }],
              externalTests: [{ title: 'Ext Test 1', url: 'https://test-english.com', searchQuery: 'ext' }],
              quiz: {
                passScorePercent: 80,
                questions: [{ prompt: 'Q1', options: ['Right', 'Wrong'], correctIndex: 0, explanation: 'Yes' }],
              },
            },
            {
              title: 'Topic 2',
              quiz: {
                passScorePercent: 80,
                questions: [{ prompt: 'Q2', options: ['Wrong', 'Right'], correctIndex: 1, explanation: 'Yes' }],
              },
            },
          ],
        },
        {
          code: 'A2',
          title: 'Level A2',
          topics: [
            {
              title: 'A2 Topic 1',
              quiz: {
                passScorePercent: 80,
                questions: [{ prompt: 'Q3', options: ['Yes', 'No'], correctIndex: 0, explanation: 'Yes' }],
              },
            },
          ],
        },
      ],
    })

    const [t1, t2, a2t1] = created.topics
    // Topic 2 and Level A2 Topic 1 must reject mutations while locked
    await assert.rejects(() => commands.submitLearningQuizAttempt(t2!.id, [1]), /заблокована|locked/i)
    await assert.rejects(() => commands.submitLearningQuizAttempt(a2t1!.id, [0]), /заблокований|locked/i)

    // Complete Topic 1 requirements one by one
    const r1 = await commands.toggleLearningResource(t1!.id, t1!.theoryResources[0]!.id)
    assert.equal(r1.justCompletedTopic, false)
    const p1 = await commands.toggleLearningPractice(t1!.id, t1!.practiceItems[0]!.id)
    assert.equal(p1.justCompletedTopic, false)
    const e1 = await commands.setLearningExternalTestResult(t1!.id, t1!.externalTests[0]!.id, true, '19/20')
    assert.equal(e1.justCompletedTopic, false)

    // Failing quiz does NOT unlock Topic 2
    const failedQuiz = await commands.submitLearningQuizAttempt(t1!.id, [1])
    assert.equal(failedQuiz.passed, false)
    assert.equal(failedQuiz.justCompletedTopic, false)
    await assert.rejects(() => commands.submitLearningQuizAttempt(t2!.id, [1]))

    // Passing quiz completes Topic 1 and unlocks Topic 2
    const passedQuiz = await commands.submitLearningQuizAttempt(t1!.id, [0])
    assert.equal(passedQuiz.passed, true)
    assert.equal(passedQuiz.justCompletedTopic, true)
    assert.equal(passedQuiz.unlockedTopic?.id, t2!.id)
    assert.ok(passedQuiz.topic.nextReviewAt)

    // Completing Topic 2 completes Level A1 and unlocks Level A2
    const t2Quiz = await commands.submitLearningQuizAttempt(t2!.id, [1])
    assert.equal(t2Quiz.justCompletedLevel, true)
    assert.equal(t2Quiz.unlockedLevel?.id, created.levels[1]!.id)

    // Now Level A2 Topic 1 is unlocked and completes the track
    const a2Quiz = await commands.submitLearningQuizAttempt(a2t1!.id, [0])
    assert.equal(a2Quiz.justCompletedLevel, true)
    const trackAfter = await db.entity('learningTracks').get(created.track.id)
    assert.equal(trackAfter?.status, 'completed')
  } finally {
    db.close()
    await db.delete()
  }
})

test('deleting a folder detaches learningTracks.folderId and undo restores the link', async () => {
  const { db, commands } = await makeTestEnv()
  try {
    const folder = await commands.create('folders', { title: 'Освіта Тест', color: '#8FA8C8', order: 99, measure: null, deadline: null })
    const { track } = await commands.saveLearningCoursePlan({
      track: {
        title: 'ПДР',
        folderId: folder.id,
        description: '',
        status: 'active',
        profile: { goal: '', currentLevel: '', preferredFormats: [], avoidNotes: '', weeklyHours: null, methodologySummary: '' },
      },
      levels: [{ code: '1', title: 'Знаки', topics: [] }],
    })

    const deleted = await commands.removeContainer('folders', folder.id)
    const detached = await db.entity('learningTracks').get(track.id)
    assert.equal(detached?.folderId, null)

    await commands.restoreRecords(deleted.records)
    const restored = await db.entity('learningTracks').get(track.id)
    assert.equal(restored?.folderId, folder.id)
  } finally {
    db.close()
    await db.delete()
  }
})

test('v5 backup migrates cleanly to v6 and repairDataset removes orphaned learning records', async () => {
  const { db, commands } = await makeTestEnv()
  try {
    const ds = await readDataset(db)
    const legacyData: Record<string, unknown> = { ...ds }
    delete legacyData.learningTracks
    delete legacyData.learningLevels
    delete legacyData.learningTopics

    const migrated = migrateBackupData(5, legacyData) as Dataset
    assert.deepEqual(migrated.learningTracks, [])
    assert.deepEqual(migrated.learningLevels, [])
    assert.deepEqual(migrated.learningTopics, [])

    const json = serializeBackup(ds)
    const inspected = inspectBackup(json)
    assert.equal(inspected.summary.learningTracks, 0)
    assert.equal(inspected.summary.learningTopics, 0)

    const corrupt = Object.fromEntries(tableNames.map(name => [name, [...ds[name]]])) as unknown as Dataset
    const nowIso = '2026-12-01T10:00:00.000000000Z'
    corrupt.learningTracks.push({
      id: crypto.randomUUID(),
      createdAt: nowIso,
      updatedAt: nowIso,
      schemaVersion: 1,
      title: 'Track with missing folder',
      folderId: crypto.randomUUID(),
      description: '',
      status: 'active',
      order: 0,
      profile: { goal: '', currentLevel: '', preferredFormats: [], avoidNotes: '', weeklyHours: null, methodologySummary: '' },
      completedAt: null,
    })
    corrupt.learningLevels.push({
      id: crypto.randomUUID(),
      createdAt: nowIso,
      updatedAt: nowIso,
      schemaVersion: 1,
      trackId: crypto.randomUUID(),
      code: 'A1',
      title: 'Orphan level',
      summary: '',
      outcome: '',
      order: 0,
      estimatedHours: null,
      completedAt: null,
    })
    const repaired = repairDataset(corrupt)
    assert.equal(repaired.dataset.learningTracks[0]!.folderId, null)
    assert.equal(repaired.dataset.learningLevels.length, 0)
    void commands
  } finally {
    db.close()
    await db.delete()
  }
})
