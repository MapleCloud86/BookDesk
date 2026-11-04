/* 单窗口桌面宿主：数据、桥与同步由应用生命周期管理。 */
const { app, BrowserWindow, ipcMain, session, shell, Menu, dialog, protocol, net } = require('electron')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { existsSync, readFileSync } = require('node:fs')

app.setName('书案')
app.setPath('userData', process.env.SHUAN_DESKTOP_DATA || join(app.getPath('appData'), 'BookDesk'))
let window, store, runtime, sync, timer, quitting = false, closingId = null, closeTimer
const appRoot = join(__dirname, '..')
const pageOrigin = 'shuan://app/'
protocol.registerSchemesAsPrivileged([{ scheme: 'shuan', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
const lock = app.requestSingleInstanceLock()
if (!lock) app.quit()
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus() } })
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    requestClose()
  })
  app.whenReady().then(start).catch(async (error) => {
    dialog.showErrorBox('书案启动失败', error.message)
    await cleanup(); quitting = true; app.quit()
  })
}
const send = (channel, value) => { if (window && !window.isDestroyed()) window.webContents.send(channel, value) }
function authorized(event) {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !event.senderFrame.url.startsWith(pageOrigin)) throw new Error('未授权的桌面数据请求')
}
function handle(name, handler) { ipcMain.handle(`shuan:${name}`, (event, ...args) => { authorized(event); return handler(...args) }) }

async function start() {
  const [{ DesktopStore }, { startDesktopRuntime }, { DesktopSync, nativeTransport }] = await Promise.all([import('./store.mjs'), import('./runtime.mjs'), import('./sync.mjs')])
  const root = app.getPath('userData')
  store = new DesktopStore(root)
  runtime = await startDesktopRuntime({ root, appRoot, executable: process.execPath, electron: true, stub: process.env.SHUAN_DSH_STUB === '1', onError: (message) => send('shuan:runtime-error', message) })
  const configFile = join(__dirname, 'icloud-build.json')
  const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}
  const helper = app.isPackaged
    ? join(process.resourcesPath, 'cloud', 'ShuanCloudSync.app', 'Contents', 'MacOS', 'ShuanCloudSync')
    : join(__dirname, 'native', 'build', 'ShuanCloudSync.app', 'Contents', 'MacOS', 'ShuanCloudSync')
  sync = new DesktopSync(store, nativeTransport({ helper, container: config.container, root }), () => send('shuan:changed'))
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [runtime.url + '/*'] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, 'X-Shuan-Desktop-Token': runtime.token } })
  })
  // A stable origin preserves local preferences while loopback ports remain isolated per run.
  protocol.handle('shuan', (request) => {
    const url = new URL(request.url)
    if (url.host !== 'app' || (request.initiatorOrigin && request.initiatorOrigin !== 'shuan://app')) return new Response('未授权', { status: 403 })
    return net.fetch(runtime.url + url.pathname + url.search, { method: request.method, headers: { 'Content-Type': request.headers.get('Content-Type') || 'application/json', 'X-Shuan-Desktop-Token': runtime.token }, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, duplex: 'half' })
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  window = new BrowserWindow({ title: '书案', width: 1280, height: 860, minWidth: 760, minHeight: 560, show: false, backgroundColor: '#f7f4ec', webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } })
  window.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(pageOrigin)) event.preventDefault() })
  window.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' } })
  window.on('close', (event) => { if (!quitting) { event.preventDefault(); requestClose() } })
  window.on('ready-to-show', () => window.show())
  handle('read', (key) => store.read(key))
  handle('write', (key, value, revision) => store.write(key, value, revision))
  handle('export', () => store.export())
  handle('import', (values) => { store.importEmpty(values); send('shuan:changed'); return true })
  handle('sync-status', () => sync.status())
  handle('sync-configure', async (enabled) => { await sync.configure(enabled); return enabled ? sync.run() : sync.status() })
  handle('sync-run', () => sync.run())
  handle('sync-resolve', (key, value) => { store.resolveConflict(key, value); send('shuan:changed'); return sync.status() })
  handle('finish-close', async (id, error) => {
    if (id !== closingId) throw new Error('关闭请求已失效')
    clearTimeout(closeTimer); closingId = null
    if (error) { dialog.showErrorBox('数据尚未保存', String(error)); return false }
    quitting = true
    await cleanup()
    app.quit()
    return true
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '书案', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { label: '退出书案', accelerator: 'Cmd+Q', click: requestClose }] },
    { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '显示', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'zoom' }] },
  ]))
  await window.loadURL(pageOrigin)
  timer = setInterval(() => { if (!closingId) void sync.run() }, 30_000)
  timer.unref()
  app.on('activate', () => { window.show(); void sync.run() })
  void sync.run()
}
function requestClose() {
  if (closingId || quitting || !window) return
  closingId = randomUUID()
  send('shuan:prepare-close', closingId)
  closeTimer = setTimeout(() => { closingId = null; dialog.showErrorBox('暂时无法退出', '保存请求未完成。请等待当前操作完成后重试。') }, 15_000)
}
async function cleanup() {
  clearInterval(timer); clearTimeout(closeTimer)
  if (sync) await sync.stop()
  if (runtime) await runtime.close()
  store?.close()
}
