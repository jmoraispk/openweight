// Modified in the jmoraispk/openweight fork; see CHANGES.md
/**
 * Parse various date string formats into ISO 8601 date-time strings.
 *
 * Supported formats:
 * - "2024-01-15 10:30:00" (Strong format)
 * - "2024-01-15T10:30:00Z" (ISO 8601)
 * - "15 Jan 2024, 10:30" (Hevy format)
 * - "Jan 15, 2024 10:30 AM" / "Jan 15, 2024, 10:30 AM"
 * - "01/15/2024 10:30"
 */
export function parseDate(raw: string): string | null {
  if (!raw || !raw.trim()) return null

  const s = raw.trim()

  // Already ISO 8601 with timezone
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2}|Z)$/.test(s)) {
    return s
  }

  // ISO-like without timezone: "2024-01-15T10:30:00"
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s)) {
    return s + 'Z'
  }

  // Strong format: "2024-01-15 10:30:00"
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    return s.replace(' ', 'T') + 'Z'
  }

  // "2024-01-15 10:30"
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) {
    return s.replace(' ', 'T') + ':00Z'
  }

  // Date only: "2024-01-15"
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return s + 'T00:00:00Z'
  }

  // "15 Jan 2024, 10:30" (Hevy) or "15 Jan 2024 10:30"
  const hevyMatch = s.match(
    /^(\d{1,2})\s+(\w{3})\s+(\d{4})[,\s]+(\d{1,2}):(\d{2})$/
  )
  if (hevyMatch) {
    const [, day, mon, year, hour, min] = hevyMatch
    const monthNum = monthToNum(mon)
    if (monthNum === null) return null
    return `${year}-${pad(monthNum)}-${pad(Number(day))}T${pad(Number(hour))}:${min}:00Z`
  }

  // "Jan 15, 2024 10:30 AM"
  const usMatch = s.match(
    /^(\w{3})\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*(AM|PM)?$/i
  )
  if (usMatch) {
    const [, mon, day, year, hourStr, min, ampm] = usMatch
    const monthNum = monthToNum(mon)
    if (monthNum === null) return null
    let hour = Number(hourStr)
    if (ampm) {
      if (ampm.toUpperCase() === 'PM' && hour !== 12) hour += 12
      if (ampm.toUpperCase() === 'AM' && hour === 12) hour = 0
    }
    return `${year}-${pad(monthNum)}-${pad(Number(day))}T${pad(hour)}:${min}:00Z`
  }

  // MM/DD/YYYY HH:MM
  const slashMatch = s.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})$/
  )
  if (slashMatch) {
    const [, month, day, year, hour, min] = slashMatch
    return `${year}-${pad(Number(month))}-${pad(Number(day))}T${pad(Number(hour))}:${min}:00Z`
  }

  return null
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

function monthToNum(mon: string): number | null {
  return MONTHS[mon.toLowerCase().slice(0, 3)] ?? null
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

// ============================================
// Time zones
// ============================================

/** Whether the text itself says which instant it means, as parseDate reads it. */
export function hasOffset(raw: string): boolean {
  return /T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2}|Z)$/.test(raw.trim())
}

/** "+01:00" as milliseconds. Older Node versions and browsers do not take it as a time zone. */
function fixedOffset(timeZone: string): number | undefined {
  const match = timeZone.match(/^([+-])(0\d|1[0-4]):([0-5]\d)$/)
  if (!match) return undefined
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * 60000
}

/** Whether it is a name such as "Europe/Lisbon", or an offset such as "+01:00". */
export function isTimeZone(timeZone: string): boolean {
  if (fixedOffset(timeZone) !== undefined) return true
  try {
    new Intl.DateTimeFormat('en', { timeZone })
    return true
  } catch {
    return false
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>()

/** The wall clock in a time zone at an instant, as the milliseconds it would be in UTC. */
function wallClock(ms: number, timeZone: string): number {
  const offset = fixedOffset(timeZone)
  if (offset !== undefined) return ms + offset
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
    formatters.set(timeZone, formatter)
  }
  const part: Record<string, string> = {}
  for (const { type, value } of formatter.formatToParts(ms)) part[type] = value
  return Date.parse(`${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}Z`)
}

/** An instant as ISO 8601 with the offset of the time zone, so the local time stays readable. */
export function withOffset(ms: number, timeZone: string): string {
  const whole = Math.floor(ms / 1000) * 1000
  const local = wallClock(whole, timeZone)
  const minutes = Math.round((local - whole) / 60000)
  const time = new Date(local).toISOString().slice(0, 19)
  if (minutes === 0) return `${time}Z`
  const abs = Math.abs(minutes)
  return `${time}${minutes < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/**
 * Read a date like parseDate, and give a local time the offset it had in `timeZone`.
 * Without a time zone a local time is written as if it were UTC. Returns null for impossible dates.
 */
export function parseDateIn(
  raw: string,
  timeZone?: string,
  warn?: (message: string) => void
): string | null {
  const iso = parseDate(raw)
  if (!iso) return null
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  if (hasOffset(raw)) return iso
  if (new Date(ms).toISOString().slice(0, 10) !== iso.slice(0, 10)) return null // e.g. 31 February
  if (!timeZone) return iso

  const offsets = [ms - 864e5, ms + 864e5].map((t) => wallClock(t, timeZone) - t)
  const instants = [...new Set(offsets.map((o) => ms - o))]
  const matching = instants.filter((t) => wallClock(t, timeZone) === ms)
  if (matching.length !== 1) {
    warn?.(`"${raw}" happened twice or never because the clocks changed: the offset before the change was used`)
  }
  return withOffset(matching[0] ?? instants[0], timeZone)
}
