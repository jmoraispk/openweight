// Modified in the jmoraispk/openweight fork; see CHANGES.md
import Papa from 'papaparse'
import { CSVParseError } from '../errors.js'
import type { ParsedCSV } from '../types.js'

export function parseCSV(csv: string): ParsedCSV {
  const text = csv.trim()
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    delimiter: headerDelimiter(text),
    skipEmptyLines: true,
    transformHeader: (header) => header.trim(),
  })

  if (result.errors.length > 0) {
    const critical = result.errors.filter((e) => e.type !== 'FieldMismatch')
    if (critical.length > 0) {
      throw new CSVParseError(
        `CSV parsing failed: ${critical[0].message}`,
        critical
      )
    }
  }

  if (!result.meta.fields || result.meta.fields.length === 0) {
    throw new CSVParseError('CSV has no headers')
  }

  return {
    headers: result.meta.fields,
    rows: result.data,
  }
}

/** The separator that splits the header into most columns. Decimal commas in the rows cannot mislead it. */
function headerDelimiter(text: string): string {
  const header = text.split(/\r?\n/, 1)[0].replace(/"[^"]*"/g, '')
  const count = (d: string): number => header.split(d).length
  return [',', ';', '\t'].reduce((best, d) => (count(d) > count(best) ? d : best))
}
