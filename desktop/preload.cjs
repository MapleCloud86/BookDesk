/* 页面只能使用明确的数据能力，不能获得文件系统、shell 或任意 IPC。 */
const { contextBridge, ipcRenderer } = require('electron')
const invoke = (name, ...args) => ipcRenderer.invoke(`shuan:${name}`, ...args)
const subscribe = (channel, listener) => {
  const receive = (_event, value) => listener(value)
  ipcRenderer.on(channel, receive)
  return () => ipcRenderer.removeListener(channel, receive)
}
contextBridge.exposeInMainWorld('shuanDesktop', {
  version: 1,
  storage: {
    read: (key) => invoke('read', key),
    write: (key, value, revision) => invoke('write', key, value, revision),
    export: () => invoke('export'),
    importEmpty: (values) => invoke('import', values),
  },
  sync: {
    status: () => invoke('sync-status'), configure: (enabled) => invoke('sync-configure', enabled),
    run: () => invoke('sync-run'), resolve: (key, value) => invoke('sync-resolve', key, value),
  },
  onChanged: (listener) => subscribe('shuan:changed', listener),
  onRuntimeError: (listener) => subscribe('shuan:runtime-error', listener),
  onPrepareClose: (listener) => subscribe('shuan:prepare-close', listener),
  finishClose: (id, error) => invoke('finish-close', id, error),
})
