import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { readTaskBoard } from '../data/task-board'
import { readTimeline } from '../data/timeline'
import { balanceFocusLists, latestAssessmentsBySphere, sphereAssessmentHistory } from '../domain/balance'
import { buildMissionGraph, computeUnlockImpact, getProjectLifecycle } from '../domain/mission-graph'
import { buildGoalsSnapshot, type GoalView } from '../data/goals'
import type { Dataset, Wish } from '../domain/types'
import { eventsInRange } from '../time/events'
import { goalPace } from '../time/goals'
import { PROFILE_MAX_CHARS } from './limits'

const URGENCY_ORDER: Record<Wish['urgency'], number> = {
  timely: 0,
  seasonal: 1,
  flexible: 2,
  longTerm: 3,
}

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function compactText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

function addDays(isoDate: string, days: number): string {
  return Temporal.PlainDate.from(isoDate).add({ days }).toString()
}

function formatGoalProgress({ goal, effectiveProgress: ratio }: GoalView, today: string): string {

  const pct = ratio !== null ? `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%` : null
  const pace = goalPace(goal, ratio !== null ? Math.min(1, Math.max(0, ratio)) : null, today, 'uk')
  return [pct, pace ? pace.kind : null].filter(Boolean).join(', ')
}

const lifecycles = ['active', 'limited', 'queued', 'frozen', 'completed', 'archived'] as const
const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)

