import type { z } from 'zod'
import type { schemas, MeasureSchema, TaskSubtaskSchema, ProjectBlockerRefSchema, BLOCKER_ENTITY_KINDS } from './schemas'
export type TableName = keyof typeof schemas
export type Entities = { [K in TableName]: z.output<(typeof schemas)[K]> }
export type Inputs = { [K in TableName]: Omit<z.input<(typeof schemas)[K]>, 'id' | 'createdAt' | 'updatedAt' | 'schemaVersion'> }
export type Dataset = { [K in TableName]: Entities[K][] }
export type LifeArea = Entities['spheres']
export type BalanceAssessment = Entities['balanceEntries']
export type Goal = Entities['goals']
export type Folder = Entities['folders']
export type Project = Entities['projects']
export type Stage = Entities['stages']
export type Task = Entities['tasks']
export type TaskSubtask = z.output<typeof TaskSubtaskSchema>
export type BlockerEntityKind = (typeof BLOCKER_ENTITY_KINDS)[number]
export type ProjectBlockerRef = z.output<typeof ProjectBlockerRefSchema>
export type TaskPlacement = Entities['taskPlacements']
export type ShiftTemplate = Entities['shiftTemplates']
export type ShiftAssignment = Entities['shifts']
export type Event = Entities['events']
export type WishFolder = Entities['wishFolders']
export type Wish = Entities['wishes']
export type Routine = Entities['routines']
export type RoutineMark = Entities['routineMarks']
export type AppSettings = Entities['settings']
export type Measure = z.output<typeof MeasureSchema>
