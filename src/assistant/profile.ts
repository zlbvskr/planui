import { Temporal } from '@js-temporal/polyfill'
import type { PlannerDatabase } from '../data/database'
import { readTaskBoard } from '../data/task-board'
import { readTimeline } from '../data/timeline'
import { balanceFocusLists, latestAssessmentsBySphere, sphereAssessmentHistory } from '../domain/balance'
import { goalProgressDetail, projectProgressDetail } from '../domain/progress'
import type { Dataset, Goal, Project, Wish } from '../domain/types'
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

function formatGoalProgress(goal: Goal, dataset: Dataset, today: string): string {
  const projectMap = new Map(dataset.projects.map(p => [p.id, p]))
  const tasksByProject = new Map<string, Dataset['tasks']>()
  for (const task of dataset.tasks) {
    if (!task.projectId) continue
    const arr = tasksByProject.get(task.projectId) ?? []
    arr.push(task)
    tasksByProject.set(task.projectId, arr)
  }

  let ratio: number | null = null
  if (goal.finance) {
    ratio = goal.finance.targetAmount > 0 ? goal.finance.currentAmount / goal.finance.targetAmount : 0
  } else if (goal.projectId) {
    const project = projectMap.get(goal.projectId)
    if (project) {
      ratio = projectProgressDetail(project, tasksByProject.get(project.id) ?? []).ratio
    }
  } else if (goal.folderId) {
    const detail = goalProgressDetail(goal, dataset.folders)
    if (detail.progress !== null) {
      ratio = detail.progress
    } else {
      const folderTasks = dataset.projects
        .filter(p => p.folderId === goal.folderId && (!goal.folderActiveOnly || p.status === 'active'))
        .flatMap(p => tasksByProject.get(p.id) ?? [])
      if (folderTasks.length > 0) {
        ratio = folderTasks.filter(t => t.completedAt !== null).length / folderTasks.length
      }
    }
  } else {
    ratio = goalProgressDetail(goal, dataset.folders).progress
  }

  const pct = ratio !== null ? `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%` : null
  const pace = goalPace(goal, ratio !== null ? Math.min(1, Math.max(0, ratio)) : null, today, 'uk')
  return [pct, pace ? pace.kind : null].filter(Boolean).join(', ')
}

