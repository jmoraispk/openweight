import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { convert } from '../convert.js'
import { mergeWorkouts } from '../merge.js'

const fixture = (name: string) => readFileSync(resolve(__dirname, '../__fixtures__', name), 'utf-8')
const read = async (csv: string, timeZone = 'Europe/Lisbon') => (await convert({ csv, timeZone })).workouts
/** As stored and read back. */
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value))

describe('mergeWorkouts', () => {
  const csv = fixture('strong-units-in-header.csv')

  it('adds nothing when the same export is imported twice', async () => {
    const first = mergeWorkouts([], await read(csv))
    expect(first.summary).toEqual({ added: 2, updated: 0, unchanged: 0, deleted: 0 })
    const second = mergeWorkouts(stored(first.workouts), await read(csv))
    expect(second.summary).toEqual({ added: 0, updated: 0, unchanged: 2, deleted: 0 })
    expect(second.workouts).toEqual(first.workouts)
  })

  it('takes new and edited workouts from a newer export, and keeps the ones it lacks', async () => {
    const [header, ...rows] = csv.trim().split('\n')
    const old = await read(csv)
    const extra = '"1";"2026-01-10 09:00:00";"Example Extra";"600";"Plank";"1";"";"";"";"";"30.0";"";""'
    const pull = rows.slice(-2).map((r) => r.replace('"52.5"', '"55.0"'))
    const { workouts, summary } = mergeWorkouts(old, await read([header, extra, ...pull].join('\n')))
    expect(summary).toEqual({ added: 1, updated: 1, unchanged: 0, deleted: 0 })
    expect(workouts.map((w) => w.name)).toEqual(['Example Push', 'Example Pull', 'Example Extra'])
    expect(workouts[1].exercises[0].sets[0].weight).toBe(55)
    expect(old[1].exercises[0].sets[0].weight).toBe(52.5)
  })

  it('does not double when the time zone is only given the second time', async () => {
    const { summary } = mergeWorkouts((await convert({ csv })).workouts, await read(csv, 'America/New_York'))
    expect(summary).toEqual({ added: 0, updated: 2, unchanged: 0, deleted: 0 })
  })

  it('matches workouts that were converted before they had ids', async () => {
    const withoutIds = (await read(csv)).map(({ id: _, ...w }) => w as typeof w & { date: string; exercises: [] })
    expect(mergeWorkouts(withoutIds, await read(csv)).summary).toEqual({ added: 0, updated: 2, unchanged: 0, deleted: 0 })
  })

  it('keeps two workouts with one start, whatever their order in the file', async () => {
    const [header] = csv.split('\n')
    const row = (name: string) => `1;2026-01-01 10:00:00;${name};60;Curl;1;10;5;;;;;`
    const a = await read([header, row('A'), row('B')].join('\n'))
    const b = await read([header, row('B'), row('A')].join('\n'))
    expect(new Set(a.map((w) => w.id))).toEqual(new Set(['strong:2026-01-01T10:00:00', 'strong:2026-01-01T10:00:00|B']))
    expect(mergeWorkouts(a, b).summary).toMatchObject({ added: 0, unchanged: 2 })
  })

  it('joins the openGym CSV and backup of one workout, with the exercise names', async () => {
    const fromCsv = await read(fixture('opengym-basic.csv'))
    const fromBackup = await read(fixture('opengym-backup.json'))
    for (const [first, second] of [[fromCsv, fromBackup], [fromBackup, fromCsv]]) {
      const { workouts, summary } = mergeWorkouts(first, second)
      expect(summary.added).toBe(0)
      expect(workouts.map((w) => w.id)).toEqual(['opengym:example-1'])
      expect(workouts[0].exercises[0].exercise.name).toBe('Example Press')
      expect(mergeWorkouts(stored(workouts), second).summary).toMatchObject({ added: 0, updated: 0, unchanged: 1 })
    }
  })

  it('applies deletions, and does not let an older backup overwrite a newer one', async () => {
    const [workout] = await read(fixture('opengym-backup.json'))
    const newer = { ...workout, name: 'new', updatedAt: '2026-03-03T00:00:00.000Z' }
    const older = { ...workout, name: 'old', updatedAt: '2026-03-02T00:00:00.000Z' }
    expect(mergeWorkouts([newer], [older]).workouts[0].name).toBe('new')
    expect(mergeWorkouts([older], [newer]).workouts[0].name).toBe('new')
    expect(mergeWorkouts([newer], [], { deletedIds: [workout.id, 'opengym:never-seen'] })).toEqual({
      workouts: [],
      summary: { added: 0, updated: 0, unchanged: 0, deleted: 1 },
    })
  })
})
