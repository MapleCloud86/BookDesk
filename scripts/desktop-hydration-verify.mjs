/* 真实 Provider 的异步同步竞争：读取旧结果时继续编辑，不能丢本机更改。 */
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import http from 'node:http'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
const root = new URL('..', import.meta.url).pathname
const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<div id="root"></div>') })
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const url = `http://127.0.0.1:${server.address().port}`
const cache = join(process.env.HOME, 'Library/Caches/ms-playwright')
const folder = readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name)).sort().at(-1)
const sub = readdirSync(join(cache, folder)).find((name) => name.startsWith('chrome-mac'))
const browser = await chromium.launch({ executablePath: join(cache, folder, sub, 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing') })
try {
  for (const kind of ['library', 'session', 'partial-session']) {
    const page = await browser.newPage()
    await page.goto(url)
    await page.evaluate((mode) => {
      window.data = mode === 'library'
        ? { library: { books: [{ id: 'b1', title: '原书', cover: { color: '#333', glyph: '书' }, tags: [], addedAt: 1 }], categories: [], annotations: [], view: 'card' } }
        : { sessions: [{ id: 's1', title: '会话', createdAt: 1 }], 'session:s1:events': [{ id: 'e1', seq: 1, ts: 1, type: 'user.message', payload: { text: '原提问' } }] }
      if (mode === 'partial-session') window.data['session:s1:events'] = []
      let sequence = 0
      window.shuanDesktop = { version: 1, storage: {
        read: async (key) => {
          const result = { value: structuredClone(window.data[key] ?? null), revision: String(++sequence) }
          if (window.delay === key) { window.captured = true; await new Promise((done) => { window.release = done }) }
          return result
        },
        write: async (key, value) => { window.data[key] = structuredClone(value); return { value, revision: String(++sequence) } },
      }, onChanged: () => () => {}, onRuntimeError: () => () => {}, onPrepareClose: () => () => {} }
    }, kind)
    const imports = kind === 'library'
      ? `import {LibraryProvider,useLibraryActions,useLibraryState,useLibraryStatus} from './src/modules/library/store.tsx';function Probe(){window.actions=useLibraryActions();window.state=useLibraryState();window.ready=useLibraryStatus().ready;return null;}const Provider=LibraryProvider;`
      : `import {SessionProvider,useSession} from './src/modules/chat/session/store.tsx';function Probe(){window.session=useSession();window.ready=window.session.ready;return null;}const Provider=SessionProvider;`
    const bundle = await build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';${imports}createRoot(document.getElementById('root')).render(React.createElement(Provider,null,React.createElement(Probe)));`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', tsconfig: join(root, 'tsconfig.json'), define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'css', setup(builder) { builder.onLoad({ filter: /\.css$/ }, () => ({ contents: 'export default {}', loader: 'js' })) } }] })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.waitForFunction(() => window.ready)
    if (kind === 'partial-session') {
      assert.equal(await page.evaluate(() => window.session.sessions.length), 1, '未到达事件不能被当作旧空会话删除')
      await page.close()
      continue
    }
    await page.evaluate((mode) => { window.delay = mode === 'library' ? 'library' : 'session:s1:events'; window.dispatchEvent(new Event('shuan-storage-remote')) }, kind)
    await page.waitForFunction(() => window.captured)
    await page.evaluate((mode) => { if (mode === 'library') window.actions.dispatch({ type: 'set-rating', id: 'b1', rating: 5 }); else window.session.append('assistant.message', { text: '同步期间的回复' }) }, kind)
    await page.evaluate(() => { window.delay = null; window.release() })
    await page.waitForTimeout(400)
    if (kind === 'library') {
      assert.equal(await page.evaluate(() => window.state.books[0].rating), 5)
      assert.equal(await page.evaluate(() => window.data.library.books[0].rating), 5)
    } else {
      assert.ok(await page.evaluate(() => window.session.events.some((event) => event.payload.text === '同步期间的回复')))
      assert.ok(await page.evaluate(() => window.data['session:s1:events'].some((event) => event.payload.text === '同步期间的回复')))
    }
    await page.close()
  }
  console.log('✓ 延迟同步读取期间修改评分或接收对话回复，界面与保存结果均保留')
} finally { await browser.close(); await new Promise((done) => server.close(done)) }
