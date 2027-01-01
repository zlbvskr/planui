import test from 'node:test'
import assert from 'node:assert/strict'
import { tableNames } from '../domain/schemas'
import type { Dataset, LearningLevel, LearningTopic, LearningTrack } from '../domain/types'
import {
  buildLearningPortalModel,
  buildSafeSearchUrl,
  computeNextReviewDate,
  evaluateTopicRequirements,
  resolveLevelTopics,
  resolveTrackLevels,
  sanitizeExternalUrl,
} from './model'

const NOW = '2026-12-01T10:00:00.000000000Z'

function makeTrack(overrides?: Partial<LearningTrack>): LearningTrack {
  return {
    id: crypto.randomUUID(),
    createdAt: NOW,
    updatedAt: NOW,
    schemaVersion: 1,
    title: 'Англійська мова',
    folderId: null,
    description: '',
    status: 'active',
    order: 0,
    profile: {
      goal: '',
      currentLevel: 'A1',
      preferredFormats: ['noDryTheory'],
      avoidNotes: '',
      weeklyHours: 4,
      methodologySummary: '',
    },
    completedAt: null,
    ...overrides,
  }
}

function makeLevel(trackId: string, order: number, code: string, overrides?: Partial<LearningLevel>): LearningLevel {
  return {
    id: crypto.randomUUID(),
    createdAt: NOW,
    updatedAt: NOW,
    schemaVersion: 1,
    trackId,
    code,
    title: `Рівень ${code}`,
    summary: '',
    outcome: '',
    order,
    estimatedHours: 20,
    completedAt: null,
    ...overrides,
  }
}

function makeTopic(trackId: string, levelId: string, order: number, title: string, overrides?: Partial<LearningTopic>): LearningTopic {
  return {
    id: crypto.randomUUID(),
    createdAt: NOW,
    updatedAt: NOW,
    schemaVersion: 1,
    trackId,
    levelId,
    order,
    title,
    summary: '',
    whyItMatters: '',
    methodologyTip: '',
    estimatedMinutes: 30,
    theoryResources: [],
    practiceItems: [],
    externalTests: [],
    quiz: null,
    notes: '',
    completedAt: null,
    reviewStage: 0,
    nextReviewAt: null,
    lastReviewedAt: null,
    ...overrides,
  }
}

function makeEmptyDataset(): Dataset {
  return Object.fromEntries(tableNames.map(name => [name, []])) as unknown as Dataset
}

test('sanitizeExternalUrl allows http/https and rejects unsafe protocols', () => {
  assert.equal(sanitizeExternalUrl('https://green-way.com.ua/uk/test-pdd'), 'https://green-way.com.ua/uk/test-pdd')
  assert.equal(sanitizeExternalUrl('http://example.com/a'), 'http://example.com/a')
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null)
  assert.equal(sanitizeExternalUrl('data:text/html,<script>'), null)
  assert.equal(sanitizeExternalUrl('not-a-url'), null)
  assert.equal(sanitizeExternalUrl(''), null)
  assert.equal(
    buildSafeSearchUrl('youtube', 'English A1 cafe dialogue'),
    'https://www.youtube.com/results?search_query=English%20A1%20cafe%20dialogue',
  )
})

test('resolveLevelTopics strictly gates sequential topics', () => {
  const track = makeTrack()
  const level = makeLevel(track.id, 0, 'A1')
  const t1 = makeTopic(track.id, level.id, 0, 'Topic 1', { completedAt: NOW })
  const t2 = makeTopic(track.id, level.id, 1, 'Topic 2')
  const t3 = makeTopic(track.id, level.id, 2, 'Topic 3')

  const resolved = resolveLevelTopics([t3, t1, t2], '2026-12-05')
  assert.equal(resolved[0]!.state, 'done')
  assert.equal(resolved[1]!.state, 'active')
  assert.equal(resolved[1]!.blockedByTopic, null)
  assert.equal(resolved[2]!.state, 'locked')
  assert.equal(resolved[2]!.blockedByTopic?.id, t2.id)
})

