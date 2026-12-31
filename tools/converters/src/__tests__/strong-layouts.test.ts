import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { convert, detectFormat } from '../convert.js'

const fixture = (name: string) => readFileSync(resolve(__dirname, '../__fixtures__', name), 'utf-8')
const HEADER =
  'Workout #;Date;Workout Name;Duration (sec);Exercise Name;Set Order;Weight (kg);Reps;RPE;Distance (meters);Seconds;Notes;Workout Notes'
const strong = (...rows: string[]) => [HEADER, ...rows].join('\n')
const row = (exercise: string, order: string | number, rest = '10;5;;;;;') =>
  `1;2026-01-01 10:00:00;A;60;${exercise};${order};${rest}`

describe('Strong layout with units in the header', () => {
  it('needs no options and reads W, D, F, Note and Rest Timer rows', async () => {
    const { workouts, report } = await convert({ csv: fixture('strong-units-in-header.csv') })
    const [push, pull] = workouts

    expect(push).toMatchObject({
      id: 'strong:2026-01-05T18:02:11',
      name: 'Example Push',
      notes: 'Invented session',
      durationSeconds: 3125,
    })
    const [bench, plank] = push.exercises
    expect(bench.notes).toBe('Invented example; pause on the chest')
    expect(bench.sets).toEqual([
      { type: 'warmup', weight: 40, unit: 'kg', reps: 10 },
      { weight: 72.5, unit: 'kg', reps: 6, rpe: 8, restSeconds: 150 },
      { weight: 72.5, unit: 'kg', reps: 5, toFailure: true },
      { type: 'dropset', weight: 55, unit: 'kg', reps: 9 },
    ])
    expect(plank.sets).toEqual([{ durationSeconds: 60 }])
    expect(pull.exercises[1].sets).toEqual([{ distance: 1500, distanceUnit: 'm', durationSeconds: 402 }])
    expect(report.skippedRows).toBe(0)
    expect(report.warnings.filter((w) => !w.message.includes('time zone'))).toEqual([])
  })

  it('reads a header in pounds, and the file beats the option', async () => {
    const csv = strong(row('Curl', 1)).replace('(kg)', '(lbs)')
    const { workouts, report } = await convert({ csv, weightUnit: 'kg' })
    expect(workouts[0].exercises[0].sets[0]).toMatchObject({ weight: 10, unit: 'lb' })
    expect(report.warnings.some((w) => w.message.includes('option was not used'))).toBe(true)
  })
})

describe('Strong layout with unit columns', () => {
  it('reads both units and decimal commas', async () => {
    const { workouts } = await convert({ csv: fixture('strong-unit-columns.csv') })
    const [curl, bike] = workouts[0].exercises
    expect(curl.sets).toEqual([
      { weight: 30, unit: 'lb', reps: 10, rpe: 7.5 },
      { weight: 32.5, unit: 'lb', reps: 8 },
    ])
    expect(bike.sets).toEqual([{ distance: 2.5, distanceUnit: 'mi', durationSeconds: 600 }])
    expect(workouts[0].durationSeconds).toBe(46 * 60)
  })

  it('leaves out a weight in an unknown unit instead of guessing', async () => {
    const csv = fixture('strong-unit-columns.csv').replace('30;lbs', '3;stone')
    const { workouts, report } = await convert({ csv, weightUnit: 'kg' })
    expect(workouts[0].exercises[0].sets[0]).toEqual({ reps: 10, rpe: 7.5 })
    expect(report.warnings.some((w) => w.message.includes('stone'))).toBe(true)
  })
})

describe('Strong layout without units', () => {
  const csv = fixture('strong-no-units.csv')

  it('refuses to guess the weight unit', async () => {
    await expect(convert({ csv })).rejects.toMatchObject({ code: 'WEIGHT_UNIT_REQUIRED' })
  })

  it('does not ask for a weight unit when nothing was weighed', async () => {
    const bodyweight = csv.replace(/135\.0|155\.0/g, '0')
    expect((await convert({ csv: bodyweight })).workouts).toHaveLength(1)
  })

  it('leaves the distance out unless its unit is named', async () => {
    const without = await convert({ csv, weightUnit: 'lb' })
    expect(without.workouts[0].exercises[1].sets).toEqual([{ durationSeconds: 900 }])
    expect(without.report.warnings.some((w) => w.message.includes('distance unit'))).toBe(true)

    const named = await convert({ csv, weightUnit: 'lb', distanceUnit: 'mi' })
    expect(named.workouts[0].exercises[1].sets[0]).toMatchObject({ distance: 2, distanceUnit: 'mi' })
  })
})

