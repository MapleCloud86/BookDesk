import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// tokens.css / base.css 由 shadcn.css 在 @layer base 中引入
import './styles/shadcn.css'
import './styles/dsh-surface.css'
import { bootPlugins } from './app/bootPlugins'
import { bootImporters } from '@/modules/library/importers'
import App from './app/App'

// 启动内置插件（阅读器 / 面板 / Agent / 命令）与导入器（epub / pdf）
bootPlugins()
bootImporters()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
