# Changes in this fork

This is a fork of [radupana/openweight](https://github.com/radupana/openweight), taken at version 0.13.0 (commit `dc1d208`).
The original is the work of its author and contributors and is licensed under [Apache-2.0](LICENSE), as is this fork. Modified
source files say so in their first line; modified files that cannot hold a comment are listed at the end.

## Added

- **Strong:** the semicolon layout with units in the header (`Weight (kg)`), the layout with unit columns, and the `W`, `D`,
  `F`, `Note` and `Rest Timer` rows. A rest timer becomes `restSeconds` of the set before it.
- **Strong, newest CSV:** the layout with `Timezone`, `Exercise`, `Set` and `Rest Timer (s)` columns. Its time zone is used, and
  beats the `timeZone` option. `Group` is not read, because no export with a value in it was available.
- **Strong, shared text:** the text the app shares for one workout; several can be pasted together. English only.
- **openGym** ([DuarteSantos8/openGym](https://github.com/DuarteSantos8/openGym)): the CSV export and the JSON backup.
  The backup has exercise ids without names. The names of openGym's 1,324 older built-in exercises are included, from an
  MIT-licensed dataset ([notice](tools/converters/THIRD_PARTY_NOTICES.txt)). The about 4,300 newer names were written for openGym
  under the AGPL and are not included; their ids are kept, and `exerciseNames` can supply names.
- **Repeat imports:** every converted workout has a stable `id`; `mergeWorkouts()` and `convert --merge` use it.
- **Web pages:** `@openweight/converters/browser`, one file without dependencies or run-time code generation.
- Options `timeZone` and `distanceUnit` (`--time-zone`, `--distance-unit`). The command line also accepts `--format jefit`.

## Changed

- Units are never guessed. A file with weights and no unit fails with `WEIGHT_UNIT_REQUIRED` instead of losing its workouts.
  A Strong distance without a unit is left out with a warning; it used to be read as metres.
- Decimal commas are read. Numbers that could mean two things (`1,000`) are left out with a warning.
- Rows with more values than the header has columns are skipped with a warning; they used to be read shifted.
- Two exercises that share a normalized name stay separate, and `exercise.sourceName` keeps the app's own name.
- All the different notes of an exercise are kept, not only the first.
- Superset ids are numbered from 1 in each workout. Hevy counts from 0, which used to fail validation.
- Impossible dates are skipped with a warning; they used to stop the conversion.

## Extra fields

The schemas are unchanged. Converted workouts use the format's allowance for additional properties:

| Field | Meaning |
|---|---|
| `id` | app and local start time, such as `strong:2026-01-05T18:02:11` (`strong-text:` for shared text), or the app's own id where it has one |
| `updatedAt` | last edit, from openGym's backup |
| `exercise.sourceName`, `exercise.sourceId` | the app's own name (when it differs from `name`) and id |
| `set.side` | `left` or `right` |

## What was checked

- **Strong** publishes no description of its CSV. The layouts, the row markers and the units come from exports that people
  have published. The newest layout was checked against one small real export, without set types, RPE, distances, rest times or
  exercise notes. The shared text follows samples too; its labels, notes, RPE, times and distances come from other projects'
  samples and parsers. That `W`, `D` and `F` mean warm-up, drop set and failure is inferred.
- **openGym** support follows its own exporter and data model at commit `1160bc0`. No real export was tested.
- All example data in the tests added here is invented.

## Modified files without a notice of their own

`.gitignore`, `package-lock.json`, `tools/converters/package.json`, and the Markdown files `README.md`, `docs/cli/index.md`,
`docs/migrate/index.md` and `docs/migrate/strong.md`.
