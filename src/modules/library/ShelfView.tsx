import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useLibraryActions, useSelection, useVisibleBooks } from './store'
import { navigate } from '@/platform/router'
import { loadShelfCamera, saveShelfCamera } from '@/modules/library/storage'
import type { BookFormat } from './types'
import { FormatBadge } from './parts'
import s from './ShelfView.module.css'

/* ============================================================
   3D 书架视图（Three.js）
   自定义轨道控制 + 射线拾取：点击选中、双击阅读、悬停高亮。
   ============================================================ */

const SHELF_W = 4.2
const START_X = -1.9
const BOOK_DEPTH = 0.33
const ROWS = [0.16, 0.86, 1.56]
const WOOD = 0x3a342e
const WOOD_LIGHT = 0x4a423b

function hash01(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h / 4294967296
}

function makeSpineTexture(title: string, color: string): THREE.CanvasTexture {
  const w = 128
  const h = 512
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, w, h)
  const grad = ctx.createLinearGradient(0, 0, w, 0)
  grad.addColorStop(0, 'rgba(255,255,255,0.2)')
  grad.addColorStop(0.18, 'rgba(255,255,255,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)

  const chars = Array.from(title).slice(0, 7)
  ctx.fillStyle = 'rgba(255,255,255,0.96)'
  ctx.font = '600 34px "Noto Serif SC", "Songti SC", serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const lineH = 40
  const startY = 52 + ((7 - chars.length) * lineH) / 2
  chars.forEach((ch, i) => ctx.fillText(ch, 64, startY + i * lineH))

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

interface SceneRefs {
  renderer: THREE.WebGLRenderer
  camera: THREE.PerspectiveCamera
  bookGroup: THREE.Group
  meshes: Map<string, THREE.Mesh>
  raycaster: THREE.Raycaster
  pointer: THREE.Vector2
  orbit: { theta: number; phi: number; radius: number; target: THREE.Vector3 }
  disposed: boolean
}

interface HoverInfo {
  title: string
  author: string
  format: BookFormat
}

export function ShelfView() {
  const { dispatch } = useLibraryActions()
  const { books: visibleBooks } = useVisibleBooks()
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const refsRef = useRef<SceneRefs | null>(null)
  const [hover, setHover] = useState<HoverInfo | null>(null)

  const books = visibleBooks
  const selectedIds = useSelection()

  // 场景初始化（一次）
  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 50)

    scene.add(new THREE.AmbientLight(0xffffff, 1.1))
    const key = new THREE.DirectionalLight(0xffffff, 1.6)
    key.position.set(4, 7, 6)
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xffffff, 0.7)
    fill.position.set(-4, 2, 4)
    scene.add(fill)

    const wood = new THREE.MeshStandardMaterial({ color: WOOD, roughness: 0.85, metalness: 0.05 })
    const woodLight = new THREE.MeshStandardMaterial({ color: WOOD_LIGHT, roughness: 0.9, metalness: 0.05 })
    const shelf = new THREE.Group()
    const back = new THREE.Mesh(new THREE.BoxGeometry(SHELF_W + 0.12, 2.1, 0.03), woodLight)
    back.position.set(0, 1.0, -BOOK_DEPTH - 0.04)
    shelf.add(back)
    for (const [i, y] of ROWS.entries()) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(SHELF_W, 0.035, BOOK_DEPTH + 0.08), wood)
      board.position.set(0, y, 0)
      shelf.add(board)
      if (i === 0) {
        const side = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.1, BOOK_DEPTH + 0.08), wood)
        side.position.set(-SHELF_W / 2, 1.0, 0)
        shelf.add(side)
        const side2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.1, BOOK_DEPTH + 0.08), wood)
        side2.position.set(SHELF_W / 2, 1.0, 0)
        shelf.add(side2)
      }
    }
    scene.add(shelf)

    const bookGroup = new THREE.Group()
    scene.add(bookGroup)

    const orbit = { theta: 0.35, phi: 1.18, radius: 3.6, target: new THREE.Vector3(0, 0.95, 0) }
    // 视角是「视图状态」的一部分：进来时回到上次看的位置
    void loadShelfCamera().then((cam) => {
      if (!cam || refsRef.current?.disposed) return
      orbit.theta = cam.theta
      orbit.phi = cam.phi
      orbit.radius = cam.radius
    })
    let camTimer = 0
    const saveCamera = () => {
      window.clearTimeout(camTimer)
      camTimer = window.setTimeout(() => {
        void saveShelfCamera({ theta: orbit.theta, phi: orbit.phi, radius: orbit.radius })
      }, 400)
    }
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()

    refsRef.current = {
      renderer,
      camera,
      bookGroup,
      meshes: new Map(),
      raycaster,
      pointer,
      orbit,
      disposed: false,
    }

    const applyCamera = () => {
      const v = new THREE.Vector3().setFromSpherical(
        new THREE.Spherical(orbit.radius, orbit.phi, orbit.theta),
      )
      camera.position.set(orbit.target.x + v.x, orbit.target.y + v.y, orbit.target.z + v.z)
      camera.lookAt(orbit.target)
    }

    const setSize = () => {
      const w = container.clientWidth
      const h = container.clientHeight
      if (w === 0 || h === 0) return
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    setSize()

    let dragging = false
    let moved = 0
    let downX = 0
    let downY = 0
    let downId: string | null = null
    let lastClick = 0
    let lastClickId = ''

    const pick = (clientX: number, clientY: number): THREE.Mesh | null => {
      const rect = canvas.getBoundingClientRect()
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(bookGroup.children, false)
      return hits.length ? (hits[0].object as THREE.Mesh) : null
    }

    const onDown = (e: PointerEvent) => {
      dragging = true
      moved = 0
      downX = e.clientX
      downY = e.clientY
      downId = pick(e.clientX, e.clientY)?.userData.bookId ?? null
    }

    const onMove = (e: PointerEvent) => {
      if (dragging) {
        const dx = e.clientX - downX
        const dy = e.clientY - downY
        moved = Math.max(moved, Math.abs(dx) + Math.abs(dy))
        orbit.theta -= dx * 0.005
        orbit.phi = Math.min(1.5, Math.max(0.35, orbit.phi - dy * 0.005))
        saveCamera()
        downX = e.clientX
        downY = e.clientY
      } else {
        const m = pick(e.clientX, e.clientY)
        const ud = m?.userData as { title?: string; author?: string; format?: BookFormat } | undefined
        setHover(ud && ud.title ? { title: ud.title, author: ud.author ?? '', format: ud.format ?? 'epub' } : null)
        canvas.style.cursor = m ? 'pointer' : 'grab'
        refsRef.current?.meshes.forEach((mesh, id) => {
          const sc = id === m?.userData.bookId ? 1.05 : 1
          mesh.scale.set(sc, sc, sc)
        })
      }
    }

    const onUp = (e: PointerEvent) => {
      dragging = false
      if (moved < 6 && downId) {
        const now = Date.now()
        const isDbl = now - lastClick < 320 && lastClickId === downId
        lastClick = now
        lastClickId = downId
        if (isDbl) {
          dispatch({ type: 'open-book', id: downId })
          navigate(`#/read/${encodeURIComponent(downId)}`)
        } else if (e.ctrlKey || e.metaKey || e.shiftKey) dispatch({ type: 'toggle-select', id: downId })
        else dispatch({ type: 'select', id: downId })
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      orbit.radius = Math.min(6, Math.max(2, orbit.radius + e.deltaY * 0.002))
      saveCamera()
    }

    canvas.addEventListener('pointerdown', onDown)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })

    const ro = new ResizeObserver(setSize)
    ro.observe(container)

    let raf = 0
    const loop = () => {
      if (refsRef.current?.disposed) return
      applyCamera()
      renderer.render(scene, camera)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    return () => {
      const r = refsRef.current
      if (r) r.disposed = true
      window.clearTimeout(camTimer)
      cancelAnimationFrame(raf)
      ro.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('wheel', onWheel)
      bookGroup.traverse((o) => {
        const mesh = o as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        const mat = mesh.material
        if (Array.isArray(mat)) mat.forEach((mm) => mm.dispose())
        else if (mat) mat.dispose()
      })
      renderer.dispose()
      refsRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 构建 / 重建书籍网格
  useEffect(() => {
    const r = refsRef.current
    if (!r) return
    r.meshes.forEach((mesh) => {
      mesh.geometry.dispose()
      const mat = mesh.material
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
      else if (mat) mat.dispose()
    })
    r.meshes.clear()
    r.bookGroup.clear()

    let row = 0
    let x = START_X
    for (const book of books) {
      const h01 = hash01(book.id)
      const thickness = 0.055 + h01 * 0.075
      const height = 0.5 + h01 * 0.12
      if (x + thickness / 2 > SHELF_W / 2 - 0.12) {
        row += 1
        x = START_X
      }
      if (row >= ROWS.length) break

      const color = new THREE.Color(book.cover.color)
      const spineMat = new THREE.MeshStandardMaterial({
        map: makeSpineTexture(book.title, book.cover.color),
        roughness: 0.55,
        metalness: 0.05,
      })
      const sideMat = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05 })
      const pageMat = new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.9, metalness: 0 })

      const geo = new THREE.BoxGeometry(thickness, height, BOOK_DEPTH)
      const mesh = new THREE.Mesh(geo, [sideMat, sideMat, pageMat, pageMat, spineMat, sideMat])
      const baseY = ROWS[row] + 0.02
      mesh.position.set(x + thickness / 2, baseY + height / 2, 0)
      mesh.userData = { bookId: book.id, title: book.title, author: book.author, format: book.format }
      r.bookGroup.add(mesh)
      r.meshes.set(book.id, mesh)
      x += thickness + 0.02
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [books])

  // 选中高亮
  useEffect(() => {
    const r = refsRef.current
    if (!r) return
    r.meshes.forEach((mesh, id) => {
      const selected = selectedIds.includes(id)
      const mat = mesh.material
      const setEmissive = (m: THREE.MeshStandardMaterial) => {
        m.emissive.set(selected ? (m.color ?? new THREE.Color(0xffffff)) : 0x000000)
        m.emissiveIntensity = selected ? 0.55 : 0
      }
      if (Array.isArray(mat)) (mat as THREE.MeshStandardMaterial[]).forEach(setEmissive)
      else setEmissive(mat as THREE.MeshStandardMaterial)
    })
  }, [selectedIds])

  return (
    <div className={s.root} ref={containerRef}>
      <canvas ref={canvasRef} className={s.canvas} />
      {hover && (
        <div className={s.tooltip}>
          <span className={s.tooltipTitle}>{hover.title}</span>
          <span className={s.tooltipAuthor}>{hover.author}</span>
          <FormatBadge format={hover.format} />
        </div>
      )}
      <div className={s.hint}>拖拽旋转 · 滚轮缩放 · 点击选中 · 双击阅读</div>
    </div>
  )
}
