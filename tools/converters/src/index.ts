// Modified in the jmoraispk/openweight fork; see CHANGES.md
export { convert, detectFormat } from './convert.js'
export { mergeWorkouts } from './merge.js'
export { isJefit } from './parsers/jefit.js'
export { ConvertError, FormatDetectionError, CSVParseError } from './errors.js'
export { createAIProvider } from './ai/provider.js'
export { MappingCache } from './ai/cache.js'
export type { MergeResult, MergeSummary } from './merge.js'
export type {
  SourceFormat,
  ConvertOptions,
  ConvertResult,
  ConvertedWorkout,
  IntermediateRow,
  ColumnMapping,
  ConversionWarning,
  ConversionReport,
  SourceParser,
  ParsedCSV,
} from './types.js'
export type {
  AIProvider,
  AIProviderOptions,
  ColumnMappingRequest,
  AIColumnMapping,
  ExerciseNormRequest,
  AIExerciseMapping,
} from './ai/provider.js'
