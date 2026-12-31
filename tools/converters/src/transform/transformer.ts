// Modified in the jmoraispk/openweight fork; see CHANGES.md
import type {
  ExerciseLog,
  SetLog,
} from '@openweight/sdk'
import { hasOffset, parseDateIn } from './date.js'
import { parseDuration } from './duration.js'
import { normalizeSetType } from './set-type.js'
import type { IntermediateRow, ConversionWarning, ConvertedWorkout } from '../types.js'

interface TransformResult {
  workouts: ConvertedWorkout[]
  warnings: ConversionWarning[]
}

export interface TransformOptions {
  /** Start of every workout id, so that ids from different apps cannot clash. */
  idPrefix?: string
  /** Where the workouts took place, for dates without an offset. */
  timeZone?: string
}
/**
 * Transform intermediate rows into WorkoutLog objects.
 * Groups by workout (date + name), then by exercise, builds sets.
 */
export function transformRows(
  rows: IntermediateRow[],
  { idPrefix = 'workout', timeZone }: TransformOptions = {}
): TransformResult {
  const warnings: ConversionWarning[] = []
  const dateWarnings = new Map<string, number>()
  let timesWithoutZone = false
  // Group rows by workout identity (date + name)
  // Normalize grouping key so equivalent instants (e.g. different TZ offsets) group together
  const workoutGroups = new Map<string, { date: string; id: string; rows: IntermediateRow[] }>()
  for (const row of rows) {
    const zone = row.timeZone ?? timeZone
    const date = parseDateIn(row.rawDate, zone, (message) => {
      if (!dateWarnings.has(message)) dateWarnings.set(message, row.sourceRow)
    })
    if (!date) {
      warnings.push({
        type: 'skipped_row',
        message: `Could not parse date: "${row.rawDate}"`,
        sourceRow: row.sourceRow,
      })
      continue
    }
    if (!zone && !hasOffset(row.rawDate)) timesWithoutZone = true

    // Normalize to UTC ISO string for grouping so identical instants share a key
    const normalizedDate = new Date(date).toISOString()
    const key = `${normalizedDate}|${row.workoutName ?? ''}|${row.workoutId ?? ''}`
    const existing = workoutGroups.get(key)
    if (existing) {
      existing.rows.push(row)
    } else {
      // The id uses the local time as the file writes it, so it does not depend on the timeZone option
      const start = hasOffset(row.rawDate) ? normalizedDate : parseDateIn(row.rawDate) ?? date
      const id = `${idPrefix}:${row.workoutId ?? start.replace(/(\.000)?Z$/, '')}`
      workoutGroups.set(key, { date, id, rows: [row] })
    }
  }

  for (const [message, sourceRow] of dateWarnings) warnings.push({ type: 'parse', message, sourceRow })
  if (timesWithoutZone) {
    warnings.push({
      type: 'parse',
      message: 'The file gives local times without a time zone: they were written as if they were UTC (set timeZone to record the real offset)',
    })
  }

  const workouts: ConvertedWorkout[] = []
  for (const [, group] of workoutGroups) {
    const { date: dateStr, id, rows: groupRows } = group
    const workoutName = groupRows[0].workoutName
    const firstRow = groupRows[0]

    // Build exercises
    // Grouped by the app's own name: two of its exercises can share one normalized name
    const exerciseMap = new Map<string, { rows: IntermediateRow[]; order: number }>()
    let exerciseOrder = 0
    for (const row of groupRows) {
      const exerciseKey = row.sourceExerciseId ?? row.sourceExerciseName ?? row.exerciseName
      const existing = exerciseMap.get(exerciseKey)
      if (existing) {
        existing.rows.push(row)
      } else {
        exerciseMap.set(exerciseKey, { rows: [row], order: exerciseOrder++ })
      }
    }

    const exercises: ExerciseLog[] = []
    const supersetIds = new Map<string, number>()
    for (const { rows: exRows, order } of exerciseMap.values()) {
      const { exerciseName, sourceExerciseName, sourceExerciseId, category } = exRows[0]
      const sets: SetLog[] = []
      let previousSet: SetLog | null = null
      for (const row of exRows) {
        if (row.kind === 'note') continue
        if (row.kind === 'rest') {
          const rest = Math.round(row.durationSeconds ?? 0)
          if (previousSet && rest > 0) previousSet.restSeconds = rest
          continue
        }

        const set: SetLog = {}
        if (row.reps !== undefined && row.reps > 0) set.reps = row.reps
        if (row.weight !== undefined && row.weight > 0) {
          set.weight = row.weight
          if (row.weightUnit) set.unit = row.weightUnit
        }
        if (row.durationSeconds !== undefined && row.durationSeconds > 0) set.durationSeconds = Math.round(row.durationSeconds)
        if (row.distance !== undefined && row.distance > 0) {
          set.distance = row.distance
          if (row.distanceUnit) set.distanceUnit = row.distanceUnit
        }
        const restSeconds = Math.round(row.restSeconds ?? 0)
        if (restSeconds > 0) set.restSeconds = restSeconds
        if (row.rpe !== undefined && row.rpe > 0) set.rpe = row.rpe
        if (row.rir !== undefined) set.rir = row.rir
        if (row.side) set.side = row.side
        if (row.setNotes) set.notes = row.setNotes

        const setType = normalizeSetType(row.rawSetType)
        if (setType.type) set.type = setType.type
        if (setType.toFailure) set.toFailure = true

        // Sanitize: reject sets with invalid field values
        const sanitized = sanitizeSet(set, row.sourceRow, warnings)
        previousSet = sanitized
        if (sanitized) sets.push(sanitized)
      }

      // Drop exercises with no valid sets
      if (sets.length === 0) {
        warnings.push({
          type: 'parse',
          message: `Exercise "${exerciseName}" dropped: no valid sets after sanitization`,
          sourceRow: exRows[0].sourceRow,
        })
        continue
      }

      const exerciseLog: ExerciseLog = {
        exercise: {
          name: exerciseName,
          ...(sourceExerciseName && sourceExerciseName !== exerciseName ? { sourceName: sourceExerciseName } : {}),
          ...(sourceExerciseId ? { sourceId: sourceExerciseId } : {}),
          ...(category ? { category } : {}),
        },
        sets,
        order: order + 1,
      }

      // Keep every different note (some apps repeat one note on each row)
      const notes = new Set(exRows.map((r) => r.exerciseNotes).filter(Boolean))
      if (notes.size > 0) exerciseLog.notes = [...notes].join('\n')

      // Add superset ID if present
      const supersetRow = exRows.find((r) => r.supersetId)
      if (supersetRow?.supersetId) {
        // Apps count from 0 or use random ids; the format counts from 1
        const supersetNum = supersetIds.get(supersetRow.supersetId) ?? supersetIds.size + 1
        supersetIds.set(supersetRow.supersetId, supersetNum)
        exerciseLog.supersetId = supersetNum
      }

      exercises.push(exerciseLog)
    }

    // Drop workouts with no valid exercises
    if (exercises.length === 0) {
      warnings.push({
        type: 'parse',
        message: `Workout on ${dateStr} dropped: no valid exercises after sanitization`,
      })
      continue
    }

    const workout: ConvertedWorkout = {
      id,
      date: dateStr,
      exercises,
    }

    if (workoutName) workout.name = workoutName
    const workoutNotes = groupRows.find((r) => r.workoutNotes)?.workoutNotes
    if (workoutNotes) workout.notes = workoutNotes
    if (firstRow.updatedAt) workout.updatedAt = firstRow.updatedAt

    // Parse workout duration
    const duration = parseWorkoutDuration(firstRow, warnings, timeZone)
    if (duration !== undefined) workout.durationSeconds = duration

    workouts.push(workout)
  }

  // Sort workouts by date
  workouts.sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
  makeIdsUnique(workouts)

  return { workouts, warnings }
}

