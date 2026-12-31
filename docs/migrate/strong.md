# Migrate from Strong

Export your entire training history from Strong and convert it to openweight format in under a minute.

## Step 1: Export from Strong

1. Open the **Strong** app
2. Go to **Settings** (gear icon)
3. Tap **Export Workout Data**
4. Choose **CSV** format
5. Save or share the file (e.g., `strong.csv`)

::: tip
Strong exports all your workout history in a single CSV file. Every workout, every exercise, every set — it's all there.
:::

## Step 2: Convert

```bash
npx @openweight/cli convert strong.csv -o workouts.json --pretty
```

::: warning Weight unit
Newer exports state the unit, and it is read from the file. Older ones don't. The converter then stops and asks for `--weight-unit kg` or `--weight-unit lb`: use the one you had set in Strong. Distances work the same way with `--distance-unit`, but are left out with a warning rather than stopping.
:::

::: tip
The newest exports (with a `Timezone` column) say where each workout took place. Older ones do not: add `--time-zone Europe/Lisbon` (your own) to record the real offset. To import a newer export later, add `--merge`: workouts already in the output file are not doubled.
:::

That's it. Your training history is now in `workouts.json`.

## Step 3: Verify (optional)

Validate the output:

```bash
npx @openweight/cli validate workouts.json
```

Or add `--report` to the convert command to see conversion stats:

```bash
npx @openweight/cli convert --weight-unit kg strong.csv -o workouts.json --pretty --report
```

Example output:
```
--- Conversion Report ---
Source:     strong
Rows:       4218/4218 converted, 0 skipped
Workouts:   247
Exercises:  31
```

## Single workouts, shared as text

Strong can also share one workout as text. Save it as a `.txt` file, with as many workouts below each other as you like, and
convert it the same way:

```
Push day
Tuesday, March 4, 2025 at 6:30 PM

Bench Press (Barbell)
Set 1: 60 kg × 8 reps
Set 2: 60 kg × 6 reps
```

- Only the English form is read. Lines that are not understood are left out with a warning.
- The text has no workout duration and gives the start to the minute, so prefer the CSV for a whole history.
- With `--merge`, a workout that arrives both ways is kept once, in its CSV form. This needs both to show the same start time.
- The text does not say which time zone its times are in. Check one workout before you set `--time-zone`.
- Assistance weights (`-20 kg`) are left out with a warning. Added weights (`+20 kg`) are read as the weight, as in the CSV.

## What Gets Converted

| Strong field | openweight field | Notes |
|---|---|---|
| Date | `date` | Converted to ISO 8601 |
| Workout Name | `name` | |
| Duration | `durationSeconds` | Parsed from "1h 23m" format |
| Exercise Name | `exercise.name` | Normalized when possible |
| Set Order | Set array position | |
| Weight | `weight` + `unit` | Unit from the file, else from `--weight-unit` |
| Reps | `reps` | |
| Distance | `distance` + `distanceUnit` | When present |
| Seconds | `durationSeconds` (set) | For timed exercises |
| RPE | `rpe` | When tracked |
| Notes, Exercise Notes | `notes` on exercise | |
| Timezone | Offset in `date` | Newest layout; beats `--time-zone` |
| Rest Timer | `restSeconds` on the set | Newest layout has it as a column |
| Group | | Not read; reported when it has a value |
| Workout Notes | `notes` on workout | |

### Exercise Name Normalization

Common Strong exercise names are automatically mapped to canonical names:

| Strong name | openweight name |
|---|---|
| Barbell Bench Press | Bench Press |
| Barbell Squat | Squat |
| Barbell Deadlift | Deadlift |
| Lat Pulldown (Cable) | Lat Pulldown |

Exercises that don't have a known mapping are kept as-is and flagged in the report.

### Set Types

| Strong set type | openweight set type |
|---|---|
| Number, Normal | (default working set) |
| `W`, Warm Up | `warmup` |
| `D`, Drop Set | `dropset` |
| `F`, Failure | `toFailure: true` |
| `Note` row | `notes` on exercise |
| `Rest Timer` row | `restSeconds` on the set before it |

## Full CLI Reference

```
npx @openweight/cli convert <file> [options]

Options:
  -f, --format <format>       Source format (auto-detected from headers)
  -u, --weight-unit <unit>    Weight unit: kg or lb, if the file does not state one
  -o, --output <file>         Output file (default: stdout)
  --pretty                    Pretty-print JSON output
  --report                    Print conversion report to stderr
```

## Example Output

A single workout from Strong converts to:

```json
{
  "date": "2024-03-15T07:30:00.000Z",
  "name": "Push Day",
  "durationSeconds": 4380,
  "exercises": [
    {
      "exercise": {
        "name": "Bench Press"
      },
      "sets": [
        { "reps": 5, "weight": 100, "unit": "kg", "rpe": 7 },
        { "reps": 5, "weight": 100, "unit": "kg", "rpe": 8 },
        { "reps": 5, "weight": 100, "unit": "kg", "rpe": 8.5 }
      ]
    },
    {
      "exercise": {
        "name": "Overhead Press"
      },
      "sets": [
        { "reps": 8, "weight": 50, "unit": "kg" },
        { "reps": 8, "weight": 50, "unit": "kg" },
        { "reps": 7, "weight": 50, "unit": "kg" }
      ]
    }
  ]
}
```

Multiple workouts are output as a JSON array.

## Troubleshooting

### "This file does not state its weight unit"

Older Strong exports don't include units. Add `--weight-unit kg` or `--weight-unit lb` to match your Strong app settings.

### Exercise names look different

The converter normalizes common names (e.g., "Barbell Bench Press" becomes "Bench Press"). This makes data consistent across apps. Original names are never lost: they are kept in `exercise.sourceName`.

### Some exercises show as "unmapped"

This is normal. The converter has mappings for ~60 common exercises. Anything not in the mapping table is kept exactly as it appears in Strong.
