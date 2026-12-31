/**
 * Entry point for web pages: everything that reads a file, and nothing that needs Node.
 *
 * It is bundled into one file without dependencies. The schema check is compiled at build time,
 * so it also runs under a Content-Security-Policy without 'unsafe-eval'.
 */
export { convert, detectFormat } from './convert.js'
export { mergeWorkouts } from './merge.js'
export { ConvertError, FormatDetectionError, CSVParseError } from './errors.js'
export type { MergeResult, MergeSummary } from './merge.js'
export type {
  SourceFormat,
  ConvertOptions,
  ConvertResult,
  ConvertedWorkout,
  ConversionWarning,
  ConversionReport,
} from './types.js'
