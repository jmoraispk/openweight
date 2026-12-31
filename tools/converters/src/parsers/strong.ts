// Modified in the jmoraispk/openweight fork; see CHANGES.md
import { normalizeExerciseName } from '../mapping/exercise-names.js'
import { isTimeZone } from '../transform/date.js'
import { parseDistanceUnit, parseNumber, parseWeightUnit } from '../transform/units.js'
import type {
  SourceParser,
  ColumnMapping,
  IntermediateRow,
  ConvertOptions,
  RowWarning,
} from '../types.js'

/**
 * Strong has no published description of its CSV. Four layouts are in circulation:
 *
 * 1. Date, Workout Name, Duration, Exercise Name, Set Order, Weight, Reps,
 *    Distance, Seconds, Notes, Workout Notes, RPE — states no units
 * 2. Workout #; Date; Workout Name; Duration (sec); Exercise Name; Set Order;
 *    Weight (kg); Reps; RPE; Distance (meters); Seconds; Notes; Workout Notes
 * 3. Date; Workout Name; Exercise Name; Set Order; Weight; Weight Unit; Reps; RPE;
 *    Distance; Distance Unit; Seconds; Notes; Workout Notes; Workout Duration
 * 4. Date, Timezone, Workout, Workout Duration (s), Group, Exercise, Set, Weight (kg), Reps, RPE,
 *    Distance (m), Duration (s), Rest Timer (s), Workout Notes, Exercise Notes — see SHORT_COLUMNS
 *
 * Keys are lower case, without the unit in brackets.
 */
const EXACT_COLUMNS: Record<string, string> = {
  'workout #': 'workoutNumber',
  'date': 'rawDate',
  'workout name': 'workoutName',
  'duration': 'rawDuration',
  'workout duration': 'rawDuration',
  'exercise name': 'exerciseName',
  'set order': 'setIndex',
  'weight': 'weight',
  'weight unit': 'weightUnit',
  'reps': 'reps',
  'distance': 'distance',
  'distance unit': 'distanceUnit',
  'seconds': 'durationSeconds',
  'notes': 'exerciseNotes',
  'workout notes': 'workoutNotes',
  'rpe': 'rpe',
  'set type': 'rawSetType',
}

/**
 * Names only layout 4 has, or uses differently: its "Duration" is the set's, not the workout's.
 * Its "Group" is not read, because no export with a value in it was available.
 */
const SHORT_COLUMNS: Record<string, string> = {
  'timezone': 'timeZone',
  'workout': 'workoutName',
  'exercise': 'exerciseName',
  'set': 'setIndex',
  'duration': 'durationSeconds',
  'rest timer': 'restSeconds',
  'exercise notes': 'exerciseNotes',
}

const ALIAS_COLUMNS: Record<string, string> = {
  'workout_name': 'workoutName',
  'exercise_name': 'exerciseName',
  'set_order': 'setIndex',
  'workout_notes': 'workoutNotes',
  'exercise_notes': 'exerciseNotes',
}

/** Strong signature fields */
const REQUIRED_FIELDS = ['rawDate', 'exerciseName', 'setIndex', 'weight', 'reps']

/** Set Order holds a number, or one of these for a set that is not a plain working set. */
const SET_MARKERS: Record<string, string> = { w: 'warmup', d: 'dropset', f: 'failure' }

/** Splits "Weight (kg)" into the field it holds and the unit in its brackets. */
function splitHeader(header: string): { name: string; unit?: string } {
  const match = header.trim().toLowerCase().match(/^(.*?)(?:\s*\((.*)\))?$/)
  return { name: match?.[1] ?? '', unit: match?.[2] }
}

function hasShortColumns(headers: string[]): boolean {
  const names = new Set(headers.map((h) => splitHeader(h).name))
  return ['timezone', 'exercise', 'set'].every((name) => names.has(name))
}

function readHeader(header: string, short: boolean): { field?: string; alias: boolean; unit?: string } {
  const { name, unit } = splitHeader(header)
  const exact = (short ? SHORT_COLUMNS[name] : undefined) ?? EXACT_COLUMNS[name]
  return { field: exact ?? ALIAS_COLUMNS[name], alias: !exact, unit }
}

/** The zone in "Europe/Lisbon (+00:00)", or its offset where the name is not known here. */
function readTimeZone(cell: string | undefined, warn: RowWarning): string | undefined {
  if (!cell) return undefined
  const [, name, offset] = cell.match(/^(.*?)\s*(?:\((?:UTC|GMT)?([+-]\d{2}:\d{2})\))?$/) ?? []
  const zone = [name, offset].find((z) => z && isTimeZone(z))
  if (!zone) warn(`Unknown time zone "${cell}": it was not used`)
  return zone
}

