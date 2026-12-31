// Modified in the jmoraispk/openweight fork; see CHANGES.md
import { Command } from 'commander'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { resolvePath } from '../resolve-path.js'
import { convert, detectFormat, mergeWorkouts, createAIProvider, MappingCache } from '@openweight/converters'
import { isValidWorkoutLog } from '@openweight/sdk'
import type { SourceFormat, ConversionReport, AIColumnMapping, AIExerciseMapping } from '@openweight/converters'
import type { DistanceUnit, WeightUnit, WorkoutLog } from '@openweight/sdk'

const FORMATS: readonly SourceFormat[] = ['strong', 'hevy', 'jefit', 'opengym']
const DISTANCE_UNITS: readonly DistanceUnit[] = ['m', 'km', 'ft', 'mi', 'yd']

export const convertCommand = new Command('convert')
  .description('Convert an export from a fitness app into openweight JSON')
  .argument('<file>', 'File to convert (CSV, an openGym JSON backup, or text shared from Strong)')
  .option(
    '-f, --format <format>',
    'Source format: strong, hevy, jefit, opengym. Auto-detected if not specified.'
  )
  .option(
    '-u, --weight-unit <unit>',
    'Weight unit, used only if the file does not state one: kg or lb'
  )
  .option(
    '--distance-unit <unit>',
    'Distance unit, used only if the file does not state one: m, km, ft, mi or yd'
  )
  .option('--time-zone <zone>', 'Where the workouts took place, e.g. Europe/Lisbon (files give local times)')
  .option('-o, --output <file>', 'Output file (default: stdout)')
  .option('--merge', 'Add to the workouts already in the output file, without doubling any', false)
  .option('--pretty', 'Pretty-print JSON output', false)
  .option('--report', 'Print conversion report to stderr', false)
  .option('--ai-assist', 'Use AI to map unknown columns and normalize exercise names', false)
  .option('--auto-approve', 'Skip confirmation prompts for AI suggestions', false)
  .option('--ai-model <model>', 'AI model to use (default: gpt-4.1-mini)')
  .action(async (file: string, options: {
    format?: string
    weightUnit?: string
    distanceUnit?: string
    timeZone?: string
    merge: boolean
    output?: string
    pretty: boolean
    report: boolean
    aiAssist: boolean
    autoApprove: boolean
    aiModel?: string
  }) => {
    try {
      const csv = readFileSync(resolvePath(file), 'utf-8')

      // Validate format option
      let format: SourceFormat | undefined
      if (options.format) {
        format = FORMATS.find((f) => f === options.format)
        if (!format) {
          console.error(`Error: Unknown format "${options.format}". Supported: ${FORMATS.join(', ')}`)
          process.exit(1)
        }
      }

      // Validate weight unit
      let weightUnit: WeightUnit | undefined
      if (options.weightUnit) {
        if (options.weightUnit !== 'kg' && options.weightUnit !== 'lb') {
          console.error(`Error: Invalid weight unit "${options.weightUnit}". Use: kg or lb`)
          process.exit(1)
        }
        weightUnit = options.weightUnit
      }

      // Validate distance unit
      const distanceUnit = DISTANCE_UNITS.find((u) => u === options.distanceUnit)
      if (options.distanceUnit && !distanceUnit) {
        console.error(`Error: Invalid distance unit "${options.distanceUnit}". Use: ${DISTANCE_UNITS.join(', ')}`)
        process.exit(1)
      }

      if (options.merge && !options.output) {
        console.error('Error: --merge needs --output, the file to add to')
        process.exit(1)
      }

      // Auto-detect format if not specified
      if (!format) {
        try {
          format = detectFormat(csv)
        } catch {
          console.error(
            `Error: Could not auto-detect the format. Use --format to specify one of: ${FORMATS.join(', ')}`
          )
          process.exit(1)
        }
      }

      // Set up AI provider if requested
      let ai
      let cache: MappingCache | undefined
      if (options.aiAssist) {
        try {
          ai = await createAIProvider({ model: options.aiModel })
          cache = new MappingCache()
          console.error('AI-assisted conversion enabled')
        } catch (err) {
          console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
          process.exit(1)
        }
      }

      let result = await convert({ csv, format, weightUnit, distanceUnit, timeZone: options.timeZone, ai })

      // Handle AI suggestions with interactive confirmation
      if (options.aiAssist && cache) {
        let needsRerun = false
        const confirmedExerciseMappings: Record<string, string> = {}

        // Column mapping suggestions
        if (result.report.aiColumnMappings?.length) {
          console.error('\nAI column mapping suggestions:')
          for (const m of result.report.aiColumnMappings) {
            console.error(`  "${m.sourceColumn}" → ${m.targetField} (confidence: ${(m.confidence * 100).toFixed(0)}%, ${m.reasoning})`)
          }

          if (!options.autoApprove) {
            const accepted = await promptConfirm('Accept these column mappings?')
            if (accepted) {
              // Save to cache
              const cacheEntry: Record<string, string> = {}
              for (const m of result.report.aiColumnMappings) {
                cacheEntry[m.sourceColumn] = m.targetField
              }
              cache.setColumnMappings(
                result.report.columnMappings.map((m) => m.sourceColumn),
                cacheEntry
              )
              cache.save()
              console.error('Column mappings saved to cache.')
            }
          } else {
            // Auto-approve: save to cache
            const cacheEntry: Record<string, string> = {}
            for (const m of result.report.aiColumnMappings) {
              cacheEntry[m.sourceColumn] = m.targetField
            }
            cache.setColumnMappings(
              result.report.columnMappings.map((m) => m.sourceColumn),
              cacheEntry
            )
            cache.save()
          }
        }

        // Exercise name suggestions
        if (result.report.aiExerciseSuggestions?.length) {
          console.error('\nAI exercise name suggestions:')
          for (const s of result.report.aiExerciseSuggestions) {
            console.error(`  "${s.originalName}" → "${s.canonicalName}" (confidence: ${(s.confidence * 100).toFixed(0)}%, ${s.reasoning})`)
          }

          let accepted = options.autoApprove
          if (!options.autoApprove) {
            accepted = await promptConfirm('Accept these exercise name mappings?')
          }

          if (accepted) {
            for (const s of result.report.aiExerciseSuggestions) {
              confirmedExerciseMappings[s.originalName] = s.canonicalName
              cache.setExerciseMapping(s.originalName, s.canonicalName)
            }
            cache.save()
            needsRerun = true
            console.error('Exercise mappings saved to cache.')
          }
        }

        // Re-run with confirmed exercise mappings applied
        if (needsRerun) {
          console.error('Re-running conversion with confirmed mappings...')
          result = await convert({
            csv,
            format,
            weightUnit,
            distanceUnit,
            timeZone: options.timeZone,
            ai,
            exerciseMappings: confirmedExerciseMappings,
          })
        }
      }

      // Always print AI-related warnings to stderr when --ai-assist is on
      if (options.aiAssist) {
        const aiWarnings = result.report.warnings.filter(
          (w) => w.message.includes('AI ')
        )
        for (const w of aiWarnings) {
          console.error(`Warning: ${w.message}`)
        }
      }

      if (result.workouts.length === 0) {
        console.error('Error: No valid workouts produced from conversion')
        if (result.report.warnings.length > 0) {
          console.error('\nWarnings:')
          for (const w of result.report.warnings) {
            console.error(`  ${w.message}`)
          }
        }
        process.exit(1)
      }

      // Output JSON
      let workouts: WorkoutLog[] = result.workouts
      if (options.merge && options.output) {
        const merged = mergeWorkouts(readWorkouts(resolvePath(options.output)), result.workouts, {
          deletedIds: result.deletedIds,
        })
        workouts = merged.workouts
        const { added, updated, unchanged, deleted } = merged.summary
        console.error(`Merged: ${added} added, ${updated} updated, ${unchanged} unchanged, ${deleted} deleted`)
      }
      const output = JSON.stringify(
        workouts.length === 1 ? workouts[0] : workouts,
        null,
        options.pretty ? 2 : undefined
      )

      if (options.output) {
        writeFileSync(resolvePath(options.output), output + '\n')
        console.error(`Wrote ${workouts.length} workout(s) to ${options.output}`)
      } else {
        process.stdout.write(output + '\n')
      }

      // Print report
      if (options.report) {
        printReport(result.report)
      } else if (result.report.warnings.length > 0) {
        console.error(`${result.report.warnings.length} warning(s). Use --report to see them`)
      }

      process.exit(0)
    } catch (err) {
      console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    }
  })

