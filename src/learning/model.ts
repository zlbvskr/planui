import { Temporal } from '@js-temporal/polyfill'
import { activeSpheresSorted } from '../domain/balance'
import type {
  Dataset,
  Folder,
  Goal,
  LearningLevel,
  LearningTopic,
  LearningTrack,
  Routine,
} from '../domain/types'
import { t } from '../i18n'

export const LEARNING_NO_FOLDER = 'unfiled'
export const SPACED_REVIEW_INTERVALS_DAYS = [1, 3, 7, 16, 35] as const

export type LearningFilter = 'active' | 'completed' | 'all'
export type LearningGateState = 'done' | 'active' | 'locked'
export type LearningRequirementKind = 'theory' | 'practice' | 'externalTest' | 'quiz'

export interface TopicRequirementsSummary {
  theoryDone: number
  theoryTotal: number
  theoryComplete: boolean
  practiceDone: number
  practiceTotal: number
  practiceComplete: boolean
  externalTestsDone: number
  externalTestsTotal: number
  externalTestsComplete: boolean
  hasQuiz: boolean
  quizPassed: boolean
  quizPassScore: number
  quizBestScore: number | null
  hasAnyRequirement: boolean
  readyToComplete: boolean
  remainingKinds: LearningRequirementKind[]
}

export interface ResolvedLearningTopic {
  topic: LearningTopic
  index: number
  state: LearningGateState
  blockedByTopic: LearningTopic | null
  requirements: TopicRequirementsSummary
  dueForReview: boolean
}

export interface ResolvedLearningLevel {
  level: LearningLevel
  index: number
  state: LearningGateState
  blockedByLevel: LearningLevel | null
  topics: ResolvedLearningTopic[]
  doneTopics: number
  totalTopics: number
  progress: number
  nextTopic: LearningTopic | null
  isExplicitlyCompleted: boolean
}

export interface ResolvedLearningTrack {
  track: LearningTrack
  folder: Folder | null
  folderKey: string
  goal: Goal | null
  routine: Routine | null
  routineMarkedToday: boolean
  levels: ResolvedLearningLevel[]
  doneTopics: number
  totalTopics: number
  doneLevels: number
  totalLevels: number
  progress: number
  activeLevel: ResolvedLearningLevel | null
  nextTopic: LearningTopic | null
}

export interface LearningFolderGroup {
  id: string
  title: string
  color: string
  folder?: Folder
  tracks: ResolvedLearningTrack[]
  totalTracks: number
  hasContent: boolean
}

export interface DueLearningReview {
  track: LearningTrack
  level: LearningLevel
  topic: LearningTopic
  nextReviewAt: string
}

export interface LearningPortalModel {
  allFolders: LearningFolderGroup[]
  folders: LearningFolderGroup[]
  tracksById: Map<string, ResolvedLearningTrack>
  levelsById: Map<string, ResolvedLearningLevel>
  topicsById: Map<string, ResolvedLearningTopic>
  dueReviews: DueLearningReview[]
  stats: {
    tracks: number
    doneTopics: number
    totalTopics: number
    dueReviews: number
  }
}

export function sanitizeExternalUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim().replace(/[\u0000-\u001f\u007f]/g, '')
  if (!cleaned || cleaned.length > 2000) return null
  try {
    const parsed = new URL(cleaned)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname) return null
    return parsed.toString()
  } catch {
    return null
  }
}

export function buildSafeSearchUrl(kind: 'youtube' | 'web', query: string): string {
  const normalized = query.trim().replace(/\s+/g, ' ')
  const encoded = encodeURIComponent(normalized)
  if (kind === 'youtube') {
    return `https://www.youtube.com/results?search_query=${encoded}`
  }
  return `https://www.google.com/search?q=${encoded}`
}