export const strongParser: SourceParser = {
  format: 'strong',

  detect(headers: string[]): boolean {
    const short = hasShortColumns(headers)
    const fields = new Set(headers.map((h) => readHeader(h, short)).filter((h) => !h.alias).map((h) => h.field))
    return REQUIRED_FIELDS.every((f) => fields.has(f))
  },

  mapColumns(headers: string[]): ColumnMapping[] {
    const short = hasShortColumns(headers)
    return headers.map((header) => {
      const { field, alias } = readHeader(header, short)
      if (!field) return { sourceColumn: header, targetField: null, tier: 'unmapped', confidence: 0 }
      return alias
        ? { sourceColumn: header, targetField: field, tier: 'fuzzy', confidence: 0.8 }
        : { sourceColumn: header, targetField: field, tier: 'exact', confidence: 1 }
    })
  },

  parseRow(
    row: Record<string, string>,
    rowIndex: number,
    options: ConvertOptions,
    warn: RowWarning = () => {}
  ): IntermediateRow | null {
    const cells: Record<string, string | undefined> = {}
    const headerUnits: Record<string, string | undefined> = {}
    const short = hasShortColumns(Object.keys(row))
    for (const [header, value] of Object.entries(row)) {
      const { field, unit } = readHeader(header, short)
      if (!field) continue
      cells[field] ||= typeof value === 'string' ? value.trim() : undefined
      headerUnits[field] ??= unit
    }

    const sourceExerciseName = cells.exerciseName
    if (!cells.rawDate || !sourceExerciseName) return null

    const common = {
      rawDate: cells.rawDate,
      timeZone: readTimeZone(cells.timeZone, warn),
      workoutName: cells.workoutName || undefined,
      rawDuration: cells.rawDuration || undefined,
      exerciseName: normalizeExerciseName(sourceExerciseName, options.exerciseMappings),
      sourceExerciseName,
      exerciseNotes: cells.exerciseNotes || undefined,
      workoutNotes: cells.workoutNotes || undefined,
      sourceRow: rowIndex + 2, // 1-indexed, +1 for header
    }

    const marker = (cells.setIndex ?? '').toLowerCase()
    const durationSeconds = parseNumber(cells.durationSeconds, 'Seconds', warn)
    if (marker === 'note') return { ...common, kind: 'note', setIndex: 0 }
    if (marker === 'rest timer') return { ...common, kind: 'rest', setIndex: 0, durationSeconds }

    const isNumbered = marker === '' || /^\d+$/.test(marker)
    if (!isNumbered && !SET_MARKERS[marker]) {
      warn(`Unknown Set Order "${cells.setIndex}": the set was kept without a set type`)
    }

    // The unit the file states always beats the option. No unit is ever assumed.
    let weight = parseNumber(cells.weight, 'Weight', warn)
    let weightUnit: IntermediateRow['weightUnit']
    if (weight !== undefined && weight > 0) {
      const stated = headerUnits.weight || cells.weightUnit
      weightUnit = stated ? parseWeightUnit(stated) : options.weightUnit
      if (stated && !weightUnit) {
        warn(`Unknown weight unit "${stated}": the weight was left out`)
        weight = undefined
      } else if (stated && options.weightUnit && weightUnit !== options.weightUnit) {
        warn(`The file states its weights in ${weightUnit}, so the ${options.weightUnit} option was not used`)
      }
    }

    let distance = parseNumber(cells.distance, 'Distance', warn)
    let distanceUnit: IntermediateRow['distanceUnit']
    if (distance !== undefined && distance > 0) {
      const stated = headerUnits.distance || cells.distanceUnit
      distanceUnit = stated ? parseDistanceUnit(stated) : options.distanceUnit
      if (!distanceUnit) {
        warn(
          stated
            ? `Unknown distance unit "${stated}": the distance was left out`
            : 'The file does not state its distance unit: distances were left out (set distanceUnit to keep them)'
        )
        distance = undefined
      }
    }

    return {
      ...common,
      setIndex: Number(marker) || 1,
      weight,
      weightUnit,
      reps: parseNumber(cells.reps, 'Reps', warn),
      distance,
      distanceUnit,
      durationSeconds,
      restSeconds: parseNumber(cells.restSeconds, 'Rest Timer', warn),
      rpe: parseNumber(cells.rpe, 'RPE', warn),
      rawSetType: SET_MARKERS[marker] ?? (cells.rawSetType || undefined),
    }
  },
}