describe('Strong details', () => {
  it('detects every layout', () => {
    for (const name of ['strong-units-in-header.csv', 'strong-unit-columns.csv', 'strong-no-units.csv']) {
      expect(detectFormat(fixture(name))).toBe('strong')
    }
  })

  it('keeps all notes of an exercise, and sets with an unknown marker', async () => {
    const { workouts, report } = await convert({
      csv: strong(row('Curl', 'Note', ';;;;;first;'), row('Curl', 1), row('Curl', 'Note', ';;;;;second;'), row('Curl', 'X')),
    })
    expect(workouts[0].exercises[0].notes).toBe('first\nsecond')
    expect(workouts[0].exercises[0].sets).toHaveLength(2)
    expect(report.warnings.some((w) => w.message.includes('Unknown Set Order "X"'))).toBe(true)
  })

  it('leaves out numbers that could mean two things', async () => {
    const { workouts, report } = await convert({ csv: strong(row('Curl', 1, '1,000;5;;;;;')) })
    expect(workouts[0].exercises[0].sets).toEqual([{ reps: 5 }])
    expect(report.warnings.some((w) => w.message.includes('"1,000"'))).toBe(true)
  })

  it('skips a row whose values do not line up with the header', async () => {
    const csv = `${fixture('strong-no-units.csv').trim()}\n2026-01-12 17:15:20,"Example Legs, short",1h 5m,Curl,1,82,5,5,0,0,,,`
    const { workouts, report } = await convert({ csv, weightUnit: 'kg' })
    expect(workouts[0].exercises.map((e) => e.exercise.name)).toEqual(['Squat', 'Running'])
    expect(report.skippedRows).toBe(1)
  })

  it('keeps two exercises apart that share a normalized name, with their original names', async () => {
    const { workouts } = await convert({ csv: strong(row('Leg Curl (Machine)', 1), row('Lying Leg Curl (Machine)', 1)) })
    expect(workouts[0].exercises.map((e) => e.exercise)).toEqual([
      { name: 'Leg Curl', sourceName: 'Leg Curl (Machine)' },
      { name: 'Leg Curl', sourceName: 'Lying Leg Curl (Machine)' },
    ])
  })

  it('refuses a file that was cut off inside a quoted value', async () => {
    await expect(convert({ csv: `${HEADER}\n1;"2026-01-01`, format: 'strong' })).rejects.toThrow(/CSV parsing failed/)
  })
})

describe('time zones', () => {
  const at = async (date: string, timeZone?: string) => {
    const { workouts, report } = await convert({ csv: strong(row('Curl', 1).replace('2026-01-01 10:00:00', date)), timeZone })
    return { workout: workouts[0], warnings: report.warnings.map((w) => w.message).join('\n') }
  }

  it('records the offset of the day, without changing the id', async () => {
    expect((await at('2026-01-05 18:00:00', 'America/New_York')).workout.date).toBe('2026-01-05T18:00:00-05:00')
    expect((await at('2026-07-05 18:00:00', 'America/New_York')).workout.date).toBe('2026-07-05T18:00:00-04:00')
    expect((await at('2026-07-05 18:00:00', 'Asia/Kolkata')).workout).toMatchObject({
      date: '2026-07-05T18:00:00+05:30',
      id: 'strong:2026-07-05T18:00:00',
    })
  })

  it('says so when no time zone is known', async () => {
    const { workout, warnings } = await at('2026-07-05 18:00:00')
    expect(workout).toMatchObject({ date: '2026-07-05T18:00:00Z', id: 'strong:2026-07-05T18:00:00' })
    expect(warnings).toContain('time zone')
  })

  it('warns about a time that the clock change skipped or repeated', async () => {
    for (const date of ['2026-03-29 01:30:00', '2026-10-25 01:30:00']) {
      const { workout, warnings } = await at(date, 'Europe/Lisbon')
      expect(workout.id).toBe(`strong:${date.replace(' ', 'T')}`)
      expect(warnings).toContain('clocks changed')
    }
  })

  it('rejects an unknown time zone and drops impossible dates', async () => {
    await expect(at('2026-01-05 18:00:00', 'Mars/Base')).rejects.toMatchObject({ code: 'UNKNOWN_TIME_ZONE' })
    for (const date of ['2026-02-31 10:00:00', '2026-13-45 10:00:00']) {
      expect((await at(date)).workout).toBeUndefined()
    }
  })
})
