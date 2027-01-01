/**
 * openGym (https://github.com/DuarteSantos8/openGym): its "Export as CSV" file and its JSON
 * backup. Written against openGym's own exporter and data model at commit 1160bc0.
 */
import { ConvertError } from '../errors.js'
import { mapColumns } from '../mapping/column-mapper.js'
import { normalizeExerciseName } from '../mapping/exercise-names.js'
import builtInNames from '../mapping/opengym-exercises.json' with { type: 'json' }
import { isTimeZone, withOffset } from '../transform/date.js'
import { parseNumber, parseWeightUnit } from '../transform/units.js'
import type {
  SourceParser,
  ColumnMapping,
  ConversionWarning,
  IntermediateRow,
  ConvertOptions,
  RowWarning,
} from '../types.js'

const COLUMNS: Record<string, string> = {
  'date': 'rawDate',
  'start_time': 'rawDate',
  'end_time': 'endTime',
  'workout': 'workoutName',
  'workout_note': 'workoutNotes',
  'exercise': 'exerciseName',
  'exercise_id': 'sourceExerciseId',
  'body_part': 'category',
  'superset_id': 'supersetId',
  'set': 'setIndex',
  'set_type': 'rawSetType',
  'side': 'side',
  'weight': 'weight',
  'unit': 'weightUnit',
  'reps': 'reps',
  'rpe': 'rpe',
  'rir': 'rir',
  'distance_km': 'distance',
  'seconds': 'durationSeconds',
  'note': 'exerciseNotes',
  'set_note': 'setNotes',
}

const REQUIRED_HEADERS = ['date', 'exercise', 'exercise_id', 'set_type']
const SET_TYPES = new Set(['normal', 'warmup', 'drop', 'failure'])

/** openGym puts an apostrophe before text that a spreadsheet would run as a formula. */
const text = (raw: string | undefined): string | undefined =>
  raw?.trim().replace(/^'(?=[=+\-@\t\r])/, '') || undefined

const sideOf = (raw: unknown): IntermediateRow['side'] =>
  raw === 'L' ? 'left' : raw === 'R' ? 'right' : undefined

export const openGymParser: SourceParser = {
  format: 'opengym',

  detect(headers: string[]): boolean {
    return REQUIRED_HEADERS.every((h) => headers.includes(h))
  },

  mapColumns(headers: string[]): ColumnMapping[] {
    return mapColumns(headers, COLUMNS, {})
  },

  parseRow(
    row: Record<string, string>,
    rowIndex: number,
    options: ConvertOptions,
    warn: RowWarning = () => {}
  ): IntermediateRow | null {
    const start = text(row['start_time'])
    const end = text(row['end_time'])
    const rawDate = start ?? text(row['date'])
    const sourceExerciseName = text(row['exercise'])
    if (!rawDate || !sourceExerciseName) return null

    const rawSetType = text(row['set_type'])?.toLowerCase()
    if (rawSetType && !SET_TYPES.has(rawSetType)) {
      warn(`Unknown set_type "${rawSetType}": the set was kept without a set type`)
    }

    let weight = parseNumber(row['weight'], 'weight', warn)
    const statedUnit = text(row['unit'])
    const weightUnit = statedUnit ? parseWeightUnit(statedUnit) : options.weightUnit
    if (statedUnit && !weightUnit && weight) {
      warn(`Unknown weight unit "${statedUnit}": the weight was left out`)
      weight = undefined
    }

    return {
      rawDate,
      workoutName: text(row['workout']),
      rawDuration: start && end ? `${start}|${end}` : undefined,
      exerciseName: normalizeExerciseName(sourceExerciseName, options.exerciseMappings),
      sourceExerciseName,
      sourceExerciseId: text(row['exercise_id']),
      category: text(row['body_part']),
      setIndex: Number(row['set'] || 1),
      weight,
      weightUnit,
      reps: parseNumber(row['reps'], 'reps', warn),
      distance: parseNumber(row['distance_km'], 'distance_km', warn),
      distanceUnit: 'km',
      durationSeconds: parseNumber(row['seconds'], 'seconds', warn),
      rpe: parseNumber(row['rpe'], 'rpe', warn),
      rir: parseNumber(row['rir'], 'rir', warn),
      rawSetType,
      side: sideOf(text(row['side'])),
      setNotes: text(row['set_note']),
      supersetId: text(row['superset_id']),
      exerciseNotes: text(row['note']),
      workoutNotes: text(row['workout_note']),
      sourceRow: rowIndex + 2,
    }
  },
}

// ============================================
// JSON backup
// ============================================

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : [])
const string = (value: unknown): string | undefined =>
  value === undefined || value === null ? undefined : String(value).trim() || undefined
const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined
const round = (value: number): number => Math.round(value * 1e4) / 1e4