function resolveBlockerSummary(project: Project, dataset: Dataset): string | null {
  if (project.blockerRef) {
    const { kind, id } = project.blockerRef
    if (kind === 'goals') {
      const g = dataset.goals.find(item => item.id === id)
      if (g) return `blocked by goal "${compactText(g.title, 40)}"`
    } else if (kind === 'projects') {
      const p = dataset.projects.find(item => item.id === id)
      if (p) return `blocked by project "${compactText(p.title, 40)}"`
    } else if (kind === 'tasks') {
      const t = dataset.tasks.find(item => item.id === id)
      if (t) return `blocked by task "${compactText(t.title, 40)}"`
    }
  }
  if (project.blocker && project.blocker.trim().length > 0) {
    return `blocker: ${compactText(project.blocker, 60)}`
  }
  return null
}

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
        }
      : null,
    spheres: dataset.spheres
      .filter(s => !s.archivedAt)
      .map(s => [s.id, s.name, s.order, s.tenDescription, s.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    balance: dataset.balanceEntries
      .map(e => [e.id, e.sphereId, e.score, e.assessedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    goals: dataset.goals
      .filter(g => !g.archivedAt && !g.completedAt)
      .map(g => [g.id, g.title, g.deadline, g.updatedAt, g.finance?.currentAmount, g.measure])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    projects: dataset.projects
      .filter(p => p.status !== 'completed')
      .map(p => [p.id, p.title, p.status, p.priority, p.deadline, p.blocker, p.blockerRef, p.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    tasksDone: dataset.tasks.filter(t => t.completedAt !== null).length,
    tasksTotal: dataset.tasks.length,
    routines: dataset.routines
      .map(r => [r.id, r.title, r.kind, r.weeklyTarget])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    shiftTemplates: dataset.shiftTemplates
      .map(t => [t.id, t.label, t.startTime, t.endTime, t.endDayOffset])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    shifts: dataset.shifts
      .filter(s => s.startDate >= today && s.startDate <= horizonEnd)
      .map(s => [s.id, s.startDate, s.label, s.startInstant, s.endInstant])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[0]).localeCompare(String(b[0]))),
    events: dataset.events
      .map(e => [e.id, e.title, e.date, e.timing, e.recurrence])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    wishes: dataset.wishes
      .filter(w => !w.purchasedAt)
      .map(w => [w.id, w.title, w.urgency])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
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
        ? `10="${compactText(sphere.tenDescription, 90)}"`
        : null
      const parts = [scorePart, trendPart, focusTag, tenPart].filter(Boolean).join('; ')
      lines.push(`- ${compactText(sphere.name, 48)} (${parts})`)
    }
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
    lines.push('Active goals:')
    for (const goal of activeGoals.slice(0, 20)) {
      const area = sphereNameById.get(goal.sphereId)
      const prog = formatGoalProgress(goal, dataset, today)
      const meta = [
        area ? compactText(area, 24) : null,
        goal.deadline ? `due ${goal.deadline}` : null,
        prog || null,
      ]
        .filter(Boolean)
        .join(', ')
      lines.push(`- ${compactText(goal.title, 70)}${meta ? ` (${meta})` : ''}`)
    }
  }

  // 4. Active projects (omit completed)
  const activeProjects = dataset.projects
    .filter(p => p.status !== 'completed')
    .sort(
      (a, b) =>
        (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) ||
        a.priority - b.priority ||
        (a.deadline ?? '9999-12-31').localeCompare(b.deadline ?? '9999-12-31') ||
        a.order - b.order ||
        a.id.localeCompare(b.id),
    )
  if (activeProjects.length > 0) {
    lines.push('Projects:')
    for (const project of activeProjects.slice(0, 25)) {
      const blocker = resolveBlockerSummary(project, dataset)
      const meta = [
        project.status,
        `P${project.priority}`,
        project.deadline ? `due ${project.deadline}` : null,
        blocker,
      ]
        .filter(Boolean)
        .join(', ')
      lines.push(`- ${compactText(project.title, 65)} (${meta})`)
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
        .map(t => `${compactText(t.label, 20)} ${t.startTime}-${t.endTime}${t.endDayOffset ? '+1d' : ''}`)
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
      lines.push(`- ${compactText(wish.title, 60)} (${wish.urgency})`)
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
  timeline7d: Array<{
    kind: string
    id: string
    taskId?: string
    title: string
    startInstant: string
    endInstant: string
  }>
  allDayEvents7d: Array<{ id: string; date: string; title: string }>
  readyTasks: Array<{
    id: string
    title: string
    durationMinutes: number
    energy: string | null
    deadline: string | null
    context: string | null
  }>
  activeProjects: Array<{
    id: string
    title: string
    status: string
    priority: number
    deadline: string | null
  }>
  activeSpheres: Array<{ id: string; name: string }>
}

export async function buildFirstTurnSnapshot(
  db: PlannerDatabase,
  today: string,
  timeZone: string,
): Promise<FirstTurnSnapshot> {
  const rangeStart = addDays(today, -1)
  const rangeEnd = addDays(today, 7)
  const [timeline, board, projects, spheres] = await Promise.all([
    readTimeline(db, rangeStart, rangeEnd, timeZone),
    readTaskBoard(db),
    db.entity('projects').toArray(),
    db.entity('spheres').toArray(),
  ])

  return {
    today,
    timeZone,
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
    readyTasks: board.ready.slice(0, 35).map(v => ({
      id: v.task.id,
      title: compactText(v.task.title, 80),
      durationMinutes: v.task.defaultDurationMinutes,
      energy: v.task.energy,
      deadline: v.task.deadline,
      context: v.context,
    })),
    activeProjects: projects
      .filter(p => p.status !== 'completed')
      .slice(0, 25)
      .map(p => ({
        id: p.id,
        title: compactText(p.title, 80),
        status: p.status,
        priority: p.priority,
        deadline: p.deadline,
      })),
    activeSpheres: spheres
      .filter(s => !s.archivedAt)
      .map(s => ({ id: s.id, name: compactText(s.name, 60) })),
  }
}