/** Workouts that start at the same moment get their name added, whatever order the file has them in. */
function makeIdsUnique(workouts: ConvertedWorkout[]): void {
  const byId = new Map<string, ConvertedWorkout[]>()
  for (const w of workouts) byId.set(w.id, [...(byId.get(w.id) ?? []), w])
  for (const [id, same] of byId) {
    if (same.length < 2) continue
    const byName = [...same].sort((a, b) => ((a.name ?? '') < (b.name ?? '') ? -1 : 1))
    for (const w of byName.slice(1)) w.id = `${id}|${w.name ?? ''}`
  }
}

function parseWorkoutDuration(
  row: IntermediateRow,
  warnings: ConversionWarning[],
  timeZone?: string
): number | undefined {
  if (!row.rawDuration) return undefined

  const raw = String(row.rawDuration)

  // Handle Hevy's "startTime|endTime" format
  if (raw.includes('|')) {
    const [start, end] = raw.split('|')
    const startDate = new Date(parseDateIn(start, timeZone) ?? NaN)
    const endDate = new Date(parseDateIn(end, timeZone) ?? NaN)
    if (!isNaN(startDate.getTime()) && !isNaN(endDate.getTime())) {
      const diff = Math.round((endDate.getTime() - startDate.getTime()) / 1000)
      if (diff < 0) {
        warnings.push({
          type: 'parse',
          message: 'Workout start time is after end time',
          sourceRow: row.sourceRow,
        })
        return undefined
      }
      if (diff === 0) {
        warnings.push({
          type: 'parse',
          message: 'Workout has zero duration (start equals end)',
          sourceRow: row.sourceRow,
        })
        return undefined
      }
      return diff
    }
    return undefined
  }

  const seconds = parseDuration(raw)
  return seconds === undefined ? undefined : Math.round(seconds)
}

