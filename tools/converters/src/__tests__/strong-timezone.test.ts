import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { convert, detectFormat } from '../convert.js'
import { mergeWorkouts } from '../merge.js'

const csv = readFileSync(resolve(__dirname, '../__fixtures__/strong-timezone.csv'), 'utf-8')

describe('Strong layout with a Timezone column', () => {
  it('reads every column, with the time zone from the file', async () => {
    expect(detectFormat(csv)).toBe('strong')
    const { workouts, report } = await convert({ csv, timeZone: 'Asia/Tokyo' })
    expect(report.warnings).toEqual([])
    expect(workouts).toMatchObject([
      {
        id: 'strong:2025-07-08T18:30:42', date: '2025-07-08T18:30:42+01:00', name: 'Example Push',
        durationSeconds: 3600, notes: 'Invented, with a comma',
      },
      {
        id: 'strong:2025-12-09T07:05:10', date: '2025-12-09T07:05:10-05:00', name: '#2 Example Cardio',
        durationSeconds: 900,
      },
    ])
    expect(workouts[0].exercises[0].notes).toBe('Example note')
    expect(workouts.flatMap((w) => w.exercises.map((e) => e.sets))).toEqual([
      [
        { weight: 62.5, unit: 'kg', reps: 5, rpe: 8, restSeconds: 120 },
        { weight: 62.5, unit: 'kg', reps: 4 },
      ],
      [{ durationSeconds: 75 }],
      [{ distance: 2500, distanceUnit: 'm', durationSeconds: 750 }],
    ])
  })

  it('says so when a column it does not read has a value', async () => {
    const { report } = await convert({ csv: csv.replace('3600,,Bench', '3600,A,Bench') })
    expect(report.warnings.map((w) => w.message)).toEqual(['Column "Group" was not mapped to any field'])
  })

  it('falls back to the offset, then to the option, for a zone it does not know', async () => {
    const dateWith = async (zone: string) =>
      (await convert({ csv: csv.replaceAll('Europe/Lisbon (+01:00)', zone), timeZone: 'Asia/Tokyo' })).workouts[0].date
    expect(await dateWith('Example/Nowhere (+01:00)')).toBe('2025-07-08T18:30:42+01:00')
    expect(await dateWith('Example/Nowhere')).toBe('2025-07-08T18:30:42+09:00')
    expect(await dateWith('')).toBe('2025-07-08T18:30:42+09:00')
  })

  it('joins the same workout shared as text', async () => {
    const text = 'Example Push\nTuesday, July 8, 2025 at 6:30 PM\n\nPlank\nSet 1: 1:15'
    const shared = (await convert({ csv: text, timeZone: 'Europe/Lisbon' })).workouts
    const { workouts, summary } = mergeWorkouts(shared, (await convert({ csv })).workouts)
    expect(summary).toMatchObject({ added: 1, updated: 1 })
    expect(workouts.map((w) => w.id)).toEqual(['strong:2025-07-08T18:30:42', 'strong:2025-12-09T07:05:10'])
  })
})
