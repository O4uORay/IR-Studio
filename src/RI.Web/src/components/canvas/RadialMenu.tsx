import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Camera, FolderHeart, Heart, ImagePlus, LayoutGrid, Maximize2, NotebookPen, Palette, ScanSearch, Settings, X, Copy, FolderOpen } from 'lucide-react'
import type { Asset } from '../../types'
import type { CategoryAlbum } from '../../utils/categoryAlbums'
import { DEFAULT_RADIAL, isHotkeyEditingTarget, type HotkeySettings, type RadialMode } from '../../utils/hotkeyRegistry'
import { ASSET_ACTIONS, BLANK_ACTIONS, HUB, aimFlick, finishGesture, radialPosition, radialSector, type Point, type AssetAction, type BlankAction, type WheelAction } from '../../utils/radial'
import { tr as ui, useInterfaceLanguage } from '../../utils/uiLanguage'
import { CategoryAlbumSubmenu } from './ContextMenu'
import '../../styles/radial.css'

type Command = () => void
type Props = {
  hotkeys: HotkeySettings
  blocked: boolean
  motionOff: boolean
  selected?: string
  resolve: (path: string) => Asset | undefined
  commands: (asset: Asset) => Partial<Record<Exclude<AssetAction, 'album'>, Command>>
  blank: Partial<Record<BlankAction, Command>>
  albums: readonly CategoryAlbum[]
  counts: ReadonlyMap<string, number>
  addToAlbum: (asset: Asset, id?: string) => void
}
export type RadialHandle = {
  press: (event: ReactPointerEvent<HTMLDivElement>) => void
  aux: (event: MouseEvent<HTMLDivElement>) => void
  key: (code: string, cursor: Point, gallery: HTMLElement | null) => boolean
}
type Activation = {
  origin: Point
  center: ReturnType<typeof radialPosition>
  asset?: Asset
  start: number
  mode: RadialMode
  pointer?: number
  code?: string
}
const ids = {
  favorite: Heart, album: FolderHeart, prism: Palette, similar: ScanSearch, locate: FolderOpen, viewer: Maximize2,
  add: ImagePlus, wall: LayoutGrid, dedupe: Copy, note: NotebookPen, snap: Camera, settings: Settings
}
const cardSelector = '.cs-gallery-card[data-asset-path],.cs-list-row[data-asset-path]'
const obstructed = () => isHotkeyEditingTarget(document.activeElement) ||
  !!document.querySelector('.jr-editor,.ir-aa-shell,.cs-modal-shade,[aria-modal="true"],[data-hotkey-recorder],.cs-context-menu:not(.cs-context-submenu)')

// No permanent window listeners. The parent forwards only the gallery's middle
// press/auxclick and its existing hotkey handler. Movement stays in this subtree.
export const RadialMenu = forwardRef<RadialHandle, Props>(function RadialMenu(props, ref) {
  const [active, setActive] = useState<Activation>()
  const consumed = useRef(false)
  const { enabled, mode } = props.hotkeys.radial ?? DEFAULT_RADIAL
  const available = enabled && !props.blocked
  const current = active?.asset && props.resolve(active.asset.path)
  const valid = available && (!active?.asset || current?.id === active.asset.id)
  useLayoutEffect(() => { if (active && !valid) setActive(undefined) }, [active, valid])

  useImperativeHandle(ref, () => ({
    press(e) {
      if (e.button !== 1) return
      consumed.current = false
      if (!available || props.hotkeys.bindings.radial || e.defaultPrevented || !e.isPrimary || e.buttons !== 4 ||
          isHotkeyEditingTarget(e.target) || obstructed()) return
      const el = e.target as Element
      const card = el.closest<HTMLElement>(cardSelector)
      if (!card && el !== e.currentTarget && !el.closest('.cs-masonry-stage,.cs-virtual-list')) return
      if (!card && el.closest('button,a,[role="button"]')) return
      const asset = card && props.resolve(card.dataset.assetPath!)
      if (card && (!asset || String(asset.id) !== card.dataset.assetCardId)) return
      e.preventDefault()
      e.stopPropagation()
      consumed.current = true
      if (e.currentTarget.hasPointerCapture(e.pointerId) === false && e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId)
      const origin = { x: e.clientX, y: e.clientY }
      setActive({ origin, center: radialPosition(origin, innerWidth, innerHeight), asset: asset || undefined,
        start: performance.now(), mode, pointer: e.pointerId })
    },
    aux(e) {
      if (e.button === 1 && consumed.current) {
        e.preventDefault()
        e.stopPropagation()
        consumed.current = false
      }
    },
    key(code, cursor, gallery) {
      if (!available || !gallery || obstructed()) return false
      if (active) { setActive(undefined); return true }
      const origin = cursor.x >= 0 ? { ...cursor } : { x: innerWidth / 2, y: innerHeight / 2 }
      const hovered = cursor.x >= 0 && document.elementFromPoint(origin.x, origin.y)?.closest<HTMLElement>(cardSelector)
      const path = hovered && gallery.contains(hovered) ? hovered.dataset.assetPath : props.selected
      const asset = path ? props.resolve(path) : undefined
      if (hovered && gallery.contains(hovered) && String(asset?.id) !== hovered.dataset.assetCardId) return false
      setActive({ origin, center: radialPosition(origin, innerWidth, innerHeight), asset, start: performance.now(), mode, code })
      return true
    }
  }))

  return active && valid ? <Wheel {...props} active={active} asset={current} close={() => setActive(undefined)} /> : null
})

