import { ConvertError } from '../errors.js'
import { normalizeExerciseName } from '../mapping/exercise-names.js'
import { parseDuration } from '../transform/duration.js'
import { parseDistanceUnit, parseNumber, parseWeightUnit } from '../transform/units.js'
import type { ConversionWarning, ConvertOptions, IntermediateRow, RowWarning } from '../types.js'

/**
 * The text Strong shares for a single workout; several can be pasted together:
 *
 *     Push day
 *     Tuesday, March 4, 2025 at 6:30 PM
 *
 *     Bench Press (Barbell)
 *     Set 1: 60 kg × 8 reps
 *     Set 2: 60 kg × 6 [Failure]
 *     Notes: Slow on the way down
 *
 *     https://link.strong.app/…
 *
 * Strong does not describe this text. Only the English form is read.
 */
const SET_LINE = /^Set\s+(\d+)\s*:\s*(.*)$/i
const NOTE_LINE = /^Notes?\s*:\s*(.*)$/i
const LINK_LINE = /^https?:\/\/\S+$/i
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const MONTH = `(${MONTHS.join('|')})[a-z]*\\.?`
const DATE_LINE = new RegExp(
  `^(?:[a-z]+,?\\s+)?(?:${MONTH}\\s+(\\d{1,2})|(\\d{1,2})\\s+${MONTH}),?\\s+(\\d{4}),?\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s*([ap]m)?$`,
  'i'
)

/** The labels in brackets after a set. */
const SET_LABELS = new Set(['warmup', 'dropset', 'failure'])

/** Phones put invisible marks and special spaces around times and numbers. */
function toLines(text: string): string[] {
  return text
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .split(/\r\n?|\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
}

/** "Tuesday, March 4, 2025 at 6:30 PM" or "4 March 2025 at 18:30" as "2025-03-04 18:30". */
function readDate(line: string): string | undefined {
  const match = line.match(DATE_LINE)
  if (!match) return undefined
  const [, monthFirst, dayAfter, dayFirst, monthAfter, year, hourText, minute, half] = match
  const month = MONTHS.indexOf((monthFirst ?? monthAfter).toLowerCase()) + 1
  let hour = Number(hourText)
  if (half) hour = (hour % 12) + (half.toLowerCase() === 'pm' ? 12 : 0)
  const pad = (n: number | string): string => String(n).padStart(2, '0')
  return `${year}-${pad(month)}-${pad(dayAfter ?? dayFirst)} ${pad(hour)}:${minute}`
}

export function isStrongText(content: string): boolean {
  const lines = toLines(content)
  // A CSV can hold such lines too, inside a note
  if (/exercise[ _](name|title)/i.test(lines.find(Boolean) ?? '')) return false
  return lines.some((l) => DATE_LINE.test(l)) && lines.some((l) => SET_LINE.test(l))
}

type SetFields = Pick<
  IntermediateRow,
  'weight' | 'weightUnit' | 'reps' | 'distance' | 'distanceUnit' | 'durationSeconds' | 'rpe' | 'rawSetType'
>

/** Reads "+20 kg × 8 reps [Failure]", "12 reps", "1:15" or "3.1 mi | 25:00". Null when any part is unclear. */
function readSet(text: string, warn: RowWarning): SetFields | null {
  const set: SetFields = {}
  const body = text
    .replace(/\[([^\]]*)\]/g, (_, label: string) => {
      const type = label.toLowerCase().replace(/[^a-z]/g, '')
      if (!SET_LABELS.has(type)) warn(`Unknown set label "${label}": the set was kept without it`)
      else if (set.rawSetType) warn(`A set has more than one label: "${label}" was left out`)
      else set.rawSetType = type
      return ''
    })
    .replace(/@\s*(?:RPE\s*)?(\d+(?:[.,]\d+)?)\s*$/i, (_, rpe: string) => {
      set.rpe = parseNumber(rpe, 'RPE', warn)
      return ''
    })

  for (const part of body.split(/[|×x*]/i).map((p) => p.trim())) {
    const [, sign, number, unit] = part.match(/^([+\-−])?\s*(\d[\d.,]*)\s*([a-z]*)$/i) ?? []
    const weightUnit = parseWeightUnit(unit)
    const distanceUnit = parseDistanceUnit(unit)
    if (weightUnit && set.weight === undefined) {
      if (sign === '-' || sign === '−') {
        warn('Assistance weights (such as -20 kg) have no place in the format: the sets were kept without them')
        set.weight = 0
      } else {
        set.weight = parseNumber(number, 'Weight', warn) ?? 0
        set.weightUnit = weightUnit
      }
    } else if (distanceUnit && !sign && set.distance === undefined) {
      set.distance = parseNumber(number, 'Distance', warn)
      set.distanceUnit = distanceUnit
    } else if (
      /^\d+$/.test(number ?? '') && !sign && set.reps === undefined
      && (/^reps?$/i.test(unit) || (!unit && set.weight !== undefined))
    ) {
      set.reps = Number(number)
    } else if (/^(\d+:)?\d+:\d{2}$|^\d+ ?s(ec)?$/i.test(part) && set.durationSeconds === undefined) {
      set.durationSeconds = parseDuration(part)
    } else {
      return null
    }
  }
  return set
}