/**
 * Sanitize a set: reject sets with invalid field values or no meaningful data.
 * Returns the set if valid, null if it should be filtered out.
 */
function sanitizeSet(set: SetLog, sourceRow: number, warnings: ConversionWarning[]): SetLog | null {
  // Reject sets with no meaningful fields (empty set)
  const hasMeaningfulField = set.reps !== undefined
    || set.weight !== undefined
    || set.distance !== undefined
    || set.durationSeconds !== undefined
  if (!hasMeaningfulField) {
    warnings.push({
      type: 'parse',
      message: 'Empty set filtered out (no reps, weight, distance, or duration)',
      sourceRow,
    })
    return null
  }

  // Strip individual fields that are out of range rather than rejecting the whole set.
  // The transformer pre-filters weight/distance/duration > 0 before calling sanitizeSet,
  // so the <= 0 branches here are defense-in-depth for future call sites.
  if (set.weight !== undefined && (!Number.isFinite(set.weight) || set.weight <= 0)) {
    warnings.push({
      type: 'parse',
      message: `Invalid weight ${set.weight} stripped from set`,
      sourceRow,
    })
    delete set.weight
    delete set.unit
  }
  if (set.reps !== undefined && (!Number.isFinite(set.reps) || set.reps < 0 || !Number.isInteger(set.reps))) {
    warnings.push({
      type: 'parse',
      message: `Invalid reps ${set.reps} stripped from set`,
      sourceRow,
    })
    delete set.reps
  }
  if (set.distance !== undefined && (!Number.isFinite(set.distance) || set.distance <= 0)) {
    warnings.push({
      type: 'parse',
      message: `Invalid distance ${set.distance} stripped from set`,
      sourceRow,
    })
    delete set.distance
    delete set.distanceUnit
  }
  if (set.durationSeconds !== undefined && (!Number.isFinite(set.durationSeconds) || set.durationSeconds <= 0)) {
    warnings.push({
      type: 'parse',
      message: `Invalid duration ${set.durationSeconds} stripped from set`,
      sourceRow,
    })
    delete set.durationSeconds
  }
  if (set.rpe !== undefined && (!Number.isFinite(set.rpe) || set.rpe < 0 || set.rpe > 10)) {
    warnings.push({
      type: 'parse',
      message: `RPE ${set.rpe} outside valid range 0-10, stripped from set`,
      sourceRow,
    })
    delete set.rpe
  }

  if (set.rir !== undefined && (!Number.isInteger(set.rir) || set.rir < 0)) {
    warnings.push({
      type: 'parse',
      message: `RIR ${set.rir} is not a whole number, stripped from set`,
      sourceRow,
    })
    delete set.rir
  }

  // After stripping invalid fields, re-check if the set still has meaningful data
  const stillMeaningful = set.reps !== undefined
    || set.weight !== undefined
    || set.distance !== undefined
    || set.durationSeconds !== undefined
  if (!stillMeaningful) {
    warnings.push({
      type: 'parse',
      message: 'Set filtered out: no valid fields remaining after sanitization',
      sourceRow,
    })
    return null
  }

  return set
}
