# Migrate from openGym

This reads files from [DuarteSantos8/openGym](https://github.com/DuarteSantos8/openGym). Other projects share the name and are
not supported.

## Step 1: Export from openGym

Go to **Settings → Data** and choose **Export as CSV**. The JSON backup works too.

| | CSV | JSON backup |
|---|---|---|
| Names of built-in exercises | Yes | The 1,324 older ones; the newer ones by id only |
| Exact start times | Local, to the minute | Yes |
| openGym's own workout ids and deletions | No | Yes |

If you only want one, take the CSV. If you import both with `--merge`, each workout is stored once and gets its names from the CSV.

## Step 2: Convert

```bash
npx @openweight/cli convert opengym.csv --time-zone Europe/Lisbon -o workouts.json --merge
```

Use your own time zone. It is needed to recognise a CSV workout and a backup workout as the same one.

## What Gets Converted

| openGym | openweight |
|---|---|
| Warm-up, drop, failure | `type: warmup`, `type: dropset`, `toFailure: true` |
| Rest-pause and cluster sets (backup) | `type: rest-pause`, `type: cluster` |
| Left and right side | one set each, with `side` |
| RPE, RIR | `rpe`, `rir` |
| Supersets | `supersetId` |
| Exercise id, body part | `exercise.sourceId`, `exercise.category` |

Sets that were planned but not ticked off are left out. Incline, resistance level, tempo, bands and set colours are not converted;
for the CSV, the report lists the columns that held data.
