import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { convert, detectFormat } from '../convert.js'
import { mergeWorkouts } from '../merge.js'

const shared = readFileSync(resolve(__dirname, '../__fixtures__/strong-shared.txt'), 'utf-8')
const read = (csv: string, timeZone = 'Europe/Lisbon') => convert({ csv, timeZone })
/** One workout with one exercise that has these lines. */
const withLines = (...lines: string[]) =>
  read(['Example', 'Tuesday, March 4, 2025 at 6:30 PM', '', 'Example Lift', ...lines].join('\n'))

describe('text shared from Strong', () => {
  it('reads several workouts pasted together', async () => {
    expect(detectFormat(shared)).toBe('strong')
    const { workouts, report } = await read(shared)
    expect(report.warnings).toEqual([])
    expect(report).toMatchObject({ source: 'strong', totalRows: 7, convertedRows: 7, skippedRows: 0 })
    expect(workouts.map(({ id, date, name }) => ({ id, date, name }))).toEqual([
      { id: 'strong-text:2025-03-04T18:30:00', date: '2025-03-04T18:30:00Z', name: 'Example Push #1' },
      { id: 'strong-text:2025-03-05T07:05:00', date: '2025-03-05T07:05:00Z', name: 'Example Cardio' },
    ])
    const [bench, dip] = workouts[0].exercises
    expect(bench.exercise.sourceName ?? bench.exercise.name).toBe('Bench Press (Barbell)')
    expect(bench.sets).toEqual([
      { reps: 10, weight: 40, unit: 'kg', type: 'warmup' },
      { reps: 5, weight: 62.5, unit: 'kg' },
      { reps: 1, weight: 62.5, unit: 'kg', toFailure: true },
    ])
    expect(dip.sets).toEqual([{ reps: 8, weight: 5, unit: 'kg' }, { reps: 11 }])
    expect(dip.notes).toBe('Example note\non two lines')
    expect(workouts[1].exercises.map((e) => e.sets)).toEqual([
      [{ distance: 2.5, distanceUnit: 'km', durationSeconds: 750 }],
      [{ durationSeconds: 75 }],
    ])
  })

  it.each([
    ['185 lb × 5', { weight: 185, unit: 'lb', reps: 5 }],
    ['32 kg x 11 @ 7', { weight: 32, unit: 'kg', reps: 11, rpe: 7 }],
    ['62,5 kg × 5 reps', { weight: 62.5, unit: 'kg', reps: 5 }],
    ['60 kg × 5 reps [Drop Set]', { weight: 60, unit: 'kg', reps: 5, type: 'dropset' }],
    ['3.1 mi | 1:02:05', { distance: 3.1, distanceUnit: 'mi', durationSeconds: 3725 }],
  ])('reads the set "%s"', async (text, set) => {
    const { workouts, report } = await withLines(`Set 1: ${text}`)
    expect(report.warnings).toEqual([])
    expect(workouts[0].exercises[0].sets).toEqual([set])
  })

  it('leaves out what it cannot read, and says so', async () => {
    const { workouts, report } = await withLines(
      'Set 1: 60 kg × 5 reps [Other]', 'Set 2: 60 stone × 5', 'Set 3: -20 kg × 8 reps', 'Set 4: 7', 'What is this'
    )
    expect(workouts[0].exercises[0].sets).toEqual([{ weight: 60, unit: 'kg', reps: 5 }, { reps: 8 }])
    expect(report).toMatchObject({ totalRows: 4, skippedRows: 2 })
    expect(report.warnings.map((w) => [w.sourceRow, w.message.split(/[:(]/)[0].trim()])).toEqual([
      [5, 'Unknown set label "Other"'],
      [6, 'Line 6 was skipped'],
      [7, 'Assistance weights'],
      [8, 'Line 8 was skipped'],
      [9, 'Line 9 was left out'],
    ])
  })

  it('keeps notes with the workout or exercise they stand under', async () => {
    const { workouts } = await read([
      'Example', 'March 4, 2025 at 12:05 AM', 'Felt fine', '',
      'Curl A', 'Notes: Slow', 'Set 1: 5 reps', '', 'Curl B', 'Set 1: 6 reps',
    ].join('\r\n'))
    expect(workouts[0]).toMatchObject({ date: '2025-03-04T00:05:00Z', notes: 'Felt fine' })
    expect(workouts[0].exercises.map((e) => [e.exercise.name, e.notes, e.sets])).toEqual([
      ['Curl A', 'Slow', [{ reps: 5 }]],
      ['Curl B', undefined, [{ reps: 6 }]],
    ])
  })

  it('reads the special spaces and marks phones insert', async () => {
    const { workouts } = await read(
      '\ufeffExample\nTuesday, March 4, 2025 at 12:30\u202fPM\n\nCurl\n\u200eSet 1: 10\u00a0kg × 5\u00a0reps'
    )
    expect(workouts[0]).toMatchObject({ date: '2025-03-04T12:30:00Z', exercises: [{ sets: [{ weight: 10, reps: 5 }] }] })
  })

  it('records the offset of the time zone, and refuses impossible dates', async () => {
    const { workouts } = await read(shared, 'America/Los_Angeles')
    expect(workouts[0].date).toBe('2025-03-04T18:30:00-08:00')
    const { workouts: none, report } = await read('X\nMarch 4, 2025 at 25:10\n\nCurl\nSet 1: 5 reps')
    expect(none).toEqual([])
    expect(report.warnings[0].message).toContain('Could not parse date')
  })

  it('does not take a CSV with such lines in a note for shared text', async () => {
    const csv = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n'
      + '2025-03-04 18:30:00,A,1h,Curl,1,0,5,0,0,"\nMarch 4, 2025 at 6:30 PM\nSet 1: 9 reps\n",,'
    const { workouts } = await read(csv)
    expect(workouts.map((w) => w.id)).toEqual(['strong:2025-03-04T18:30:00'])
  })
})

describe('merging text shared from Strong', () => {
  const csv = [
    'Workout #;Date;Workout Name;Duration (sec);Exercise Name;Set Order;Weight (kg);Reps;RPE;Distance (meters);Seconds;Notes;Workout Notes',
    '1;2025-03-04 18:30:42;Example Push #1;3600;Chest Dip;1;5;8;;;;;',
  ].join('\n')

  it('does not double a repeat import, and takes a corrected one', async () => {
    const { workouts } = await read(shared)
    expect(mergeWorkouts(workouts, (await read(shared)).workouts).summary).toMatchObject({ added: 0, unchanged: 2 })
    const edited = (await read(shared.replace('11 reps', '12 reps'))).workouts
    expect(mergeWorkouts(workouts, edited).summary).toMatchObject({ added: 0, updated: 1, unchanged: 1 })
  })

  it('keeps the CSV version when a workout arrives both ways, in either order', async () => {
    const text = (await read(shared)).workouts
    const full = (await read(csv)).workouts
    for (const [first, second] of [[text, full], [full, text]]) {
      const { workouts } = mergeWorkouts(first, second)
      expect(workouts.map((w) => w.id)).toEqual(['strong:2025-03-04T18:30:42', 'strong-text:2025-03-05T07:05:00'])
      expect(workouts[0].durationSeconds).toBe(3600)
    }
  })
})