function computeProfileInputDigest(dataset: Dataset, today: string): string {
  const settings = dataset.settings[0]
  const horizonEnd = addDays(today, 13)
  const relevant = {
    today,
    settings: settings
      ? {
          tz: settings.plannerTimeZone,
          dur: settings.defaultDurationMinutes,
          step: settings.timeStepMinutes,
          ws: settings.weekStart,
          lang: settings.language ?? 'uk',
          cur: settings.currency,
          maslow: settings.maslowScores ?? null,
        }
      : null,
    folders: dataset.folders
      .map(f => [f.id, f.title, f.sphereId ?? null])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    spheres: dataset.spheres
      .filter(s => !s.archivedAt)
      .map(s => [s.id, s.name, s.order, s.tenDescription, s.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    balance: dataset.balanceEntries
      .map(e => [e.id, e.sphereId, e.score, e.assessedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    goals: dataset.goals
      .slice().sort(byId)
      .map(g => [g.id, g.title, g.deadline, g.horizon, g.startDate, g.archivedAt, g.completedAt, g.sphereId, g.folderId, g.projectId, g.linkedProjectIds, g.folderActiveOnly, g.finance, g.measure]),
    projects: dataset.projects.slice().sort(byId).map(p => [
      p.id, p.title, p.lifecycle, p.status, p.startDate, p.priority, p.order, p.deadline, p.blocker, p.blockerRef,
      p.dependsOnProjectIds, p.dependsOnStageIds, p.unlockAt, p.waitingOn, p.gateLabel, p.folderId, p.progressMode, p.measure,
    ]),
    stages: dataset.stages.slice().sort(byId).map(s => [s.id, s.title, s.projectId, s.executionMode, s.dependsOnStageIds, s.unlockAt, s.waitingOn, s.completedAt]),
    tasks: dataset.tasks.slice().sort(byId).map(task => [
      task.id, task.title, task.projectId, task.stageId, task.order, task.listOrder, task.createdAt, task.completedAt, task.dependsOnTaskIds,
      task.unlockAt, task.waitingOn, task.followUpAt, task.blockedByWishId,
    ]),
    routines: dataset.routines
      .map(r => [r.id, r.title, r.kind, r.weeklyTarget])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    shiftTemplates: dataset.shiftTemplates
      .map(t => [t.id, t.kind ?? 'shift', t.label, t.startTime, t.endTime, t.endDayOffset])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    shifts: dataset.shifts
      .filter(s => s.startDate >= today && s.startDate <= horizonEnd)
      .map(s => [s.id, s.kind ?? 'shift', s.startDate, s.label, s.startInstant, s.endInstant])
      .sort((a, b) => String(a[2]).localeCompare(String(b[2])) || String(a[0]).localeCompare(String(b[0]))),
    events: dataset.events
      .map(e => [e.id, e.title, e.date, e.timing, e.recurrence])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    wishes: dataset.wishes
      .slice().sort(byId)
      .map(w => [w.id, w.title, w.urgency, w.order, w.purchasedAt, w.blockedByProjectId, w.blockedByStageId, w.unlocksProjectId, w.unlockAt]),
  }
  return fnv1aHash(JSON.stringify(relevant))
}

/**
 * Pure, deterministic planner profile capped at PROFILE_MAX_CHARS (~1500 tokens).
 * Omits all archived and completed items.
 */
export function buildProfile(dataset: Dataset, today: string): string {
  const settings = dataset.settings[0]
  const timeZone = settings?.plannerTimeZone ?? 'UTC'
  const horizonEnd = addDays(today, 13)
  const lines: string[] = []

  // 1. Planning defaults
  if (settings) {
    lines.push(
      `Defaults: tz=${settings.plannerTimeZone}, duration=${settings.defaultDurationMinutes}m, step=${settings.timeStepMinutes}m, weekStart=${settings.weekStart}, lang=${settings.language ?? 'uk'}, currency=${settings.currency}`,
    )
  } else {
    lines.push(`Defaults: tz=${timeZone}`)
  }

  const graph = buildMissionGraph(dataset, today)
  const impact = computeUnlockImpact(dataset)
  const activeProjects = dataset.projects.filter(p => !['completed', 'archived'].includes(getProjectLifecycle(p)))
  lines.push(`Project lifecycle: ${lifecycles.map(mode => `${mode}=${dataset.projects.filter(p => getProjectLifecycle(p) === mode).length}`).join(', ')}`)
  const thaw = activeProjects.filter(p => getProjectLifecycle(p) === 'queued' && graph.project(p.id).state === 'available')
    .sort((a, b) => (a.deadline ?? '9999-12-31').localeCompare(b.deadline ?? '9999-12-31') || byId(a, b))
  if (thaw.length) lines.push(`Ready to thaw: ${thaw.slice(0, 8).map(p => compactText(p.title, 54)).join('; ')}`)
  const followUps = dataset.tasks.filter(task => task.followUpAt && task.followUpAt < today && graph.task(task.id).state === 'waiting')
    .sort((a, b) => a.followUpAt!.localeCompare(b.followUpAt!) || byId(a, b))
  if (followUps.length) lines.push(`Overdue follow-ups: ${followUps.slice(0, 8).map(task => `${task.followUpAt} ${compactText(task.title, 54)}`).join('; ')}`)
  const bottlenecks = [...dataset.tasks, ...dataset.stages]
    .filter(item => (impact.get(item.id) ?? 0) > 0 && !item.completedAt)
    .sort((a, b) => impact.get(b.id)! - impact.get(a.id)! || byId(a, b))
  if (bottlenecks.length) lines.push(`Bottlenecks: ${bottlenecks.slice(0, 5).map(item => `${compactText(item.title, 56)} (${impact.get(item.id)})`).join('; ')}`)

  // 2. Active life areas (spheres)
  const activeSpheres = dataset.spheres
    .filter(s => !s.archivedAt)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  if (activeSpheres.length > 0) {
    const latestMap = latestAssessmentsBySphere(dataset.balanceEntries)
    const focus = balanceFocusLists(activeSpheres, latestMap)
    const boostIds = new Set(focus.boost.map(item => item.sphere.id))
    const keepIds = new Set(focus.keep.map(item => item.sphere.id))

    lines.push('Life areas:')
    for (const sphere of activeSpheres) {
      const history = sphereAssessmentHistory(sphere.id, dataset.balanceEntries)
      const latest = history[0]
      const prev = history[1]
      const scorePart = latest ? `${latest.score}/10` : 'unrated'
      const trendPart =
        latest && prev
          ? (() => {
              const delta = latest.score - prev.score
              return delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : '='
            })()
          : null
      const focusTag = boostIds.has(sphere.id) ? 'focus' : keepIds.has(sphere.id) ? 'maintain' : null
      const tenPart = sphere.tenDescription.trim()
        ? `10/10="${compactText(sphere.tenDescription, 90)}"`
        : null
      const parts = [scorePart, trendPart, focusTag, tenPart].filter(Boolean).join('; ')
      lines.push(`- ${compactText(sphere.name, 48)} (${parts})`)
    }
  }

  const maslowEntries = settings?.maslowScores
    ? (['physiological', 'safety', 'belonging', 'esteem', 'selfActualization'] as const)
        .filter(level => settings.maslowScores?.[level] !== undefined)
        .map(level => `${level}=${settings.maslowScores![level]}`)
    : []
  if (maslowEntries.length > 0) {
    lines.push(`Maslow (1..10): ${maslowEntries.join(', ')}`)
  }

  // 3. Active goals (not completed, not archived)
  const sphereNameById = new Map(dataset.spheres.map(s => [s.id, s.name]))
  const activeGoals = dataset.goals
    .filter(g => !g.archivedAt && !g.completedAt)
    .sort(
      (a, b) =>
        (a.deadline ?? '9999-12-31').localeCompare(b.deadline ?? '9999-12-31') ||
        a.order - b.order ||
        a.id.localeCompare(b.id),
    )
  if (activeGoals.length > 0) {
    const goalViews = new Map(buildGoalsSnapshot(dataset).views.map(view => [view.goal.id, view]))
    lines.push('Active goals:')
    for (const goal of activeGoals.slice(0, 20)) {
      const area = sphereNameById.get(goal.sphereId)
      const prog = formatGoalProgress(goalViews.get(goal.id)!, today)
      const meta = [
        area ? compactText(area, 24) : null,
        goal.horizon === 'vector' ? 'long-term direction' : goal.deadline ? `due ${goal.deadline}` : null,
        prog || null,
      ]
        .filter(Boolean)
        .join(', ')
      lines.push(`- ${compactText(goal.title, 70)}${meta ? ` (${meta})` : ''}`)
    }
  }

  // 4. Active projects (omit completed)
  if (activeProjects.length > 0) {
    for (const mode of lifecycles) {
      const group = activeProjects.filter(p => getProjectLifecycle(p) === mode)
        .sort((a, b) => (a.deadline ?? '9999-12-31').localeCompare(b.deadline ?? '9999-12-31') || a.order - b.order || byId(a, b))
      if (!group.length) continue
      lines.push(`Projects (${mode}):`)
      for (const project of group.slice(0, 8)) {
        const state = graph.project(project.id)
        const reasons = state.blockedBy.slice(0, 2).map(blocker => compactText(blocker.title, 45))
        const meta = [state.state, project.deadline ? `due ${project.deadline}` : null, ...reasons].filter(Boolean).join(', ')
        lines.push(`- ${compactText(project.title, 65)} (${meta})`)
      }
    }
  }

  // 5. Routines
  const routines = [...dataset.routines].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
  )
  if (routines.length > 0) {
    lines.push('Routines:')
    for (const routine of routines.slice(0, 20)) {
      const cadence = routine.kind === 'weekly' ? `weekly ${routine.weeklyTarget ?? 1}x` : 'daily'
      lines.push(`- ${compactText(routine.title, 60)} (${cadence})`)
    }
  }

  // 6. Shift templates, assigned shifts, and events for next 14 days
  const shiftTemplates = [...dataset.shiftTemplates].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  )
  const upcomingShifts = dataset.shifts
    .filter(s => s.startDate >= today && s.startDate <= horizonEnd)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id))
  const upcomingEvents = eventsInRange(dataset.events, today, horizonEnd, timeZone).sort(
    (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title) || a.occurrenceId.localeCompare(b.occurrenceId),
  )

  if (shiftTemplates.length > 0 || upcomingShifts.length > 0 || upcomingEvents.length > 0) {
    lines.push(`Next 14 days (${today}..${horizonEnd}):`)
    if (shiftTemplates.length > 0) {
      const tplText = shiftTemplates
        .slice(0, 8)
        .map(t => (t.kind === 'dayMark'
          ? `${compactText(t.label, 20)} [dayMark]`
          : `${compactText(t.label, 20)} ${t.startTime}-${t.endTime}${t.endDayOffset ? '+1d' : ''}`))
        .join('; ')
      lines.push(`- Shift patterns: ${tplText}`)
    }
    if (upcomingShifts.length > 0) {
      const shiftText = upcomingShifts
        .slice(0, 14)
        .map(s => `${s.startDate}:${compactText(s.label, 20)}`)
        .join(', ')
      lines.push(`- Shifts: ${shiftText}`)
    }
    for (const ev of upcomingEvents.slice(0, 20)) {
      const when =
        ev.timing.kind === 'allDay'
          ? 'all-day'
          : `${Temporal.Instant.from(ev.timing.startInstant).toZonedDateTimeISO(timeZone).toPlainTime().toString({ smallestUnit: 'minute' })}`
      lines.push(`- Event ${ev.date} ${when}: ${compactText(ev.title, 60)}`)
    }
  }

  // 7. Wishes in progress (title & urgency only; omit purchased)
  const activeWishes = dataset.wishes
    .filter(w => !w.purchasedAt)
    .sort(
      (a, b) =>
        URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency] ||
        a.order - b.order ||
        a.id.localeCompare(b.id),
    )
  if (activeWishes.length > 0) {
    lines.push('Wishes in progress:')
    for (const wish of activeWishes.slice(0, 25)) {
      lines.push(`- ${compactText(wish.title, 60)} (${graph.wish(wish.id).state}, ${wish.urgency})`)
    }
  }

  // 8. Learning portal summary (courses and stages/levels only)
  const activeLearningTracks = dataset.learningTracks.filter(t => t.status === 'active')
  if (activeLearningTracks.length > 0) {
    lines.push('Learning portal:')
    for (const track of activeLearningTracks.slice(0, 10)) {
      const levels = dataset.learningLevels.filter(l => l.trackId === track.id).sort((a, b) => a.order - b.order)
      const doneLevels = levels.filter(l => Boolean(l.completedAt)).length
      const currentLevel = levels.find(l => !l.completedAt) ?? levels[levels.length - 1]
      const levelProgress = levels.length > 0 ? `${doneLevels}/${levels.length} levels` : ''
      const currentLabel = currentLevel
        ? (currentLevel.code ? `${currentLevel.code} · ${compactText(currentLevel.title, 40)}` : compactText(currentLevel.title, 48))
        : ''
      const meta = [levelProgress, currentLabel].filter(Boolean).join(', ')
      lines.push(`- ${compactText(track.title, 56)}${meta ? ` (${meta})` : ''}`)
    }
  }

  const raw = lines.join('\n')
  if (raw.length <= PROFILE_MAX_CHARS) return raw

  const out: string[] = []
  let len = 0
  for (const line of lines) {
    const nextLen = len + (out.length > 0 ? 1 : 0) + line.length
    if (nextLen > PROFILE_MAX_CHARS - 2) break
    out.push(line)
    len = nextLen
  }
  return `${out.join('\n')}\n…`
}