export function isOpenGymJson(input: string): boolean {
  if (!/^\uFEFF?\s*\{/.test(input)) return false
  try {
    return Array.isArray(readJson(input).workouts)
  } catch {
    return false
  }
}

function readJson(input: string): Json {
  const parsed: unknown = JSON.parse(input.replace(/^\uFEFF/, ''))
  return isObject(parsed) ? parsed : {}
}

export interface OpenGymJsonResult {
  rows: IntermediateRow[]
  totalSets: number
  skippedSets: number
  deletedIds: string[]
  warnings: ConversionWarning[]
}

/** Reads an openGym backup, or the same `state` object as its server returns it. */
export function parseOpenGymJson(input: string, options: ConvertOptions): OpenGymJsonResult {
  const state = readJson(input)
  const rows: IntermediateRow[] = []
  const warnings: ConversionWarning[] = []
  const unnamed = new Set<string>()
  let totalSets = 0
  let skippedSets = 0

  const names = new Map(Object.entries({ ...builtInNames, ...options.exerciseNames }))
  const categories = new Map<string, string>()
  for (const custom of objects(state.customEx)) {
    const id = string(custom.id)
    const name = string(custom.n)
    const category = string(custom.bp)
    if (id && name) names.set(id, name)
    if (id && category) categories.set(id, category)
  }

  const statedUnit = string(state.unit)
  const weightUnit = statedUnit ? parseWeightUnit(statedUnit) : options.weightUnit
  if (statedUnit && !weightUnit) {
    throw new ConvertError(`Unknown weight unit "${statedUnit}" in the openGym backup`, 'UNKNOWN_WEIGHT_UNIT')
  }

  const present = new Set<string>()
  for (const [index, workout] of objects(state.workouts).entries()) {
    const workoutId = string(workout.id)
    if (workoutId) present.add(workoutId)

    const start = number(workout.start)
    const end = number(workout.end)
    const zone = options.timeZone ?? string(workout.tz)
    const rawDate = start
      ? withOffset(start, zone && isTimeZone(zone) ? zone : 'UTC')
      : string(workout.d)
    if (!rawDate) {
      warnings.push({ type: 'skipped_row', message: `Workout ${index + 1} was skipped (no date)` })
      continue
    }

    for (const entry of objects(workout.entries)) {
      const sourceExerciseId = string(entry.id)
      if (!sourceExerciseId) continue
      const sourceExerciseName = names.get(sourceExerciseId) ?? sourceExerciseId
      if (!names.has(sourceExerciseId)) unnamed.add(sourceExerciseId)

      const common = {
        rawDate,
        workoutId,
        updatedAt: number(workout._ts) ? new Date(Number(workout._ts)).toISOString() : undefined,
        workoutName: string(workout.name),
        workoutNotes: string(workout.note),
        rawDuration: start && end && end > start ? Math.round((end - start) / 1000) : undefined,
        exerciseName: normalizeExerciseName(sourceExerciseName, options.exerciseMappings),
        sourceExerciseName,
        sourceExerciseId,
        category: categories.get(sourceExerciseId),
        supersetId: string(entry.sg),
        exerciseNotes: string(entry.note),
        weightUnit,
        sourceRow: index + 1,
      }

      for (const [setIndex, set] of objects(entry.sets).entries()) {
        totalSets++
        const done = setRows(set)
        if (done.length === 0) skippedSets++
        rows.push(...done.map((fields) => ({ ...common, ...fields, setIndex: setIndex + 1 })))
      }
    }
  }

  if (skippedSets > 0) {
    warnings.push({
      type: 'skipped_row',
      message: `${skippedSets} set(s) that were planned but not ticked off were left out`,
    })
  }
  if (unnamed.size > 0) {
    warnings.push({
      type: 'unmapped_exercise',
      message:
        `No name is known for ${unnamed.size} exercise id(s) (${[...unnamed].slice(0, 20).join(', ')}), so the id is used ` +
        'as the name. The CSV export has the names; merging both fills them in',
    })
  }

  // A negative stamp means the workout was deleted and then added back.
  const deleted = isObject(state.deleted) && isObject(state.deleted.workouts) ? state.deleted.workouts : {}
  const deletedIds = Object.entries(deleted)
    .filter(([id, at]) => Number(at) > 0 && !present.has(id))
    .map(([id]) => `opengym:${id}`)

  return { rows, totalSets, skippedSets, deletedIds, warnings }
}

type SetFields = Omit<IntermediateRow, 'rawDate' | 'exerciseName' | 'setIndex' | 'sourceRow'>

/** One stored set can hold two sides, and each of those a chain of drops. */
function setRows(set: Json): SetFields[] {
  const out: SetFields[] = []
  const phase = string(set.phase)?.toLowerCase().replace(/[-_]/, '')
  const warmup = phase ? phase === 'warmup' : set.warmup === true

  const sides = isObject(set.sides) ? set.sides : {}
  const halves: [Json, IntermediateRow['side']][] =
    isObject(sides.L) && isObject(sides.R)
      ? [[sides.L, 'left'], [sides.R, 'right']]
      : [[set, sideOf(set.side)]]

  for (const [half, side] of halves) {
    if (half.done !== true) continue
    const minutes = number(half.min) ?? 0
    const km = number(half.km) || round(((number(half.speed) ?? 0) * minutes) / 60)
    const metres = number(half.m)

    let rawSetType: string | undefined
    if (warmup) rawSetType = 'warmup'
    else if (set.failure === true) rawSetType = 'failure'
    else if (half.type === 'restpause') rawSetType = half.cluster === true ? 'cluster' : 'rest-pause'

    out.push({
      side,
      rawSetType,
      weight: number(half.w),
      reps: number(half.r),
      ...(km > 0 ? { distance: km, distanceUnit: 'km' } : { distance: metres, distanceUnit: 'm' }),
      durationSeconds: number(half.sec) || Math.round(minutes * 60) || undefined,
      rpe: number(half.rpe),
      rir: number(half.rir),
      setNotes: out.length === 0 ? string(set.note) : undefined,
    })
    if (half.type !== 'dropset') continue
    for (const drop of objects(half.drops)) {
      out.push({ side, rawSetType: 'drop', weight: number(drop.w), reps: number(drop.r) })
    }
  }
  return out
}
