// Modified in the jmoraispk/openweight fork; see CHANGES.md
import { validateWorkoutLog } from '@openweight/sdk'
import { parseCSV } from './parsers/csv.js'
import { strongParser } from './parsers/strong.js'
import { isStrongText, parseStrongText } from './parsers/strong-text.js'
import { hevyParser } from './parsers/hevy.js'
import { isJefit, parseJefit } from './parsers/jefit.js'
import { isOpenGymJson, openGymParser, parseOpenGymJson } from './parsers/opengym.js'
import { mapColumnsWithAI } from './mapping/column-mapper.js'
import { isTimeZone } from './transform/date.js'
import { transformRows } from './transform/transformer.js'
import { hasExerciseMapping } from './mapping/exercise-names.js'
import { buildReport } from './report.js'
import { FormatDetectionError, ConvertError } from './errors.js'
import type {
  ConvertOptions,
  ConvertResult,
  ConvertedWorkout,
  IntermediateRow,
  SourceFormat,
  SourceParser,
  ColumnMapping,
  ConversionWarning,
} from './types.js'
import type { AIColumnMapping, AIExerciseMapping } from './ai/provider.js'

import mappingsJson from './mapping/exercise-mappings.json' with { type: 'json' }

const PARSERS: SourceParser[] = [strongParser, hevyParser, openGymParser]

/**
 * Detect which app a file comes from: by its CSV headers, or by its shape for openGym's JSON
 * and the text Strong shares.
 */
export function detectFormat(csv: string): SourceFormat {
  // Check for JEFIT section markers before CSV parsing
  if (isJefit(csv)) return 'jefit'
  if (isOpenGymJson(csv)) return 'opengym'
  if (isStrongText(csv)) return 'strong'

  const { headers } = parseCSV(csv)
  for (const parser of PARSERS) {
    if (parser.detect(headers)) return parser.format
  }
  throw new FormatDetectionError()
}

/**
 * Convert the contents of a fitness app's export into openweight WorkoutLog objects.
 */
export async function convert(options: ConvertOptions): Promise<ConvertResult> {
  const { csv, format: formatOption } = options
  const warnings: ConversionWarning[] = []

  if (options.timeZone && !isTimeZone(options.timeZone)) {
    throw new ConvertError(
      `Unknown time zone "${options.timeZone}". Use a name such as Europe/Lisbon`,
      'UNKNOWN_TIME_ZONE'
    )
  }

  // Detect format early — JEFIT needs a completely different parse path
  const format = formatOption ?? detectFormat(csv)

  if (format === 'jefit') {
    return convertJefit(csv, format, options)
  }

  if (format === 'opengym' && isOpenGymJson(csv)) {
    return convertOpenGymJson(options)
  }

  if (format === 'strong' && isStrongText(csv)) {
    return convertStrongText(options)
  }

  // Parse CSV
  const { headers, rows } = parseCSV(csv)

  const parser = PARSERS.find((p) => p.format === format)
  if (!parser) {
    throw new ConvertError(`Unsupported format: ${format}`, 'UNSUPPORTED_FORMAT')
  }

  if (!parser.detect(headers)) {
    throw new ConvertError(
      `CSV headers do not match expected ${format} format`,
      'FORMAT_MISMATCH'
    )
  }

  // Map columns
  let columnMappings: ColumnMapping[] = parser.mapColumns(headers)
  let aiColumnMappings: AIColumnMapping[] | undefined
  // Tier 3: AI column mapping if provider is available
  if (options.ai) {
    const unmapped = columnMappings.filter((m) => m.tier === 'unmapped')
    if (unmapped.length > 0) {
      try {
        // Re-run with AI — we need the parser's exact/alias maps
        // The parser.mapColumns already ran Tier 1+2, so we pass through to AI
        const sampleRows = rows.slice(0, 5)
        const result = await mapColumnsWithAI(
          headers,
          knownColumns(columnMappings, 'exact'),
          knownColumns(columnMappings, 'fuzzy'),
          options.ai,
          sampleRows
        )
        columnMappings = result.mappings
        if (result.aiMappings.length > 0) {
          aiColumnMappings = result.aiMappings
        }
      } catch (err) {
        warnings.push({
          type: 'parse',
          message: `AI column mapping failed, falling back to Tier 1+2: ${err instanceof Error ? err.message : String(err)}`,
        })
      }
    }
  }

  const unmappedColumns = columnMappings.filter(
    (m) => m.tier === 'unmapped' && rows.some((row) => row[m.sourceColumn]?.trim())
  )
  for (const col of unmappedColumns) {
    warnings.push({
      type: 'unmapped_column',
      message: `Column "${col.sourceColumn}" was not mapped to any field`,
    })
  }

  // Parse rows into intermediate format
  const intermediateRows: IntermediateRow[] = []
  let skippedRows = 0
  const rowWarnings = new Map<string, { sourceRow: number; count: number }>()

  for (let i = 0; i < rows.length; i++) {
    if ('__parsed_extra' in rows[i]) {
      skippedRows++
      warnings.push({
        type: 'skipped_row',
        message: `Row ${i + 2} was skipped (more values than the header has columns, so they cannot be matched up)`,
        sourceRow: i + 2,
      })
      continue
    }
    const result = parser.parseRow(rows[i], i, options, (message) => {
      const seen = rowWarnings.get(message)
      if (seen) seen.count++
      else rowWarnings.set(message, { sourceRow: i + 2, count: 1 })
    })
    if (result) {
      intermediateRows.push(result)
    } else {
      skippedRows++
      warnings.push({
        type: 'skipped_row',
        message: `Row ${i + 2} was skipped (missing required fields)`,
        sourceRow: i + 2,
      })
    }
  }

  for (const [message, { sourceRow, count }] of rowWarnings) {
    warnings.push({ type: 'parse', message: count > 1 ? `${message} (${count} rows)` : message, sourceRow })
  }
  requireWeightUnit(intermediateRows)

  const result = await finish(intermediateRows, {
    format,
    options,
    totalRows: rows.length,
    skippedRows,
    columnMappings,
    warnings,
    idPrefix: format === 'opengym' ? 'opengym-csv' : format,
  })
  if (aiColumnMappings) result.report.aiColumnMappings = aiColumnMappings
  return result
}

