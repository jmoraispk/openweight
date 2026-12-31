import type { WorkoutLog } from '@openweight/sdk'

export interface MergeSummary {
  added: number
  updated: number
  unchanged: number
  deleted: number
}

export interface MergeResult {
  workouts: WorkoutLog[]
  summary: MergeSummary
}

const idOf = (w: WorkoutLog): string | undefined => (typeof w.id === 'string' && w.id ? w.id : undefined)
const instantOf = (w: WorkoutLog): number => Date.parse(w.date)

/** Files converted before workouts had ids still match, by start and name. */
const fallbackKey = (w: WorkoutLog): string => `${instantOf(w)}|${w.name ?? ''}`

/** One workout can arrive in two forms, under different ids. The first form of each pair holds more. */
const FORMS = [
  ['opengym:', 'opengym-csv:'],
  ['strong:', 'strong-text:'],
]
const hasForm = (w: WorkoutLog, form: string | undefined): boolean =>
  form !== undefined && (idOf(w)?.startsWith(form) ?? false)
const formOf = (w: WorkoutLog): string | undefined => FORMS.flat().find((form) => hasForm(w, form))
const otherForm = (w: WorkoutLog): string | undefined => {
  const pair = FORMS.find((forms) => forms.some((form) => hasForm(w, form)))
  return pair?.find((form) => !hasForm(w, form))
}
const minuteKey = (w: WorkoutLog, form: string): string => `${form}${Math.floor(instantOf(w) / 60000)}`

/**
 * Add newly converted workouts to the ones already stored, without doubling any.
 *
 * A workout that is already there is replaced when its content differs, so edits made in the app
 * come through. Workouts missing from `incoming` are kept: an export may cover only some dates.
 * Neither argument is changed.
 */
export function mergeWorkouts(
  existing: WorkoutLog[],
  incoming: WorkoutLog[],
  options: { deletedIds?: string[] } = {}
): MergeResult {
  const names = exerciseNamesById([...existing, ...incoming])
  const merged = existing.map((w) => fillNames(w, names))
  const summary: MergeSummary = { added: 0, updated: 0, unchanged: 0, deleted: 0 }

  const byId = new Map<string, number>()
  const byFallback = new Map<string, number>()
  const byMinute = new Map<string, number[]>()
  const index = (w: WorkoutLog, i: number): void => {
    const id = idOf(w)
    if (id) byId.set(id, i)
    else byFallback.set(fallbackKey(w), i)
    const form = formOf(w)
    if (form) byMinute.set(minuteKey(w, form), [...(byMinute.get(minuteKey(w, form)) ?? []), i])
  }
  merged.forEach(index)

  /** Two workouts in one minute could be either, so only a single candidate counts. */
  const twinOf = (w: WorkoutLog): number | undefined => {
    const form = otherForm(w)
    const candidates = form ? byMinute.get(minuteKey(w, form)) ?? [] : []
    return candidates.length === 1 && hasForm(merged[candidates[0]], form) ? candidates[0] : undefined
  }

  for (const raw of incoming) {
    const workout = fillNames(raw, names)
    const id = idOf(workout)
    const at = (id ? byId.get(id) : undefined) ?? byFallback.get(fallbackKey(workout)) ?? twinOf(workout)

    if (at === undefined) {
      merged.push(workout)
      index(workout, merged.length - 1)
      summary.added++
      continue
    }
    const old = merged[at]
    const fullerIsThere = FORMS.some(([full, partial]) => hasForm(old, full) && hasForm(workout, partial))
    if (fullerIsThere || isOlder(workout, old) || JSON.stringify(old) === JSON.stringify(workout)) {
      summary.unchanged++
      continue
    }
    merged[at] = workout
    if (id) byId.set(id, at)
    summary.updated++
  }

  const deleted = new Set(options.deletedIds ?? [])
  const workouts = merged.filter((w) => !deleted.has(idOf(w) ?? ''))
  summary.deleted = merged.length - workouts.length
  workouts.sort((a, b) => instantOf(a) - instantOf(b))
  return { workouts, summary }
}

/** Only openGym's backup says when a workout was last edited. */
function isOlder(a: WorkoutLog, b: WorkoutLog): boolean {
  return typeof a.updatedAt === 'string' && typeof b.updatedAt === 'string'
    && Date.parse(a.updatedAt) < Date.parse(b.updatedAt)
}

/** openGym's backup has only ids for its built-in exercises; its CSV has their names too. */
function exerciseNamesById(workouts: WorkoutLog[]): Map<string, { name: string; sourceName?: unknown }> {
  const names = new Map<string, { name: string; sourceName?: unknown }>()
  for (const w of workouts) {
    for (const { exercise } of w.exercises) {
      const { sourceId, name, sourceName } = exercise
      if (typeof sourceId === 'string' && name !== sourceId) names.set(sourceId, { name, sourceName })
    }
  }
  return names
}

function fillNames(workout: WorkoutLog, names: ReturnType<typeof exerciseNamesById>): WorkoutLog {
  const known = (e: WorkoutLog['exercises'][number]) =>
    e.exercise.name === e.exercise.sourceId ? names.get(e.exercise.name) : undefined
  if (!workout.exercises.some(known)) return workout
  return {
    ...workout,
    exercises: workout.exercises.map((e) => {
      const found = known(e)
      if (!found) return e
      const { name: _, ...rest } = e.exercise
      return {
        ...e,
        exercise: {
          name: found.name,
          ...(found.sourceName !== undefined ? { sourceName: found.sourceName } : {}),
          ...rest,
        },
      }
    }),
  }
}