let cachedHash: string | null = null
let cachedProfileText = ''

export function buildCachedProfile(dataset: Dataset, today: string): { text: string; hash: string } {
  const hash = computeProfileInputDigest(dataset, today)
  if (cachedHash === hash) {
    return { text: cachedProfileText, hash }
  }
  const text = buildProfile(dataset, today)
  cachedHash = hash
  cachedProfileText = text
  return { text, hash }
}

export function resetProfileCacheForTests(): void {
  cachedHash = null
  cachedProfileText = ''
}

export interface FirstTurnSnapshot {
  today: string
  timeZone: string
  tableCounts: Record<string, number>
  timeline7d: Array<{
    kind: string
    id: string
    taskId?: string
    title: string
    startInstant: string
    endInstant: string
  }>
  allDayEvents7d: Array<{ id: string; date: string; title: string }>
  events: Array<{ id: string; date: string; title: string; kind: string }>
  readyTasks: Array<{
    id: string
    title: string
    durationMinutes: number
    context: string | null
    stepSize: string | null
    deadline: string | null
    projectContext: string | null
  }>
  folders: Array<{ id: string; title: string; sphereId: string | null }>
  activeProjects: Array<{
    id: string
    title: string
    lifecycle: string
    deadline: string | null
  }>
  activeSpheres: Array<{ id: string; name: string; tenDescription: string }>
  goals: Array<{ id: string; title: string; sphereId: string; deadline: string | null }>
  routines: Array<{ id: string; title: string; kind: string }>
  wishes: Array<{ id: string; title: string; urgency: string }>
  shiftTemplates: Array<{ id: string; kind?: 'shift' | 'dayMark'; label: string; startTime: string; endTime: string }>
  learningTracks: Array<{
    id: string
    title: string
    folderId: string | null
    goalId: string | null
    routineId: string | null
    status: string
    levels: Array<{ id: string; code: string | null; title: string; completed: boolean }>
  }>
}

