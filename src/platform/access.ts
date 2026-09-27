/* 启动时确定存储身份，切换身份必须重新加载整页，禁止复用上一个身份的状态。 */
export interface Access { id: string; role: 'owner' | 'guest' | 'local'; remaining: number | null }
export const isWeb = () => Boolean((window as Window & { __SHUAN_WEB__?: boolean }).__SHUAN_WEB__)
let access: Access = { id: 'local', role: 'local', remaining: null }
export const currentAccess = () => access
export const canConfigure = () => access.role !== 'guest'
export async function refreshAccess(): Promise<Access> {
  if (!isWeb()) return access
  const res = await fetch('/api/access')
  if (!res.ok) throw new Error('无法连接服务，请稍后重试')
  const next = await res.json() as Access
  if (access.role !== 'local' && (access.role !== next.role || access.id !== next.id)) {
    window.location.reload()
    throw new Error('身份已变更，正在重新载入')
  }
  access = next
  window.dispatchEvent(new Event('shuan-access'))
  return access
}

/** 身份绑定防止另一标签页登录后，旧页面以新 cookie 提交旧数据。 */
export function accessFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (!isWeb()) return fetch(input, init)
  const headers = new Headers(init.headers)
  headers.set('X-Shuan-Identity', access.id)
  return fetch(input, { ...init, headers }).then((res) => {
    if (res.status === 401) window.location.reload()
    return res
  })
}
export function streamIdentity(): string {
  return isWeb() ? `?identity=${encodeURIComponent(access.id)}` : ''
}
