import { z } from 'zod'
import { TaskSchema, intervalFields, schemas } from './schemas'
import type { TableName } from './types'

const missionTaskFields = {
  dependsOnTaskIds: TaskSchema.shape.dependsOnTaskIds,
  unlockAt: TaskSchema.shape.unlockAt,
  waitingOn: TaskSchema.shape.waitingOn,
  followUpAt: TaskSchema.shape.followUpAt,
  blockedByWishId: TaskSchema.shape.blockedByWishId,
  context: TaskSchema.shape.context,
  stepSize: TaskSchema.shape.stepSize,
}
export const taskEditInput = z.strictObject({
  title: TaskSchema.shape.title.optional(),
  energy: TaskSchema.shape.energy,
  subtasks: TaskSchema.shape.subtasks.removeDefault().optional(),
  isReady: TaskSchema.shape.isReady.removeDefault().optional(),
  defaultDurationMinutes: TaskSchema.shape.defaultDurationMinutes.removeDefault().optional(),
  measure: TaskSchema.shape.measure.removeDefault().optional(),
  deadline: TaskSchema.shape.deadline.removeDefault().optional(),
  order: TaskSchema.shape.order.removeDefault().optional(),
  listOrder: TaskSchema.shape.listOrder,
  listFolderId: TaskSchema.shape.listFolderId,
  ...missionTaskFields,
})
export const taskCreateInput = taskEditInput.extend({
  title: TaskSchema.shape.title,
  projectId: TaskSchema.shape.projectId.removeDefault().optional(),
  stageId: TaskSchema.shape.stageId.removeDefault().optional(),
})
export const intervalInput = z.strictObject(intervalFields)
export const containerName = z.enum(['folders', 'projects', 'stages', 'goals', 'spheres', 'wishFolders', 'shiftTemplates'])
export function checkGenericInput(table: TableName, input: unknown) {
  const shape = schemas[table].shape
  const allowed = Object.fromEntries(Object.entries(shape).filter(([key]) => !['id', 'createdAt', 'updatedAt', 'schemaVersion'].includes(key)))
  // The full entity is validated again after merging; this boundary prevents metadata injection.
  return z.strictObject(allowed).partial().parse(input)
}