function Wheel({ active, asset, commands, blank, albums, counts, addToAlbum, close, motionOff }: Props & {
  active: Activation; asset?: Asset; close: Command
}) {
  useInterfaceLanguage()
  const { center, origin, code, pointer, mode } = active
  const root = useRef<HTMLDivElement>(null)
  const album = useRef<HTMLSpanElement>(null)
  const [choosingAlbum, setChoosingAlbum] = useState(false)
  const [armed, setArmed] = useState(-1)
  const actions = asset ? ASSET_ACTIONS : BLANK_ACTIONS
  const labels = {
    favorite: asset?.favorite ? ui("取消收藏") : ui("收藏"), album: ui("加入相册"), prism: 'IR Prism',
    similar: ui("找相似"), locate: ui("定位文件"), viewer: ui("完整查看器"),
    add: ui("添加"), wall: ui("3D 照片墙"), dedupe: ui("智能去重"), note: ui("随手记"),
    snap: ui("截图"), settings: ui("偏好设置")
  }
  const handlers: Partial<Record<WheelAction, Command>> = asset
    ? { ...commands(asset), album: () => setChoosingAlbum(true) }
    : blank
  const run = (index: number) => {
    const action = actions[index]
    if (obstructed()) { close(); return }
    if (action !== 'album') close()
    handlers[action]?.()
  }
  // Pointer events can span a snapshot refresh. Use the most recent, revalidated command.
  const live = useRef(run)
  useLayoutEffect(() => { live.current = run })
  useLayoutEffect(() => {
    const abort = new AbortController()
    const options = { capture: true, signal: abort.signal }
    let held = true, cursor = origin, travel = 0, highlighted = -1
    function highlight(index: number) {
      if (highlighted === index) return
      highlighted = index
      setArmed(index)
    }
    function move(e: PointerEvent) {
      if (held && pointer !== undefined && pointer !== e.pointerId) return
      cursor = { x: e.clientX, y: e.clientY }
      if (held) {
        travel = Math.max(travel, Math.hypot(cursor.x - origin.x, cursor.y - origin.y))
        if (mode !== 'click') highlight(aimFlick(origin, center, cursor))
      } else if (root.current?.contains(e.target as Node)) {
        highlight(radialSector(center, cursor, HUB * center.scale))
      } else highlight(-1)
    }
    function release() {
      if (!held) return
      held = false
      const result = finishGesture(mode, highlighted, travel, performance.now() - active.start)
      if (result === 'run') live.current(highlighted)
      if (result === 'cancel') close()
      if (result === 'pick') highlight(-1)
    }
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerup', e => {
      if (held && e.button === 1 && pointer === e.pointerId) { move(e); release() }
    }, options)
    window.addEventListener('pointerdown', e => {
      if (e.button !== 0 || (!root.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.cs-context-submenu'))) close()
    }, options)
    window.addEventListener('keyup', e => { if (code && e.code === code) release() }, options)
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      } else if (!held && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault()
        e.stopImmediatePropagation()
        highlight(highlighted < 0 ? 0 : (highlighted + (e.key === 'ArrowRight' ? 1 : 5)) % 6)
      } else if (!held && e.key === 'Enter' && highlighted >= 0) {
        e.preventDefault()
        e.stopImmediatePropagation()
        live.current(highlighted)
      }
    }, options)
    window.addEventListener('pointercancel', close, options)
    window.addEventListener('blur', close, { signal: abort.signal })
    window.addEventListener('resize', close, options)
    document.addEventListener('visibilitychange', close, options)
    return () => abort.abort()
  }, [active])

  return createPortal(<div className="ir-wheel-wrap" ref={root} data-radial={asset ? 'asset' : 'blank'}
    style={{ left: center.x, top: center.y, transform: `translate3d(-50%, -50%, 0) scale(${center.scale})` }}>
    <div role="menu" aria-label={ui("快捷轮盘")} className="ir-wheel" data-still={motionOff || undefined}>
      {actions.map((action, index) => {
        const Icon = ids[action]
        return <button key={action} type="button" role="menuitem" data-radial-action={action}
          aria-label={labels[action]}
          data-armed={armed === index || (action === 'album' && choosingAlbum) || undefined}
          disabled={!handlers[action]} onClick={() => run(index)}>
          <span ref={action === 'album' ? album : null} className="ir-wheel-item"
            style={{ left: Math.round(160 + 106 * Math.sin(index * Math.PI / 3)), top: Math.round(160 - 106 * Math.cos(index * Math.PI / 3)) }}>
            <Icon size={22} strokeWidth={1.7} fill={action === 'favorite' && asset?.favorite ? 'currentColor' : 'none'} />
            <span>{labels[action]}</span>
          </span>
        </button>
      })}
      <button data-radial-center type="button" aria-label={ui("取消")} onClick={close}><X size={20}/></button>
    </div>
    {choosingAlbum && asset && <CategoryAlbumSubmenu
      anchorEl={album.current} kind="album" albums={albums.filter(a => !a.mediaType)} categoryAlbumCounts={counts}
      memberAlbumIds={new Set(albums.filter(a => a.assetIds.includes(asset.id)).map(a => a.id))}
      onSelectAlbum={id => { close(); addToAlbum(asset, id) }}
      onCreateAndAdd={() => { close(); addToAlbum(asset) }} />}
  </div>, document.body)
}