test('resolveTrackLevels keeps A2 locked until A1 is completed', () => {
  const track = makeTrack()
  const a1 = makeLevel(track.id, 0, 'A1')
  const a2 = makeLevel(track.id, 1, 'A2')
  const b1 = makeLevel(track.id, 2, 'B1')
  const t1 = makeTopic(track.id, a1.id, 0, 'Intro')

  const before = resolveTrackLevels([b1, a2, a1], new Map([[a1.id, [t1]]]), '2026-12-05')
  assert.equal(before[0]!.state, 'active')
  assert.equal(before[1]!.state, 'locked')
  assert.equal(before[1]!.blockedByLevel?.id, a1.id)
  assert.equal(before[2]!.state, 'locked')

  const after = resolveTrackLevels(
    [b1, a2, a1],
    new Map([[a1.id, [{ ...t1, completedAt: NOW }]]]),
    '2026-12-05',
  )
  assert.equal(after[0]!.state, 'done')
  assert.equal(after[1]!.state, 'active')
  assert.equal(after[2]!.state, 'locked')
  assert.equal(after[2]!.blockedByLevel?.id, a2.id)
})

test('evaluateTopicRequirements requires theory, practice, external tests, and passed quiz', () => {
  const track = makeTrack()
  const level = makeLevel(track.id, 0, 'A1')
  const baseTopic = makeTopic(track.id, level.id, 0, 'Directions', {
    theoryResources: [{
      id: crypto.randomUUID(),
      title: 'Video',
      kind: 'youtube',
      url: null,
      searchQuery: 'directions',
      durationLabel: '10m',
      whyRecommended: 'Clear',
      activePrompt: 'Note prepositions',
      completed: true,
    }],
    practiceItems: [{
      id: crypto.randomUUID(),
      title: 'Exercise',
      kind: 'exercise',
      instructions: 'Do it',
      url: null,
      searchQuery: '',
      completed: true,
    }],
    externalTests: [{
      id: crypto.randomUUID(),
      title: 'External test',
      url: 'https://test-english.com',
      searchQuery: 'test',
      description: 'Online quiz',
      passed: false,
      scoreNote: '',
    }],
    quiz: {
      passScorePercent: 80,
      questions: [{
        id: crypto.randomUUID(),
        prompt: 'Q1',
        options: ['A', 'B'],
        correctIndex: 0,
        explanation: 'Because A',
      }],
      bestScorePercent: null,
      lastScorePercent: null,
      attemptsCount: 0,
      passedAt: null,
    },
  })

  const incomplete = evaluateTopicRequirements(baseTopic)
  assert.equal(incomplete.readyToComplete, false)
  assert.deepEqual(incomplete.remainingKinds, ['externalTest', 'quiz'])

  const complete = evaluateTopicRequirements({
    ...baseTopic,
    externalTests: [{ ...baseTopic.externalTests[0]!, passed: true }],
    quiz: { ...baseTopic.quiz!, passedAt: NOW, bestScorePercent: 100 },
  })
  assert.equal(complete.readyToComplete, true)
  assert.deepEqual(complete.remainingKinds, [])
})

test('computeNextReviewDate advances spaced repetition schedule cleanly', () => {
  assert.equal(computeNextReviewDate('2026-12-01', 0), '2026-12-02')
  assert.equal(computeNextReviewDate('2026-12-01', 1), '2026-12-04')
  assert.equal(computeNextReviewDate('2026-12-01', 4), '2027-01-05')
  assert.equal(computeNextReviewDate('2026-12-01', 5), null)
})

test('buildLearningPortalModel groups tracks by shared folders and surfaces due reviews', () => {
  const ds = makeEmptyDataset()
  const folderId = crypto.randomUUID()
  ds.folders.push({
    id: folderId,
    createdAt: NOW,
    updatedAt: NOW,
    schemaVersion: 1,
    title: 'Освіта',
    color: '#8FA8C8',
    order: 0,
    measure: null,
    deadline: null,
  })
  const track = makeTrack({ folderId })
  const level = makeLevel(track.id, 0, 'A1')
  const topic = makeTopic(track.id, level.id, 0, 'Greetings', {
    completedAt: NOW,
    reviewStage: 0,
    nextReviewAt: '2026-12-01',
  })
  ds.learningTracks.push(track)
  ds.learningLevels.push(level)
  ds.learningTopics.push(topic)

  const model = buildLearningPortalModel(ds, '2026-12-02', '', 'all')
  assert.equal(model.folders.length, 1)
  assert.equal(model.folders[0]!.title, 'Освіта')
  assert.equal(model.dueReviews.length, 1)
  assert.equal(model.dueReviews[0]!.topic.id, topic.id)
})
