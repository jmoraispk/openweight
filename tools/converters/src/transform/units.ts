// Modified in the jmoraispk/openweight fork; see CHANGES.md
import type { WeightUnit, DistanceUnit } from '@openweight/sdk'

const VALID_WEIGHT_UNITS: Set<string> = new Set(['kg', 'lb'])
const VALID_DISTANCE_UNITS: Set<string> = new Set(['m', 'km', 'ft', 'mi', 'yd'])

export function isValidWeightUnit(unit: string): unit is WeightUnit {
  return VALID_WEIGHT_UNITS.has(unit)
}

export function isValidDistanceUnit(unit: string): unit is DistanceUnit {
  return VALID_DISTANCE_UNITS.has(unit)
}

export function parseWeightUnit(raw: string | undefined): WeightUnit | undefined {
  if (!raw) return undefined
  const normalized = raw.trim().toLowerCase()
  // Handle common variations
  if (normalized === 'lbs' || normalized === 'lb' || normalized === 'pounds') return 'lb'
  if (normalized === 'kg' || normalized === 'kgs' || normalized === 'kilograms') return 'kg'
  return isValidWeightUnit(normalized) ? normalized : undefined
}

export function parseDistanceUnit(raw: string | undefined): DistanceUnit | undefined {
  if (!raw) return undefined
  const normalized = raw.trim().toLowerCase().replace(/\.$/, '')
  if (/^met(er|re)s?$/.test(normalized)) return 'm'
  if (/^(kilomet(er|re)s?|kms)$/.test(normalized)) return 'km'
  if (normalized === 'feet' || normalized === 'foot') return 'ft'
  if (normalized === 'miles' || normalized === 'mile') return 'mi'
  if (normalized === 'yards' || normalized === 'yard' || normalized === 'yds') return 'yd'
  return isValidDistanceUnit(normalized) ? normalized : undefined
}

/**
 * Read a number written with a decimal point or a decimal comma.
 *
 * Returns undefined for a blank cell, and undefined with a warning for text that is not a number
 * or that could mean two things ("1,000" may be 1 or 1000).
 */
export function parseNumber(
  raw: string | undefined,
  field = 'Value',
  warn?: (message: string) => void
): number | undefined {
  const s = raw?.trim()
  if (!s) return undefined
  const num = Number(s)
  if (isFinite(num)) return num

  if (/^-?[1-9]\d{0,2},\d{3}$/.test(s)) {
    warn?.(`${field} "${s}" could be a decimal or a thousands number, so it was left out`)
    return undefined
  }
  if (/^-?\d+,\d+$/.test(s)) return Number(s.replace(',', '.'))
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''))
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'))

  warn?.(`${field} "${s}" is not a number, so it was left out`)
  return undefined
}