export async function buildFirstTurnSnapshot(
  db: PlannerDatabase,
  today: string,
  timeZone: string,
): Promise<FirstTurnSnapshot> {
  const rangeStart = addDays(today, -1)
  const rangeEnd = addDays(today, 7)
  const [
    timeline,
    board,
    folders,
    projects,
    spheres,
    events,
    goals,
    routines,
    wishes,
    shiftTemplates,
    shiftsCount,
    stagesCount,
    wishFoldersCount,
    balanceEntriesCount,
    routineMarksCount,
    taskPlacementsCount,
    learningTracks,
    learningLevels,
    learningTopicsCount,
  ] = await Promise.all([
    readTimeline(db, rangeStart, rangeEnd, timeZone),
    readTaskBoard(db, today),
    db.entity('folders').toArray(),
    db.entity('projects').toArray(),
    db.entity('spheres').toArray(),
    db.entity('events').toArray(),
    db.entity('goals').toArray(),
    db.entity('routines').toArray(),
    db.entity('wishes').toArray(),
    db.entity('shiftTemplates').toArray(),
    db.entity('shifts').count(),
    db.entity('stages').count(),
    db.entity('wishFolders').count(),
    db.entity('balanceEntries').count(),
    db.entity('routineMarks').count(),
    db.entity('taskPlacements').count(),
    db.entity('learningTracks').toArray(),
    db.entity('learningLevels').toArray(),
    db.entity('learningTopics').count(),
  ])

  const sortedEvents = [...events].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const levelsByTrack = new Map<string, typeof learningLevels>()
  for (const level of learningLevels) {
    const group = levelsByTrack.get(level.trackId)
    if (group) group.push(level)
    else levelsByTrack.set(level.trackId, [level])
  }
  const snapshotLearningTracks = [...learningTracks]
    .filter(track => track.status !== 'archived')
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .slice(0, 20)
    .map(track => ({
      id: track.id,
      title: compactText(track.title, 70),
      folderId: track.folderId,
      goalId: track.goalId ?? null,
      routineId: track.routineId ?? null,
      status: track.status,
      levels: [...(levelsByTrack.get(track.id) ?? [])]
        .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .slice(0, 15)
        .map(level => ({
          id: level.id,
          code: level.code,
          title: compactText(level.title, 60),
          completed: Boolean(level.completedAt),
        })),
    }))

  return {
    today,
    timeZone,
    tableCounts: {
      tasks: board.all.length,
      taskPlacements: taskPlacementsCount,
      folders: folders.length,
      projects: projects.length,
      stages: stagesCount,
      events: events.length,
      goals: goals.length,
      spheres: spheres.length,
      balanceEntries: balanceEntriesCount,
      wishes: wishes.length,
      wishFolders: wishFoldersCount,
      routines: routines.length,
      routineMarks: routineMarksCount,
      shifts: shiftsCount,
      shiftTemplates: shiftTemplates.length,
      learningTracks: learningTracks.length,
      learningLevels: learningLevels.length,
      learningTopics: learningTopicsCount,
    },
    timeline7d: timeline.timed.slice(0, 40).map(item => ({
      kind: item.kind,
      id: item.id,
      ...(item.taskId ? { taskId: item.taskId } : {}),
      title: compactText(item.title, 80),
      startInstant: item.startInstant,
      endInstant: item.endInstant,
    })),
    allDayEvents7d: timeline.allDay.slice(0, 20).map(ev => ({
      id: ev.id,
      date: ev.date,
      title: compactText(ev.title, 80),
    })),
    events: sortedEvents.slice(0, 40).map(ev => ({
      id: ev.id,
      date: ev.date,
      title: compactText(ev.title, 70),
      kind: ev.timing.kind,
    })),
    readyTasks: board.ready.slice(0, 35).map(v => ({
      id: v.task.id,
      title: compactText(v.task.title, 80),
      durationMinutes: v.task.defaultDurationMinutes,
      context: v.task.context ?? null,
      stepSize: v.task.stepSize ?? null,
      deadline: v.task.deadline,
      projectContext: v.context,
    })),
    folders: folders.slice(0, 30).map(f => ({
      id: f.id,
      title: compactText(f.title, 60),
      sphereId: f.sphereId ?? null,
    })),
    activeProjects: projects
      .filter(p => !['completed', 'archived'].includes(getProjectLifecycle(p)))
      .slice(0, 25)
      .map(p => ({
        id: p.id,
        title: compactText(p.title, 80),
        lifecycle: getProjectLifecycle(p),
        deadline: p.deadline,
      })),
    activeSpheres: spheres
      .filter(s => !s.archivedAt)
      .map(s => ({ id: s.id, name: compactText(s.name, 60), tenDescription: compactText(s.tenDescription, 140) })),
    goals: goals
      .filter(g => !g.archivedAt && !g.completedAt)
      .slice(0, 30)
      .map(g => ({
        id: g.id,
        title: compactText(g.title, 70),
        sphereId: g.sphereId,
        deadline: g.deadline,
      })),
    routines: routines.slice(0, 30).map(r => ({
      id: r.id,
      title: compactText(r.title, 60),
      kind: r.kind,
    })),
    wishes: wishes
      .filter(w => !w.purchasedAt)
      .slice(0, 30)
      .map(w => ({
        id: w.id,
        title: compactText(w.title, 60),
        urgency: w.urgency,
      })),
    shiftTemplates: shiftTemplates.slice(0, 15).map(tpl => ({
      id: tpl.id,
      ...(tpl.kind === 'dayMark' ? { kind: 'dayMark' as const } : {}),
      label: compactText(tpl.label, 30),
      startTime: tpl.startTime,
      endTime: tpl.endTime,
    })),
    learningTracks: snapshotLearningTracks,
  }
}
