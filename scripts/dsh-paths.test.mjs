/* 书案 · 项目隔离回归：从其他目录启动也必须使用同一个项目依赖和配置。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { readFileSync } from 'node:fs'
import { PROJECT_ROOT, resolveDshPaths } from '../server/dsh-paths.mjs'

test('安装版本与项目声明和 lockfile 一致，依赖不使用浮动范围', () => {
  const read = (name) => JSON.parse(readFileSync(join(PROJECT_ROOT, name), 'utf8'))
  const source = read('package.json').dependencies['@deepseek-ai/dsh']
  assert.equal(source, 'file:vendor/dsh/packages/dsh')
  const declared = read('vendor/dsh/packages/dsh/package.json').version
  assert.equal(read('package-lock.json').packages['node_modules/@deepseek-ai/dsh'].resolved, source)
  assert.equal(read('package-lock.json').packages['node_modules/@deepseek-ai/dsh'].version, declared)
  assert.equal(read('node_modules/@deepseek-ai/dsh/package.json').version, declared)
})

test('默认程序来自项目依赖，home 保持原位置', () => {
  const paths = resolveDshPaths({ env: {} })
  assert.equal(paths.bin, join(PROJECT_ROOT, 'node_modules/@deepseek-ai/dsh/lib/bin.js'))
  assert.equal(paths.home, join(PROJECT_ROOT, 'agent/dsh-home'))
  assert.ok(isAbsolute(paths.workspace))
  assert.ok(!paths.workspace.startsWith(PROJECT_ROOT + '/'))
})

test('不同项目隔离 workspace，同一项目路径稳定', () => {
  const first = resolveDshPaths({ env: {}, projectRoot: join(tmpdir(), 'bookdesk-a') })
  const second = resolveDshPaths({ env: {}, projectRoot: join(tmpdir(), 'bookdesk-b') })
  assert.notEqual(first.workspace, second.workspace)
  assert.equal(first.workspace, resolveDshPaths({ env: {}, projectRoot: join(tmpdir(), 'bookdesk-a') }).workspace)
  assert.equal(first.bin, '') // 不得回退个人缓存
})

test('显式相对路径以项目为基准，无效程序不会静默回退', () => {
  const paths = resolveDshPaths({ env: { SHUAN_DSH_HOME: 'custom-home', SHUAN_DSH_WORKSPACE: '../outside', SHUAN_DSH_BIN: 'missing.js' } })
  assert.equal(paths.home, join(PROJECT_ROOT, 'custom-home'))
  assert.equal(paths.workspace, join(PROJECT_ROOT, '../outside'))
  assert.equal(paths.bin, '')
})
