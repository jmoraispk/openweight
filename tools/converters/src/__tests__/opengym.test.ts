import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { convert, detectFormat } from '../convert.js'

const fixture = (name: string) => readFileSync(resolve(__dirname, '../__fixtures__', name), 'utf-8')
const backup = (state: Record<string, unknown>) => JSON.stringify(state)

describe('openGym CSV', () => {
  const csv = fixture('opengym-basic.csv')

  it('converts sets, drops, sides, supersets and notes', async () => {
    expect(detectFormat(csv)).toBe('opengym')
    const { workouts, report } = await convert({ csv, timeZone: 'Europe/Lisbon' })
    expect(workouts).toEqual([
      {
        id: 'opengym-csv:2026-03-02T19:00:00',
        date: '2026-03-02T19:00:00Z',
        name: 'Example Full Body',
        notes: 'Invented session',
        durationSeconds: 48 * 60,
        exercises: [
          {
            exercise: { name: 'Example Press', sourceId: 'ex-1', category: 'chest' },
            order: 1,
            notes: 'Invented note',
            sets: [
              { type: 'warmup', weight: 20, unit: 'kg', reps: 12 },
              { weight: 50, unit: 'kg', reps: 8, rir: 2, notes: 'Felt easy' },
              { type: 'dropset', weight: 35, unit: 'kg', reps: 10 },
            ],
          },
          {
            exercise: { name: 'Example Lunge', sourceId: 'ex-2', category: 'legs' },
            order: 2,
            supersetId: 1,
            sets: [
              { side: 'left', weight: 12.5, unit: 'kg', reps: 10 },
              { side: 'right', weight: 12.5, unit: 'kg', reps: 9 },
            ],
          },
        ],
      },
    ])
    expect(report.warnings).toEqual([])
  })

  it('removes the apostrophe that protects spreadsheets', async () => {
    const { workouts } = await convert({ csv: csv.replace(/Example Full Body/g, "'=Example") })
    expect(workouts[0].name).toBe('=Example')
  })
})

describe('openGym JSON backup', () => {
  const csv = fixture('opengym-backup.json')

  it('converts finished sets and keeps the ids', async () => {
    expect(detectFormat(csv)).toBe('opengym')
    const { workouts, report, deletedIds } = await convert({ csv })
    expect(workouts).toHaveLength(1)
    const [workout] = workouts
    expect(workout).toMatchObject({ id: 'opengym:example-1', date: '2026-03-02T19:00:00Z', durationSeconds: 2880 })
    expect(workout.exercises.map((e) => e.exercise.name)).toEqual(['ex-1', 'Example Lunge', 'ex-3'])
    expect(workout.exercises.map((e) => e.sets)).toEqual([
      [
        { type: 'warmup', weight: 20, unit: 'kg', reps: 12 },
        { weight: 50, unit: 'kg', reps: 8, rir: 2, notes: 'Felt easy' },
        { type: 'dropset', weight: 35, unit: 'kg', reps: 10 },
      ],
      [
        { side: 'left', weight: 12.5, unit: 'kg', reps: 10 },
        { side: 'right', weight: 12.5, unit: 'kg', reps: 9 },
      ],
      [{ durationSeconds: 45 }],
    ])
    expect(deletedIds).toEqual(['opengym:example-old'])
    expect(report).toMatchObject({ totalRows: 5, skippedRows: 1 })
    expect(report.warnings.map((w) => w.type)).toEqual(['skipped_row', 'unmapped_exercise'])
  })

  it('takes names for built-in exercises', async () => {
    const { workouts } = await convert({ csv, exerciseNames: { 'ex-1': 'Example Press' } })
    expect(workouts[0].exercises[0].exercise).toEqual({ name: 'Example Press', sourceId: 'ex-1' })
  })

  it('knows the names of the older built-in exercises', async () => {
    const entries = ['0025', '0294', '99999'].map((id) => ({ id, sets: [{ w: 5, r: 5, done: true }] }))
    const csv = backup({ unit: 'kg', workouts: [{ id: 'a', d: '2026-01-01', entries }] })
    const names = (r: Awaited<ReturnType<typeof convert>>) => r.workouts[0].exercises.map((e) => e.exercise.name)

    const result = await convert({ csv })
    expect(names(result)).toEqual(['Bench Press', 'Dumbbell biceps curl', '99999'])
    expect(result.workouts[0].exercises[0].exercise.sourceId).toBe('0025')
    expect(result.report.warnings.find((w) => w.type === 'unmapped_exercise')?.message).toContain('(99999)')
    expect(names(await convert({ csv, exerciseNames: { '0294': 'My Curl' } }))[1]).toBe('My Curl')
  })

  it('reads cardio, carries, failure and rest-pause sets', async () => {
    const sets = [
      { min: 30, speed: 10, done: true },
      { km: 5, min: 25, done: true },
      { w: 40, m: 30, done: true },
      { w: 60, r: 5, failure: true, done: true },
      { w: 60, r: 9, type: 'restpause', clusters: [{ r: 3 }], done: true },
    ]
    const { workouts } = await convert({
      csv: backup({ unit: 'lb', customEx: [{ id: 'x', n: 'X' }], workouts: [{ id: 'a', d: '2026-01-01', entries: [{ id: 'x', sets }] }] }),
    })
    expect(workouts[0].date).toBe('2026-01-01T00:00:00Z')
    expect(workouts[0].exercises[0].sets).toEqual([
      { distance: 5, distanceUnit: 'km', durationSeconds: 1800 },
      { distance: 5, distanceUnit: 'km', durationSeconds: 1500 },
      { weight: 40, unit: 'lb', distance: 30, distanceUnit: 'm' },
      { weight: 60, unit: 'lb', reps: 5, toFailure: true },
      { weight: 60, unit: 'lb', reps: 9, type: 'rest-pause' },
    ])
  })

  it('refuses to guess a missing weight unit', async () => {
    const state = { workouts: [{ id: 'a', d: '2026-01-01', entries: [{ id: 'x', sets: [{ w: 5, r: 5, done: true }] }] }] }
    await expect(convert({ csv: backup(state) })).rejects.toMatchObject({ code: 'WEIGHT_UNIT_REQUIRED' })
  })

  it('does not take other JSON for a backup', () => {
    expect(() => detectFormat('{"a": 1}')).toThrow()
  })
})
