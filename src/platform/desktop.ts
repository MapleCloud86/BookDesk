/* 平台层只声明通用数据接口，不依赖书库或会话业务类型。 */
export interface DesktopSyncStatus {
  state: string
  message: string
  enabled: boolean
  pending: number
  lastSyncedAt: number | null
  conflicts: { key: string; annotationId: string; versions: { id: string; device: string; value: string }[] }[]
}
interface DesktopApi {
  version: number
  storage: {
    read(key: string): Promise<{ value: unknown; revision: string }>
    write(key: string, value: unknown, revision?: string): Promise<{ value: unknown; revision: string }>
    export(): Promise<Record<string, unknown>>
    importEmpty(values: Record<string, unknown>): Promise<boolean>
  }
  sync: {
    status(): Promise<DesktopSyncStatus>
    configure(enabled: boolean): Promise<DesktopSyncStatus>
    run(): Promise<DesktopSyncStatus>
    resolve(key: string, value: string): Promise<DesktopSyncStatus>
  }
  onChanged(listener: () => void): () => void
  onRuntimeError(listener: (message: string) => void): () => void
  onPrepareClose(listener: (id: string) => void): () => void
  finishClose(id: string, error?: string): Promise<boolean>
}
export const desktopApi = () => (window as Window & { shuanDesktop?: DesktopApi }).shuanDesktop
export const isDesktop = () => desktopApi()?.version === 1