export interface StrongTextResult {
  rows: IntermediateRow[]
  totalSets: number
  skippedSets: number
  warnings: ConversionWarning[]
}

export function parseStrongText(content: string, options: ConvertOptions): StrongTextResult {
  const lines = toLines(content)
    .map((text, i) => ({ text, sourceRow: i + 1 }))
    .filter((line) => line.text)
  const rows: IntermediateRow[] = []
  const warnings: ConversionWarning[] = []
  let totalSets = 0

  let workout: { rawDate: string; workoutName?: string; notes: string[]; rows: IntermediateRow[] } | undefined
  let title: string | undefined
  let exercise: string | undefined
  /** Where the next line goes if it continues a note. */
  let noteLine: number | undefined
  let note: IntermediateRow | undefined

  const finishWorkout = (): void => {
    if (!workout) return
    const workoutNotes = workout.notes.join('\n') || undefined
    rows.push(...workout.rows.map((row) => ({ ...row, workoutNotes })))
  }

  for (const [i, { text, sourceRow }] of lines.entries()) {
    const warn = (message: string, type: ConversionWarning['type'] = 'parse'): void => {
      warnings.push({ type, message, sourceRow })
    }
    const addRow = (fields: Partial<IntermediateRow>): IntermediateRow | undefined => {
      if (!workout || !exercise) return undefined
      const row: IntermediateRow = {
        rawDate: workout.rawDate,
        workoutName: workout.workoutName,
        exerciseName: normalizeExerciseName(exercise, options.exerciseMappings),
        sourceExerciseName: exercise,
        setIndex: 0,
        sourceRow,
        ...fields,
      }
      workout.rows.push(row)
      return row
    }

    if (LINK_LINE.test(text)) continue

    const rawDate = readDate(text)
    if (rawDate) {
      finishWorkout()
      workout = { rawDate, workoutName: title, notes: [], rows: [] }
      title = exercise = note = noteLine = undefined
      continue
    }
    if (readDate(lines[i + 1]?.text ?? '')) {
      title = text
      continue
    }

    const setMatch = text.match(SET_LINE)
    if (setMatch) {
      totalSets++
      const set = workout && exercise ? readSet(setMatch[2], (message) => warn(message)) : null
      if (set) addRow({ setIndex: Number(setMatch[1]), ...set })
      else warn(`Line ${sourceRow} was skipped (not a set this converter can read)`, 'skipped_row')
      continue
    }

    const noteMatch = text.match(NOTE_LINE)
    if (noteMatch) {
      if (exercise) note = addRow({ kind: 'note', exerciseNotes: noteMatch[1] || undefined })
      else workout?.notes.push(noteMatch[1])
      noteLine = sourceRow
      continue
    }

    // An exercise is the line its sets follow, with at most a note in between
    const next = lines.slice(i + 1).find((line) => !NOTE_LINE.test(line.text))
    if (workout && next && SET_LINE.test(next.text)) {
      exercise = text
      note = noteLine = undefined
    } else if (note && noteLine === sourceRow - 1) {
      note.exerciseNotes = [note.exerciseNotes, text].filter(Boolean).join('\n')
      noteLine = sourceRow
    } else if (workout && !exercise) {
      workout.notes.push(text)
    } else {
      warn(`Line ${sourceRow} was left out (not a workout, exercise, set or note)`)
    }
  }
  finishWorkout()

  if (totalSets === 0 || rows.length === 0) {
    throw new ConvertError('No sets could be read from this Strong text', 'FORMAT_MISMATCH')
  }
  const sets = rows.filter((row) => row.kind !== 'note').length
  return { rows, totalSets, skippedSets: totalSets - sets, warnings }
}
