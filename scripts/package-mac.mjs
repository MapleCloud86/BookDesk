import { build } from 'electron-builder'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
const require = createRequire(import.meta.url)
const config = require('../desktop/electron-builder.cjs')
const root = new URL('..', import.meta.url).pathname
execFileSync(process.execPath, [root + 'scripts/build-cloud-helper.mjs'], { stdio: 'inherit' })
await build({ config, ...(process.argv.includes('--dir') ? { dir: true } : {}) })
