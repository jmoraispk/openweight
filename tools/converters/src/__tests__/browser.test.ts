import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BUNDLE = resolve(__dirname, '../../dist/browser.js')
const FIXTURE = resolve(__dirname, '../__fixtures__/strong-units-in-header.csv')

describe('browser bundle (run npm run build first)', () => {
  it('is one file without imports', () => {
    expect(existsSync(BUNDLE)).toBe(true)
    expect(readFileSync(BUNDLE, 'utf-8')).not.toMatch(/^\s*import\b|\bimport\(|from ["']node:/m)
  })

  it('converts, validates and merges where compiling code at run time is forbidden', () => {
    const script = `
      import { readFileSync } from 'node:fs'
      import { convert, mergeWorkouts } from ${JSON.stringify(BUNDLE)}
      const { workouts } = await convert({ csv: readFileSync(${JSON.stringify(FIXTURE)}, 'utf-8') })
      console.log(workouts.length, mergeWorkouts(workouts, workouts).summary.unchanged)
      const long = readFileSync(${JSON.stringify(FIXTURE)}, 'utf-8').replaceAll('Example Push', 'x'.repeat(201))
      const { report } = await convert({ csv: long })
      console.log(report.warnings.filter((w) => w.type === 'validation').length)`
    const { stdout, stderr } = spawnSync(
      'node',
      ['--disallow-code-generation-from-strings', '--input-type=module', '-e', script],
      { encoding: 'utf-8' }
    )
    expect(stderr).toBe('')
    expect(stdout.trim().split('\n')).toEqual(['2 2', '1'])
  })
})