/**
 * JEFIT-specific conversion path.
 * JEFIT is a multi-section composite file, not a flat CSV,
 * so it bypasses the flat CSV parse → detect → mapColumns pipeline
 * and rejoins at the transform step.
 */
async function convertJefit(
  csv: string,
  format: SourceFormat,
  options: ConvertOptions
): Promise<ConvertResult> {
  const {
    rows: intermediateRows,
    totalLogRows,
    skippedLogRows,
    warnings,
    columnMappings,
  } = parseJefit(csv, options)

  return finish(intermediateRows, {
    format,
    options,
    totalRows: totalLogRows,
    skippedRows: skippedLogRows,
    columnMappings,
    warnings,
    idPrefix: format,
  })
}

/** openGym's JSON backup: not a table, so it goes straight to the transform step. */
async function convertOpenGymJson(options: ConvertOptions): Promise<ConvertResult> {
  const { rows, totalSets, skippedSets, deletedIds, warnings } = parseOpenGymJson(options.csv, options)
  requireWeightUnit(rows)
  const result = await finish(rows, {
    format: 'opengym',
    options,
    totalRows: totalSets,
    skippedRows: skippedSets,
    columnMappings: [],
    warnings,
    idPrefix: 'opengym',
  })
  return { ...result, deletedIds }
}

/** The text Strong shares for one workout. Each line names its own units, so none can be missing. */
async function convertStrongText(options: ConvertOptions): Promise<ConvertResult> {
  const { rows, totalSets, skippedSets, warnings } = parseStrongText(options.csv, options)
  return finish(rows, {
    format: 'strong',
    options,
    totalRows: totalSets,
    skippedRows: skippedSets,
    columnMappings: [],
    warnings,
    idPrefix: 'strong-text',
  })
}

/** A weight without a unit is meaningless, and guessing one would corrupt the history. */
function requireWeightUnit(rows: IntermediateRow[]): void {
  if (rows.some((r) => r.weight !== undefined && r.weight > 0 && !r.weightUnit)) {
    throw new ConvertError(
      'This file does not state its weight unit. Set weightUnit (--weight-unit on the command line) to kg or lb',
      'WEIGHT_UNIT_REQUIRED'
    )
  }
}

interface FinishContext {
  format: SourceFormat
  options: ConvertOptions
  totalRows: number
  skippedRows: number
  columnMappings: ColumnMapping[]
  warnings: ConversionWarning[]
  idPrefix: string
}

/** The steps every format shares: exercise names, transform, validate, report. */
async function finish(
  intermediateRows: IntermediateRow[],
  { format, options, totalRows, skippedRows, columnMappings, warnings, idPrefix }: FinishContext
): Promise<ConvertResult> {
  // Track unmapped exercise names
  const exerciseNames = new Set(intermediateRows.map((r) => r.exerciseName))
  const unmappedExercises: string[] = []
  for (const name of exerciseNames) {
    if (!hasExerciseMapping(name, options.exerciseMappings)) {
      unmappedExercises.push(name)
    }
  }

  // AI exercise name normalization
  let aiExerciseSuggestions: AIExerciseMapping[] | undefined
  if (options.ai && unmappedExercises.length > 0) {
    try {
      const knownCanonicalNames = Object.values(mappingsJson as Record<string, string>)
      const uniqueCanonicals = [...new Set(knownCanonicalNames)]

      const suggestions = await options.ai.normalizeExerciseNames({
        unknownNames: unmappedExercises,
        knownCanonicalNames: uniqueCanonicals,
      })

      if (suggestions.length > 0) {
        aiExerciseSuggestions = suggestions
      }
    } catch (err) {
      warnings.push({
        type: 'parse',
        message: `AI exercise normalization failed: ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }

  // Transform into WorkoutLog objects
  const { workouts: rawWorkouts, warnings: transformWarnings } =
    transformRows(intermediateRows, { idPrefix, timeZone: options.timeZone })
  warnings.push(...transformWarnings)

  // Validate each workout
  const workouts: ConvertedWorkout[] = []
  for (const workout of rawWorkouts) {
    const result = validateWorkoutLog(workout)
    if (result.valid) {
      workouts.push(workout)
    } else {
      warnings.push({
        type: 'validation',
        message: `Workout on ${workout.date} failed validation`,
        details: result.errors.map((e) => `${e.path}: ${e.message}`).join('; '),
      })
    }
  }

  const report = buildReport({
    source: format,
    totalRows,
    convertedRows: totalRows - skippedRows,
    skippedRows,
    workouts,
    columnMappings,
    unmappedExercises,
    warnings,
  })

  // Attach AI results to report
  if (aiExerciseSuggestions) report.aiExerciseSuggestions = aiExerciseSuggestions

  return { workouts, report }
}

/** Columns the parser already recognised, in the shape mapColumnsWithAI expects. */
function knownColumns(mappings: ColumnMapping[], tier: ColumnMapping['tier']): Record<string, string> {
  const known: Record<string, string> = {}
  for (const m of mappings) {
    if (m.tier === tier && m.targetField) known[m.sourceColumn] = m.targetField
  }
  return known
}
