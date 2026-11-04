import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
const root = new URL('..', import.meta.url).pathname
execFileSync(process.execPath, [join(root, 'scripts/build-cloud-helper.mjs')], { stdio: 'inherit' })
const result = JSON.parse(execFileSync(join(root, 'desktop/native/build/ShuanCloudSync.app/Contents/MacOS/ShuanCloudSync'), [], { input: JSON.stringify({ command: 'account', container: 'iCloud.cn.shuan.verification.unconfigured', root: mkdtempSync(join(tmpdir(), 'shuan-cloud-helper-')) }), encoding: 'utf8' }))
assert.equal(result.available, false)
assert.equal(result.fatal, false)
assert.match(result.message, /权限/)
console.log('✓ 未配置 CloudKit 权限时明确不可用，不访问云端或丢弃本机数据')
