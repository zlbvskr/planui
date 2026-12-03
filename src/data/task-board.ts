import type { PlannerDatabase } from './database'
import type { Task, TaskPlacement } from '../domain/types'
import { readyTasks } from '../domain/selectors'

export type TaskView = { task:Task; placement:TaskPlacement|null; context:string|null; color:string|null }
export async function readTaskBoard(db:PlannerDatabase) {
  return db.transaction('r',['tasks','taskPlacements','projects','stages','folders'],async () => {
    const [tasks,placements,projects,stages,folders] = await Promise.all([
      db.entity('tasks').toArray(),db.entity('taskPlacements').where('activeTaskId').above('').toArray(),
      db.entity('projects').toArray(),db.entity('stages').toArray(),db.entity('folders').toArray(),
    ])
    const projectMap = new Map(projects.map(p => [p.id,p])), stageMap = new Map(stages.map(s => [s.id,s])), folderMap = new Map(folders.map(f => [f.id,f]))
    const active = new Map(placements.map(p => [p.taskId,p]))
    const readyIds = new Set(readyTasks(tasks,placements).map(t => t.id))
    const all:TaskView[] = tasks.map(task => {
      const project = task.projectId ? projectMap.get(task.projectId) : null
      const stage = task.stageId ? stageMap.get(task.stageId) : null
      return {task,placement:active.get(task.id) ?? null,context:[project?.title,stage?.title].filter(Boolean).join(' · ') || null,color:project?.folderId ? folderMap.get(project.folderId)?.color ?? null : null}
    }).sort((a,b) => a.task.order-b.task.order || a.task.createdAt.localeCompare(b.task.createdAt) || a.task.id.localeCompare(b.task.id))
    return { all,ready:all.filter(v => readyIds.has(v.task.id)),projectTasks:all.filter(v => v.task.projectId && !v.task.completedAt) }
  })
}
