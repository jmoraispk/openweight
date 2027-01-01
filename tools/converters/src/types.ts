// Modified in the jmoraispk/openweight fork; see CHANGES.md
import type { WorkoutLog, WeightUnit, DistanceUnit } from '@openweight/sdk'
import type { AIProvider, AIColumnMapping, AIExerciseMapping } from './ai/provider.js'

export type SourceFormat = 'strong' | 'hevy' | 'jefit' | 'opengym'

export interface ConvertOptions {
  format?: SourceFormat
  /** Contents of the exported file: a CSV, openGym's JSON backup, or the text Strong shares. */
  csv: string
  /** Used only where the file states no weight unit. */
  weightUnit?: WeightUnit
  /** Used only where the file states no distance unit. */
  distanceUnit?: DistanceUnit
  /** IANA name such as "Europe/Lisbon": where the workouts took place, for files with local times that do not say. */
  timeZone?: string
  /** Names for openGym's exercises, by id, for those the converter does not know. Its JSON backup has only the ids. */
  exerciseNames?: Record<string, string>
  exerciseMappings?: Record<string, string>
  ai?: AIProvider
  aiModel?: string
}

/** A workout with an id that stays the same when the same workout is exported again. */
export type ConvertedWorkout = WorkoutLog & { id: string }

export interface ConvertResult {
  workouts: ConvertedWorkout[]
  report: ConversionReport
  /** Ids of workouts the app says were deleted (openGym's JSON backup). */
  deletedIds?: string[]
}

export interface IntermediateRow {
  /** What the row describes. A note or a rest timer belongs to the exercise, not to a set of its own. */
  kind?: 'set' | 'note' | 'rest'
  /** The app's own id for the workout, where it has one. */
  workoutId?: string
  updatedAt?: string
  rawDate: string
  /** Where the file says the workout took place. Beats the option. */
  timeZone?: string
  workoutName?: string
  rawDuration?: string | number
  exerciseName: string
  /** The name before normalization. */
  sourceExerciseName?: string
  sourceExerciseId?: string
  category?: string
  setIndex: number
  weight?: number
  weightUnit?: WeightUnit
  reps?: number
  distance?: number
  distanceUnit?: DistanceUnit
  durationSeconds?: number
  /** Rest after this set, in files that give it on the set's own row. */
  restSeconds?: number
  rpe?: number
  rir?: number
  side?: 'left' | 'right'
  setNotes?: string
  rawSetType?: string
  supersetId?: string
  exerciseNotes?: string
  workoutNotes?: string
  sourceRow: number
}

export interface ColumnMapping {
  sourceColumn: string
  targetField: string | null
  tier: 'exact' | 'fuzzy' | 'ai' | 'unmapped'
  confidence: number
}

/** Reports a problem with the row being parsed. Repeats of one message are counted, not listed. */
export type RowWarning = (message: string) => void

export interface SourceParser {
  format: SourceFormat
  detect(headers: string[]): boolean
  mapColumns(headers: string[]): ColumnMapping[]
  parseRow(
    row: Record<string, string>,
    rowIndex: number,
    options: ConvertOptions,
    warn?: RowWarning
  ): IntermediateRow | null
}

export interface ConversionWarning {
  type: 'unmapped_column' | 'unmapped_exercise' | 'skipped_row' | 'validation' | 'parse'
  message: string
  sourceRow?: number
  details?: string
}

export interface ConversionReport {
  source: SourceFormat
  totalRows: number
  convertedRows: number
  skippedRows: number
  workoutCount: number
  exerciseCount: number
  columnMappings: ColumnMapping[]
  unmappedExercises: string[]
  warnings: ConversionWarning[]
  aiColumnMappings?: AIColumnMapping[]
  aiExerciseSuggestions?: AIExerciseMapping[]
}

export interface ParsedCSV {
  headers: string[]
  rows: Record<string, string>[]
}