export function evaluateTopicRequirements(topic: LearningTopic): TopicRequirementsSummary {
  const theoryTotal = topic.theoryResources.length
  const theoryDone = topic.theoryResources.filter(item => item.completed).length
  const theoryComplete = theoryDone >= theoryTotal

  const practiceTotal = topic.practiceItems.length
  const practiceDone = topic.practiceItems.filter(item => item.completed).length
  const practiceComplete = practiceDone >= practiceTotal

  const externalTestsTotal = topic.externalTests.length
  const externalTestsDone = topic.externalTests.filter(item => item.passed).length
  const externalTestsComplete = externalTestsDone >= externalTestsTotal

  const hasQuiz = Boolean(topic.quiz && topic.quiz.questions.length > 0)
  const quizPassScore = topic.quiz?.passScorePercent ?? 80
  const quizBestScore = topic.quiz?.bestScorePercent ?? null
  const quizPassed = !hasQuiz || Boolean(topic.quiz?.passedAt)

  const hasAnyRequirement = theoryTotal > 0 || practiceTotal > 0 || externalTestsTotal > 0 || hasQuiz
  const remainingKinds: LearningRequirementKind[] = []
  if (!theoryComplete) remainingKinds.push('theory')
  if (!practiceComplete) remainingKinds.push('practice')
  if (!externalTestsComplete) remainingKinds.push('externalTest')
  if (!quizPassed) remainingKinds.push('quiz')

  const readyToComplete = hasAnyRequirement && remainingKinds.length === 0

  return {
    theoryDone,
    theoryTotal,
    theoryComplete,
    practiceDone,
    practiceTotal,
    practiceComplete,
    externalTestsDone,
    externalTestsTotal,
    externalTestsComplete,
    hasQuiz,
    quizPassed,
    quizPassScore,
    quizBestScore,
    hasAnyRequirement,
    readyToComplete,
    remainingKinds,
  }
}

export function isTopicDueForReview(topic: LearningTopic, today: string): boolean {
  return Boolean(topic.completedAt && topic.nextReviewAt && topic.nextReviewAt <= today)
}

export function computeNextReviewDate(today: string, reviewStage: number): string | null {
  if (!Number.isInteger(reviewStage) || reviewStage < 0) return null
  const intervalDays = SPACED_REVIEW_INTERVALS_DAYS[reviewStage]
  if (intervalDays === undefined) return null
  return Temporal.PlainDate.from(today).add({ days: intervalDays }).toString()
}

function compareByOrder<T extends { order: number; createdAt: string; id: string }>(a: T, b: T): number {
  return a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}

export function resolveLevelTopics(topics: readonly LearningTopic[], today: string): ResolvedLearningTopic[] {
  const sorted = [...topics].sort(compareByOrder)
  let firstIncomplete: LearningTopic | null = null
  return sorted.map((topic, index) => {
    const requirements = evaluateTopicRequirements(topic)
    const isDone = topic.completedAt !== null
    let state: LearningGateState
    let blockedByTopic: LearningTopic | null = null

    if (firstIncomplete !== null) {
      state = 'locked'
      blockedByTopic = firstIncomplete
    } else if (isDone) {
      state = 'done'
    } else {
      state = 'active'
    }

    if (!isDone && firstIncomplete === null) {
      firstIncomplete = topic
    }

    return {
      topic,
      index,
      state,
      blockedByTopic,
      requirements,
      dueForReview: isTopicDueForReview(topic, today),
    }
  })
}

export function resolveTrackLevels(
  levels: readonly LearningLevel[],
  topicsByLevel: ReadonlyMap<string, readonly LearningTopic[]>,
  today: string,
): ResolvedLearningLevel[] {
  const sortedLevels = [...levels].sort(compareByOrder)
  let firstIncompleteLevel: LearningLevel | null = null

  return sortedLevels.map((level, index) => {
    const levelTopics = resolveLevelTopics(topicsByLevel.get(level.id) ?? [], today)
    const totalTopics = levelTopics.length
    const doneTopics = levelTopics.filter(item => item.topic.completedAt !== null).length
    const allTopicsDone = totalTopics > 0 && doneTopics === totalTopics
    const isExplicitlyCompleted = level.completedAt !== null
    const isDone = isExplicitlyCompleted || allTopicsDone
    const progress = isDone ? 1 : totalTopics > 0 ? doneTopics / totalTopics : 0

    let state: LearningGateState
    let blockedByLevel: LearningLevel | null = null
    if (firstIncompleteLevel !== null) {
      state = 'locked'
      blockedByLevel = firstIncompleteLevel
    } else if (isDone) {
      state = 'done'
    } else {
      state = 'active'
    }

    if (!isDone && firstIncompleteLevel === null) {
      firstIncompleteLevel = level
    }

    const nextTopic = state === 'active'
      ? levelTopics.find(item => item.state === 'active')?.topic ?? null
      : null

    return {
      level,
      index,
      state,
      blockedByLevel,
      topics: levelTopics,
      doneTopics,
      totalTopics,
      progress,
      nextTopic,
      isExplicitlyCompleted,
    }
  })
}

