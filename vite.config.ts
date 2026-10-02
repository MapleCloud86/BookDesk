import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync, readdirSync } from 'node:fs'

// PDF.js 的中文字符映射、标准字体与解码资源随站发布，阅读不依赖外部 CDN。
function pdfAssets() {
  const assets = new Map<string, Uint8Array>()
  for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    const root = new URL(`./node_modules/pdfjs-dist/${folder}/`, import.meta.url)
    for (const name of readdirSync(root)) assets.set(`/pdfjs/${folder}/${name}`, readFileSync(new URL(name, root)))
  }
  return {
    name: 'pdf-assets',
    configureServer(server: import('vite').ViteDevServer) {
      server.middlewares.use((req, res, next) => {
        const key = req.url?.split('?')[0]
        const bytes = key && assets.get(key)
        if (!bytes) return next()
        res.setHeader('Content-Type', key.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream')
        res.end(bytes)
      })
    },
    generateBundle(this: import('rollup').PluginContext) {
      for (const [path, source] of assets) this.emitFile({ type: 'asset', fileName: path.slice(1), source })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfAssets()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // 端口固定且不漂移：IndexedDB / localStorage 是按 origin 隔离的，
  // 端口一换就等于换了一个空书库（书籍、筛选偏好全都「像是被刷新了」）。
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
})
