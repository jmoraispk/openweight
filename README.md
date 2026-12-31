# openweight

**Open data format for strength training.**

> **This is a fork** of [radupana/openweight](https://github.com/radupana/openweight), created by
> [@radupana](https://github.com/radupana), who designed the format, the SDKs and the converters. It keeps the name and the
> Apache-2.0 licence. It adds the Strong CSV layouts now in circulation, workouts shared from Strong as text, [openGym](https://github.com/DuarteSantos8/openGym)
> files, repeat imports that do not double, and a converter file for web pages. [CHANGES.md](CHANGES.md) lists every change.
>
> The `@openweight` packages on npm and Maven are the original's and do not have these additions. Build this repository to
> use them.

Your training data belongs to you, not to any one app.

## Why openweight?

Strength training data is trapped in silos. Each app has its own export format, its own idea of what a "workout"
or "set" means, and no reliable way to move your history between tools. When you switch apps, you lose years of data.
When
an app shuts down, your history disappears.

**openweight** is a vendor-neutral JSON format that solves this:

- **Export from one app, import to another** — no more lock-in
- **Archive your training history** — in a format that will outlast any app
- **Analyze with any tool** — standard JSON that works everywhere

## Core Schemas

| Schema              | Purpose                                                            |
|---------------------|--------------------------------------------------------------------|
| **WorkoutLog**      | Completed workouts with actual reps, weight, RPE                   |
| **WorkoutTemplate** | Planned workouts with targets (reps, percentage-based weight, RPE) |
| **Program**         | Multi-week training programs composed of templates                 |
| **LifterProfile**   | Athlete data, PRs, 1RMs, height, bodyweight history                |

## Quick Example

```json
{
  "$schema": "https://openweight.dev/schemas/workout-log.schema.json",
  "date": "2024-01-15T09:00:00Z",
  "exercises": [
    {
      "exercise": {
        "name": "Squat"
      },
      "sets": [
        {
          "reps": 5,
          "weight": 140,
          "unit": "kg",
          "rpe": 7
        },
        {
          "reps": 5,
          "weight": 140,
          "unit": "kg",
          "rpe": 8
        },
        {
          "reps": 5,
          "weight": 140,
          "unit": "kg",
          "rpe": 8.5
        }
      ]
    }
  ]
}
```

## Getting Started

**TypeScript/JavaScript:**

```bash
npm install @openweight/sdk
```

```typescript
import {parseWorkoutLog, isValidWorkoutLog} from '@openweight/sdk';

const log = parseWorkoutLog(jsonString);
console.log(log.exercises[0].exercise.name); // "Squat"
```

**Kotlin/JVM:**

```kotlin
implementation("io.github.radupana:openweight-sdk:0.4.0")
```

```kotlin
val log = parseWorkoutLog(jsonString)
println(log.exercises[0].exercise.name) // "Squat"
```

## CLI

### Use this fork

```bash
npm install && npm run build
node tools/cli/dist/index.js convert strong.csv -o workouts.json --merge --time-zone Europe/Lisbon
```

`--merge` adds to the workouts already in the file without doubling any. Below, `npx @openweight/cli` is the published
original; replace it with `node tools/cli/dist/index.js` for this fork.

### Convert your workout data

Export your data from your app, then convert it to openweight JSON:

**From Strong:**
1. Strong app → Settings → Export Workout Data → CSV
2. Run:
```bash
npx @openweight/cli convert strong.csv -o workouts.json --pretty
```
Add `--weight-unit kg` (or `lb`) if it says that the file does not state its unit.

**From openGym:**
1. openGym → Settings → Data → Export as CSV (or the JSON backup)
2. Run:
```bash
node tools/cli/dist/index.js convert opengym.csv -o workouts.json --pretty
```

**From Hevy:**
1. Hevy app → Profile → Settings → Export & Import Data
2. Run:
```bash
npx @openweight/cli convert hevy.csv -o workouts.json --pretty
```

The source format is auto-detected from CSV headers. Use `--format` to override.

### Validate openweight files

```bash
# Auto-detects schema type (workout-log, program, etc.)
npx @openweight/cli validate workout.json

# Explicit schema type
npx @openweight/cli validate --schema workout-log workout.json
```

### AI-Assisted Conversion

When the converter encounters unknown CSV columns or exercise names, you can use `--ai-assist` to let an LLM help map them:

```bash
# Requires OPENAI_API_KEY environment variable
npx @openweight/cli convert export.csv --ai-assist --pretty

# Or use a local model via Ollama
OPENWEIGHT_AI_URL=http://localhost:11434/v1 npx @openweight/cli convert export.csv --ai-assist
```

AI suggestions are shown for your approval before being applied. Confirmed mappings are cached locally (`~/.openweight/mapping-cache.json`) so the same columns/exercises resolve instantly next time.

### All CLI options

```
openweight convert <file>
  -f, --format <format>       Source format: strong, hevy, jefit, opengym (auto-detected)
  -u, --weight-unit <unit>    Weight unit, if the file does not state one: kg or lb
  --distance-unit <unit>      Distance unit, if the file does not state one: m, km, ft, mi or yd
  --time-zone <zone>          Where the workouts took place, e.g. Europe/Lisbon
  -o, --output <file>         Output file (default: stdout)
  --merge                     Add to the output file without doubling workouts
  --pretty                    Pretty-print JSON
  --report                    Print conversion report to stderr
  --ai-assist                 Use AI to map unknown columns and exercise names
  --ai-model <model>          AI model to use (default: gpt-4o-mini)
  --auto-approve              Skip confirmation prompts for AI suggestions

openweight validate <file>
  -s, --schema <type>         Schema: workout-log, workout-template, program, lifter-profile
```

### Supported formats

| App        | Format | Notes                                    |
|------------|--------|------------------------------------------|
| **Strong** | CSV, shared text | Three CSV layouts, and the text of the app's share button; units read from the file, `--weight-unit` only if it has none |
| **openGym** | CSV, JSON backup | [DuarteSantos8/openGym](https://github.com/DuarteSantos8/openGym) |
| **JEFIT**  | CSV    | Requires `--weight-unit` (kg or lb)      |
| **Hevy**   | CSV    | Auto-detects units from kg/lbs columns   |

## In a web page

`npm run build` writes `tools/converters/dist/browser.js`: one file with no dependencies. It reads the file on the person's
device, so nothing is uploaded, and it works under a Content-Security-Policy without `unsafe-eval`.

```js
import { convert, mergeWorkouts } from './browser.js'

const { workouts, report } = await convert({
  csv: await file.text(), // the File the person picked; the app is detected
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  // weightUnit: 'kg',    // only needed after the error below
})
const { workouts: all, summary } = mergeWorkouts(stored, workouts) // summary: { added, updated, unchanged, deleted }
```

If the file does not say whether weights are kg or lb, `convert` throws an error with `code: 'WEIGHT_UNIT_REQUIRED'`: ask the
person and call it again with `weightUnit`. `report.warnings` says what was left out.

## Documentation

Full documentation, schema reference, and interactive playground at **[openweight.dev](https://openweight.dev)**

## SDKs

| SDK        | Package                                                                                                      | Status    |
|------------|--------------------------------------------------------------------------------------------------------------|-----------|
| TypeScript | [@openweight/sdk](https://www.npmjs.com/package/@openweight/sdk)                                             | Published |
| Kotlin     | [io.github.radupana:openweight-sdk](https://central.sonatype.com/artifact/io.github.radupana/openweight-sdk) | Published |

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup.

### Releasing

Both SDKs share the same version. Releases are automated via GitHub Actions:

1. Merge a PR with a [Conventional Commit](https://www.conventionalcommits.org/) title:
    - `feat:` → minor bump
    - `fix:` → patch bump
    - `feat!:` or `BREAKING CHANGE:` → major bump
2. The workflow creates a GitHub release and publishes to npm + Maven Central

## License

Apache-2.0