function matchesTrackFilter(track: LearningTrack, allLevelsDone: boolean, filter: LearningFilter): boolean {
  const isCompleted = track.status === 'completed' || track.status === 'archived' || track.completedAt !== null || allLevelsDone
  if (filter === 'all') return track.status !== 'archived'
  if (filter === 'completed') return isCompleted
  return !isCompleted
}

export function buildLearningPortalModel(
  data: Dataset,
  today: string,
  folderFilter: string,
  statusFilter: LearningFilter,
): LearningPortalModel {
  const sphereById = new Map(data.spheres.map(sphere => [sphere.id, sphere]))
  const activeSpheres = activeSpheresSorted(data.spheres)
  const sphereOrder = new Map(activeSpheres.map((sphere, index) => [sphere.id, index]))

  const sortedFolders = [...data.folders].sort((a, b) => {
    const aSphere = a.sphereId ? sphereById.get(a.sphereId) : undefined
    const bSphere = b.sphereId ? sphereById.get(b.sphereId) : undefined
    const aRank = aSphere && !aSphere.archivedAt ? 0 : !a.sphereId ? 1 : 2
    const bRank = bSphere && !bSphere.archivedAt ? 0 : !b.sphereId ? 1 : 2
    if (aRank !== bRank) return aRank - bRank
    if (aRank === 0 && a.sphereId && b.sphereId) {
      return (sphereOrder.get(a.sphereId) ?? 0) - (sphereOrder.get(b.sphereId) ?? 0)
    }
    return a.order - b.order || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
  })

  const folderById = new Map(sortedFolders.map(folder => [folder.id, folder]))
  const goalById = new Map(data.goals.map(goal => [goal.id, goal]))
  const routineById = new Map(data.routines.map(routine => [routine.id, routine]))
  const markedRoutineIdsToday = new Set(
    data.routineMarks.filter(mark => mark.date === today).map(mark => mark.routineId),
  )
  const levelsByTrack = new Map<string, LearningLevel[]>()
  for (const level of data.learningLevels) {
    const list = levelsByTrack.get(level.trackId) ?? []
    list.push(level)
    levelsByTrack.set(level.trackId, list)
  }

  const topicsByLevel = new Map<string, LearningTopic[]>()
  for (const topic of data.learningTopics) {
    const list = topicsByLevel.get(topic.levelId) ?? []
    list.push(topic)
    topicsByLevel.set(topic.levelId, list)
  }

  const tracksById = new Map<string, ResolvedLearningTrack>()
  const levelsById = new Map<string, ResolvedLearningLevel>()
  const topicsById = new Map<string, ResolvedLearningTopic>()
  const dueReviews: DueLearningReview[] = []

  const groupById = new Map<string, LearningFolderGroup>()
  for (const folder of sortedFolders) {
    groupById.set(folder.id, {
      id: folder.id,
      title: folder.title,
      color: folder.color,
      folder,
      tracks: [],
      totalTracks: 0,
      hasContent: false,
    })
  }
  const unfiledGroup: LearningFolderGroup = {
    id: LEARNING_NO_FOLDER,
    title: t('common.noFolder'),
    color: '#A8A8AE',
    tracks: [],
    totalTracks: 0,
    hasContent: false,
  }

  let totalDoneTopics = 0
  let totalAllTopics = 0
  let activeTrackCount = 0

  for (const track of [...data.learningTracks].sort(compareByOrder)) {
    const rawLevels = levelsByTrack.get(track.id) ?? []
    const levels = resolveTrackLevels(rawLevels, topicsByLevel, today)
    const doneTopics = levels.reduce((sum, item) => sum + item.doneTopics, 0)
    const totalTopics = levels.reduce((sum, item) => sum + item.totalTopics, 0)
    const doneLevels = levels.filter(item => item.state === 'done').length
    const totalLevels = levels.length
    const allLevelsDone = totalLevels > 0 && doneLevels === totalLevels
    const progress = allLevelsDone ? 1 : totalTopics > 0 ? doneTopics / totalTopics : totalLevels > 0 ? doneLevels / totalLevels : 0
    const activeLevel = levels.find(item => item.state === 'active') ?? levels[levels.length - 1] ?? null
    const nextTopic = activeLevel?.nextTopic ?? null
    const folder = track.folderId ? folderById.get(track.folderId) ?? null : null
    const folderKey = folder?.id ?? LEARNING_NO_FOLDER
    const goal = track.goalId ? goalById.get(track.goalId) ?? null : null
    const routine = track.routineId ? routineById.get(track.routineId) ?? null : null
    const routineMarkedToday = Boolean(routine && markedRoutineIdsToday.has(routine.id))

    const resolvedTrack: ResolvedLearningTrack = {
      track,
      folder,
      folderKey,
      goal,
      routine,
      routineMarkedToday,
      levels,
      doneTopics,
      totalTopics,
      doneLevels,
      totalLevels,
      progress,
      activeLevel,
      nextTopic,
    }

    tracksById.set(track.id, resolvedTrack)
    for (const resolvedLevel of levels) {
      levelsById.set(resolvedLevel.level.id, resolvedLevel)
      for (const resolvedTopic of resolvedLevel.topics) {
        topicsById.set(resolvedTopic.topic.id, resolvedTopic)
        if (
          resolvedTopic.dueForReview &&
          track.status !== 'archived' &&
          resolvedTopic.topic.nextReviewAt
        ) {
          dueReviews.push({
            track,
            level: resolvedLevel.level,
            topic: resolvedTopic.topic,
            nextReviewAt: resolvedTopic.topic.nextReviewAt,
          })
        }
      }
    }

    if (track.status !== 'archived') {
      activeTrackCount += 1
      totalDoneTopics += doneTopics
      totalAllTopics += totalTopics
    }

    const group = folder ? groupById.get(folder.id)! : unfiledGroup
    group.totalTracks += 1
    if (matchesTrackFilter(track, allLevelsDone, statusFilter)) {
      group.tracks.push(resolvedTrack)
    }
  }

  dueReviews.sort((a, b) => a.nextReviewAt.localeCompare(b.nextReviewAt) || a.topic.title.localeCompare(b.topic.title))

  const allFolders: LearningFolderGroup[] = []
  for (const folder of sortedFolders) {
    const group = groupById.get(folder.id)!
    group.hasContent = group.tracks.length > 0
    const sphere = folder.sphereId ? sphereById.get(folder.sphereId) : undefined
    if (sphere?.archivedAt && !group.hasContent) continue
    allFolders.push(group)
  }
  unfiledGroup.hasContent = unfiledGroup.tracks.length > 0
  if (unfiledGroup.hasContent || folderFilter === LEARNING_NO_FOLDER) {
    allFolders.push(unfiledGroup)
  }

  const folders = folderFilter ? allFolders.filter(group => group.id === folderFilter) : allFolders

  return {
    allFolders,
    folders,
    tracksById,
    levelsById,
    topicsById,
    dueReviews,
    stats: {
      tracks: activeTrackCount,
      doneTopics: totalDoneTopics,
      totalTopics: totalAllTopics,
      dueReviews: dueReviews.length,
    },
  }
}

export function formatLevelHeading(level: Pick<LearningLevel, 'code' | 'title'>): string {
  const code = level.code?.trim()
  if (!code) return level.title
  if (level.title.toLowerCase().startsWith(code.toLowerCase())) return level.title
  return `${code} · ${level.title}`
}