/** The workouts already in the output file. Anything else in it is refused rather than overwritten. */
function readWorkouts(path: string): WorkoutLog[] {
  if (!existsSync(path)) return []
  let content: unknown
  try {
    content = JSON.parse(readFileSync(path, 'utf-8'))
  } catch {
    throw new Error(`${path} is not JSON, so nothing was merged into it`)
  }
  const workouts: unknown[] = Array.isArray(content) ? content : [content]
  if (!workouts.every(isValidWorkoutLog)) {
    throw new Error(`${path} does not hold openweight workouts, so nothing was merged into it`)
  }
  return workouts
}

function printReport(report: ConversionReport): void {
  console.error('\n--- Conversion Report ---')
  console.error(`Source:     ${report.source}`)
  console.error(`Rows:       ${report.convertedRows}/${report.totalRows} converted, ${report.skippedRows} skipped`)
  console.error(`Workouts:   ${report.workoutCount}`)
  console.error(`Exercises:  ${report.exerciseCount}`)

  if (report.unmappedExercises.length > 0) {
    console.error(`\nUnmapped exercises (kept as-is):`)
    for (const name of report.unmappedExercises) {
      console.error(`  - ${name}`)
    }
  }

  if (report.aiColumnMappings?.length) {
    console.error(`\nAI column mappings (${report.aiColumnMappings.length}):`)
    for (const m of report.aiColumnMappings) {
      console.error(`  "${m.sourceColumn}" → ${m.targetField}`)
    }
  }

  if (report.aiExerciseSuggestions?.length) {
    console.error(`\nAI exercise suggestions (${report.aiExerciseSuggestions.length}):`)
    for (const s of report.aiExerciseSuggestions) {
      console.error(`  "${s.originalName}" → "${s.canonicalName}"`)
    }
  }

  if (report.warnings.length > 0) {
    console.error(`\nWarnings (${report.warnings.length}):`)
    for (const w of report.warnings) {
      console.error(`  ${w.message}`)
    }
  }
}

function promptConfirm(message: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  return new Promise((resolve) => {
    rl.question(`${message} [Y/n] `, (answer) => {
      rl.close()
      resolve(answer.trim().toLowerCase() !== 'n')
    })
  })
}
