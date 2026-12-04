import { z } from 'zod'
import { TaskSchema, intervalFields, schemas } from './schemas'
import type { TableName } from './types'

export const taskCreateInput = z.strictObject(TaskSchema.shape).pick({ title: true, projectId: true, stageId: true, isReady: true, energy: true, subtasks: true, defaultDurationMinutes: true, measure: true, deadline: true, order: true }).partial().required({ title: true })
export const taskEditInput = z.strictObject({
  title: TaskSchema.shape.title.optional(),
  energy: TaskSchema.shape.energy.removeDefault().optional(),
  subtasks: TaskSchema.shape.subtasks.removeDefault().optional(),
  isReady: TaskSchema.shape.isReady.removeDefault().optional(),
  defaultDurationMinutes: TaskSchema.shape.defaultDurationMinutes.removeDefault().optional(),
  measure: TaskSchema.shape.measure.removeDefault().optional(),
  deadline: TaskSchema.shape.deadline.removeDefault().optional(),
  order: TaskSchema.shape.order.removeDefault().optional(),
})
export const intervalInput = z.strictObject(intervalFields)
export const containerName = z.enum(['folders', 'projects', 'stages', 'goals', 'spheres', 'wishFolders', 'shiftTemplates'])
export function checkGenericInput(table: TableName, input: unknown) {
  const shape = schemas[table].shape
  const allowed = Object.fromEntries(Object.entries(shape).filter(([key]) => !['id', 'createdAt', 'updatedAt', 'schemaVersion'].includes(key)))
  // The full entity is validated again after merging; this boundary prevents metadata injection.
  return z.strictObject(allowed).partial().parse(input)
}
