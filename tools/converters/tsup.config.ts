// Modified in the jmoraispk/openweight fork; see CHANGES.md
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { defineConfig, type Options } from 'tsup'
import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import standaloneCode from 'ajv/dist/standalone/index.js'

type Plugin = NonNullable<Options['esbuildPlugins']>[number]

/**
 * The SDK compiles its schemas at run time with `new Function`, which many pages forbid through
 * their Content-Security-Policy. For the browser file the same check is compiled here instead.
 */
const precompiledValidation: Plugin = {
  name: 'precompiled-validation',
  setup(build) {
    build.onResolve({ filter: /^@openweight\/sdk$/ }, () => ({ path: 'sdk', namespace: 'precompiled' }))
    build.onLoad({ filter: /.*/, namespace: 'precompiled' }, () => {
      const schemaUrl = new URL('../../schemas/workout-log.schema.json', import.meta.url)
      const ajv = new Ajv({ allErrors: true, code: { source: true } })
      addFormats(ajv)
      const validate = ajv.compile(JSON.parse(readFileSync(schemaUrl, 'utf-8')))
      return {
        resolveDir: createRequire(import.meta.url).resolve('ajv').replace(/ajv[\\/]dist.*$/, ''),
        contents: `${standaloneCode(ajv, validate)}
          const check = module.exports
          module.exports = {
            validateWorkoutLog: (data) => check(data)
              ? { valid: true, errors: [] }
              : { valid: false, errors: check.errors.map((e) => ({ path: e.instancePath || '/', message: e.message })) },
          }`,
      }
    })
  },
}

/** The notice has to travel with the exercise names, also when only the built file is copied. */
const banner = { js: `/*!\n${readFileSync('THIRD_PARTY_NOTICES.txt', 'utf-8')}*/` }

export default defineConfig([
  {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    sourcemap: true,
    banner,
  },
  {
    // One file without dependencies, so a page can load it with <script type="module">
    entry: ['src/browser.ts'],
    format: ['esm'],
    platform: 'browser',
    dts: true,
    sourcemap: true,
    banner,
    noExternal: [/.*/],
    esbuildPlugins: [precompiledValidation],
  },
])
