import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { PHONE_ROOT, phoneKey } from '../../utils/phoneVisibility'
import { Eye, EyeOff, Images, Smartphone, Trash2 } from 'lucide-react'
import type { Asset, SubfolderNode } from '../../types'
import { createCardTiltController } from '../../utils/cardTilt3d'
import { viewportThumbnailUrl } from '../../utils/viewportThumbnails'
import { resolveAssetTimeInfo } from '../../utils/colorAndMedia'
import {
  movePhoneAlbum,
  orderPhoneAlbums,
  pickPhoneAlbumDropTarget,
  type PhoneCardRect,
  type PhoneDragHysteresisState
} from '../../utils/phoneAlbumOrder'
import { useSafeMenuPosition } from './ContextMenu'
import { RetryThumbnail } from './RetryThumbnail'
import './phone-import.css'

const DRAG_THRESHOLD = 5

type PhoneAlbumCardData = {
  album: SubfolderNode
  cover: Asset
  time: number
  photos: number
  videos: number
}

type FloatingPhoneGhost = {
  card: PhoneAlbumCardData
  coverSrc?: string
  width: number
  height: number
  initX: number
  initY: number
  listView: boolean
  settling: boolean
}

export function PhoneAlbumWall({ albums, assets, order, muted, onToggle, scale = 220, listView = false, onReorder, onImport, onOpen, onContext }: {
  albums: SubfolderNode[]
  muted: ReadonlySet<string>
  onToggle: (key: string) => void
  assets: Asset[]
  scale?: number
  listView?: boolean
  order: readonly string[]
  onReorder: (ids: string[]) => void
  onImport: () => void
  onOpen: (album: SubfolderNode) => void
  onContext: (x: number, y: number, album: SubfolderNode) => void
}) {
  useUiLocale()

  const orderedAlbums = useMemo(() => orderPhoneAlbums(albums, order), [albums, order])
  const wallRef = useRef<HTMLDivElement>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const cardNodesRef = useRef<Map<string, HTMLButtonElement>>(new Map())
  const suppressClick = useRef(false)
  const tiltRef = useRef<ReturnType<typeof createCardTiltController> | null>(null)
  const settleTimerRef = useRef<number | undefined>(undefined)
  const dropSettleTimer = useRef<number | undefined>(undefined)
  const flipRectsRef = useRef<Map<string, DOMRect> | null>(null)
  const flipAnimationsRef = useRef<Animation[]>([])
  const onReorderRef = useRef(onReorder)
  onReorderRef.current = onReorder

  const [draggingId, setDraggingId] = useState<string>()
  const [previewOrder, setPreviewOrder] = useState<string[] | null>(null)
  const [ghost, setGhost] = useState<FloatingPhoneGhost | null>(null)
  const [justDroppedId, setJustDroppedId] = useState<string>()

  if (!tiltRef.current) tiltRef.current = createCardTiltController()

  const cancelFlipAnimations = () => {
    for (const anim of flipAnimationsRef.current) anim.cancel()
    flipAnimationsRef.current = []
    for (const node of cardNodesRef.current.values()) {
      if (typeof node.getAnimations === 'function') {
        for (const anim of node.getAnimations()) anim.cancel()
      }
    }
  }

  useEffect(() => () => {
    tiltRef.current?.dispose()
    cancelFlipAnimations()
    if (settleTimerRef.current !== undefined) window.clearTimeout(settleTimerRef.current)
    if (dropSettleTimer.current !== undefined) window.clearTimeout(dropSettleTimer.current)
  }, [])

  const cardsById = useMemo(() => {
    const groups = new Map<string, { cover: Asset; time: number; photos: number; videos: number }>()
    for (const asset of assets) {
      if (!asset.phoneAlbumKey) continue
      const time = resolveAssetTimeInfo(asset)?.ms ?? 0
      const group = groups.get(asset.phoneAlbumKey)
      if (!group) {
        groups.set(asset.phoneAlbumKey, {
          cover: asset, time, photos: Number(asset.kind === 'image'), videos: Number(asset.kind === 'video')
        })
        continue
      }
      if (asset.kind === 'image') group.photos++
      if (asset.kind === 'video') group.videos++
      if ((asset.kind === group.cover.kind && time > group.time) ||
          (asset.kind === 'image' && group.cover.kind !== 'image')) {
        group.cover = asset
        group.time = time
      }
    }
    const map = new Map<string, PhoneAlbumCardData>()
    for (const album of orderedAlbums) {
      const group = groups.get(album.id)
      if (group) map.set(album.id, { album, ...group })
    }
    return map
  }, [orderedAlbums, assets])

  const displayIds = useMemo(() => {
    const baseIds = orderedAlbums.filter(a => cardsById.has(a.id)).map(a => a.id)
    if (!previewOrder) return baseIds
    const validSet = new Set(baseIds)
    const filtered = previewOrder.filter(id => validSet.has(id))
    for (const id of baseIds) {
      if (!filtered.includes(id)) filtered.push(id)
    }
    return filtered
  }, [orderedAlbums, cardsById, previewOrder])

  const cards = useMemo(
    () => displayIds.flatMap(id => {
      const item = cardsById.get(id)
      return item ? [item] : []
    }),
    [displayIds, cardsById]
  )

  const cardsRef = useRef(cards)
  cardsRef.current = cards
  const orderedIdsRef = useRef<string[]>([])
  orderedIdsRef.current = orderedAlbums.map(item => item.id)

  useEffect(() => {
    const scroller = wallRef.current?.closest('.cs-canvas-scroll')
    const clearTilt = () => tiltRef.current?.reset(true)
    scroller?.addEventListener('scroll', clearTilt, { passive: true })
    return () => scroller?.removeEventListener('scroll', clearTilt)
  }, [orderedAlbums.length])

  // Pure GPU FLIP animation when sibling phone album cards shift aside smoothly
  useLayoutEffect(() => {
    const prevRects = flipRectsRef.current
    if (!prevRects) return
    flipRectsRef.current = null
    if (document.documentElement.dataset.motionOff === 'true' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    cancelFlipAnimations()
    const nextAnims: Animation[] = []
    for (const [id, first] of prevRects) {
      if (id === draggingId) continue
      const node = cardNodesRef.current.get(id)
      if (!node || !node.isConnected) continue
      const last = node.getBoundingClientRect()
      const dx = first.left - last.left
      const dy = first.top - last.top
      if (Math.abs(dx) < 0.75 && Math.abs(dy) < 0.75) continue
      if (Math.abs(dx) > window.innerWidth * 1.5 || Math.abs(dy) > window.innerHeight * 1.5) continue
      const anim = node.animate([
        { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
        { transform: 'translate3d(0px, 0px, 0)' }
      ], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
      nextAnims.push(anim)
    }
    flipAnimationsRef.current = nextAnims
  }, [displayIds, draggingId])

  const dragRef = useRef<{
    active: boolean
    started: boolean
    pointerId: number
    albumId: string
    card: PhoneAlbumCardData | null
    coverSrc?: string
    startX: number
    startY: number
    offsetX: number
    offsetY: number
    width: number
    height: number
    listView: boolean
    initialOrder: string[]
    currentOrder: string[]
    hysteresis: PhoneDragHysteresisState
    rafId: number
  }>({
    active: false,
    started: false,
    pointerId: -1,
    albumId: '',
    card: null,
    coverSrc: undefined,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
    width: 0,
    height: 0,
    listView: false,
    initialOrder: [],
    currentOrder: [],
    hysteresis: { lastSwapAt: 0, lastTargetId: null, lastSwapX: 0, lastSwapY: 0 },
    rafId: 0
  })

  useEffect(() => {
    let latestMove: PointerEvent | null = null

    const paintGhost = (x: number, y: number) => {
      const el = ghostRef.current
      if (el) {
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(1.035)`
      }
    }

    const captureSiblingRectsAndCancel = () => {
      const map = new Map<string, DOMRect>()
      // Measure true current visual position FIRST, then cancel stale in-flight WAAPI animations
      // so the next FLIP always starts cleanly from where the user actually sees each card.
      for (const [id, node] of cardNodesRef.current) {
        if (node.isConnected) map.set(id, node.getBoundingClientRect())
      }
      cancelFlipAnimations()
      return map
    }

    const computeNextOrder = (clientX: number, clientY: number) => {
      const d = dragRef.current
      if (!d.started) return
      const orderNow = d.currentOrder
      const rectMap = new Map<string, PhoneCardRect>()
      for (const id of orderNow) {
        if (id === d.albumId) continue
        const node = cardNodesRef.current.get(id)
        if (!node || !node.isConnected) continue
        const r = node.getBoundingClientRect()
        rectMap.set(id, { id, left: r.left, top: r.top, width: r.width, height: r.height })
      }

      const now = performance.now()
      const hit = pickPhoneAlbumDropTarget(clientX, clientY, orderNow, rectMap, d.albumId, {
        listView: d.listView,
        now,
        hysteresis: d.hysteresis
      })
      if (!hit) return

      const next = movePhoneAlbum(orderNow, d.albumId, hit.targetId, hit.side)
      if (next.some((id, index) => id !== orderNow[index])) {
        flipRectsRef.current = captureSiblingRectsAndCancel()
        d.hysteresis = {
          lastSwapAt: now,
          lastTargetId: hit.targetId,
          lastSwapX: clientX,
          lastSwapY: clientY
        }
        d.currentOrder = next
        setPreviewOrder(next)
      }
    }

    const finalize = (commit: boolean) => {
      const d = dragRef.current
      if (!d.active) return
      if (d.rafId) {
        window.cancelAnimationFrame(d.rafId)
        d.rafId = 0
      }
      latestMove = null

      const wasStarted = d.started
      const movedAlbumId = d.albumId
      const initialOrder = d.initialOrder
      const finalOrder = commit ? d.currentOrder : initialOrder

      d.active = false
      d.started = false
      d.pointerId = -1
      d.albumId = ''
      d.card = null

      if (!wasStarted) return

      const changed = commit && finalOrder.some((id, index) => id !== initialOrder[index])
      if (!commit && finalOrder !== d.currentOrder) {
        flipRectsRef.current = captureSiblingRectsAndCancel()
        setPreviewOrder(null)
      }

      const targetSlot = cardNodesRef.current.get(movedAlbumId)
      const ghostEl = ghostRef.current
      const motionOff = document.documentElement.dataset.motionOff === 'true' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches

      const completeCleanup = () => {
        setGhost(null)
        setDraggingId(undefined)
        setPreviewOrder(null)
        if (changed) {
          onReorderRef.current(finalOrder)
          setJustDroppedId(movedAlbumId)
          if (dropSettleTimer.current !== undefined) window.clearTimeout(dropSettleTimer.current)
          dropSettleTimer.current = window.setTimeout(() => {
            dropSettleTimer.current = undefined
            setJustDroppedId(current => (current === movedAlbumId ? undefined : current))
          }, 260)
        }
        window.setTimeout(() => { suppressClick.current = false }, 40)
      }

      if (targetSlot && ghostEl && !motionOff) {
        const slotRect = targetSlot.getBoundingClientRect()
        setGhost(curr => (curr ? { ...curr, settling: true } : null))
        window.requestAnimationFrame(() => {
          if (ghostRef.current) {
            ghostRef.current.style.transform = `translate3d(${slotRect.left.toFixed(1)}px, ${slotRect.top.toFixed(1)}px, 0) scale(1)`
          }
        })
        if (settleTimerRef.current !== undefined) window.clearTimeout(settleTimerRef.current)
        settleTimerRef.current = window.setTimeout(() => {
          settleTimerRef.current = undefined
          completeCleanup()
        }, 225)
      } else {
        completeCleanup()
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d.active || e.pointerId !== d.pointerId || !d.card) return
      if ((e.buttons & 1) === 0 && d.started) {
        finalize(false)
        return
      }
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      if (!d.started) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        d.started = true
        suppressClick.current = true
        tiltRef.current?.reset(true)
        const initX = e.clientX - d.offsetX
        const initY = e.clientY - d.offsetY
        setDraggingId(d.albumId)
        setPreviewOrder(d.initialOrder)
        setGhost({
          card: d.card,
          coverSrc: d.coverSrc,
          width: d.width,
          height: d.height,
          initX,
          initY,
          listView: d.listView,
          settling: false
        })
      } else {
        paintGhost(e.clientX - d.offsetX, e.clientY - d.offsetY)
      }

      latestMove = e
      if (d.rafId) return
      d.rafId = window.requestAnimationFrame(() => {
        d.rafId = 0
        const ev = latestMove
        latestMove = null
        if (ev) computeNextOrder(ev.clientX, ev.clientY)
      })
    }

    const onPointerUp = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d.active || e.pointerId !== d.pointerId) return
      if (d.started) computeNextOrder(e.clientX, e.clientY)
      finalize(true)
    }

    const onCancel = () => finalize(false)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current.started) {
        e.preventDefault()
        e.stopPropagation()
        finalize(false)
      }
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  const handleCardPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, item: PhoneAlbumCardData) => {
    if (event.button !== 0 || !event.isPrimary) return
    suppressClick.current = false
    if (cards.length <= 1) return

    if (settleTimerRef.current !== undefined) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = undefined
    }

    const rect = event.currentTarget.getBoundingClientRect()
    const readyImg = event.currentTarget.querySelector<HTMLImageElement>('img[data-thumb-ready="1"], img')
    const liveCoverSrc = readyImg && (readyImg.currentSrc || readyImg.getAttribute('src'))
      ? (readyImg.currentSrc || readyImg.getAttribute('src') || undefined)
      : undefined
    const baseOrder = [...orderedIdsRef.current]
    dragRef.current = {
      active: true,
      started: false,
      pointerId: event.pointerId,
      albumId: item.album.id,
      card: item,
      coverSrc: liveCoverSrc,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      listView,
      initialOrder: baseOrder,
      currentOrder: baseOrder,
      hysteresis: { lastSwapAt: 0, lastTargetId: null, lastSwapX: 0, lastSwapY: 0 },
      rafId: 0
    }
  }

  const hiddenAlbums = orderedAlbums.filter(a => muted.has(phoneKey(a.id)))
  const hideAlbum = ui("隐藏此相册")
  const controls = (
    <div className="cs-phone-management">
      {muted.has(PHONE_ROOT) && (
        <button type="button" className="cs-ghost-btn" onClick={() => onToggle(PHONE_ROOT)}>
          <EyeOff size={14}/>{ui("手机素材已隐藏，点击恢复")}
        </button>
      )}
      {hiddenAlbums.length > 0 && (
        <details>
          <summary>{ui("已隐藏相册")} · {hiddenAlbums.length}</summary>
          <div className="cs-phone-restore">
            {hiddenAlbums.map(album => (
              <button type="button" className="cs-ghost-btn" key={album.id}
                data-tip={album.remotePath} data-restore-album={album.id}
                onClick={() => onToggle(phoneKey(album.id))}>
                <Eye size={14}/>{ui("恢复")} · {album.name}
                <small>{album.remotePath}</small>
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  )
  if (!cards.length) {
    return (
      <>{controls}<div className="cs-phone-empty">
        <Smartphone size={30} aria-hidden="true" />
        <h2>{albums.length ? ui("没有可见的手机相册") : ui("还没有手机相册")}</h2>
        <button className="cs-primary-btn" onClick={onImport}>{ui("导入手机相册")}</button>
      </div></>
    )
  }

  const formatCount = (photos: number, videos: number) =>
    photos > 0 && videos > 0
      ? ui("{} 张 · {} 视频", photos, videos)
      : videos > 0
        ? ui("{} 视频", videos)
        : ui("{} 张", photos)

  return (
    <>
      {controls}
      <div
        ref={wallRef}
        className="cs-phone-wall"
        data-view={listView ? 'list' : 'grid'}
        style={{ '--phone-album-width': scale + 'px' } as CSSProperties}
        data-reordering={draggingId ? 'true' : undefined}
      >
        {cards.map(item => {
          const { album, cover, photos, videos } = item
          const isDraggingSlot = draggingId === album.id
          return (
            <div className="cs-phone-tile" key={album.id}>
            <button
              ref={node => {
                if (node) cardNodesRef.current.set(album.id, node)
                else cardNodesRef.current.delete(album.id)
              }}
              type="button"
              className="cs-phone-card"
              data-album-id={album.id}
              data-reorderable={cards.length > 1 ? 'true' : undefined}
              data-dragging={isDraggingSlot ? 'true' : undefined}
              data-just-dropped={justDroppedId === album.id ? 'true' : undefined}
              onDragStart={event => event.preventDefault()}
              onMouseMove={event => {
                if (draggingId || dragRef.current.started) return
                const surface = event.currentTarget.querySelector<HTMLElement>('.cs-phone-card-tilt')
                if (surface) tiltRef.current?.move(event.currentTarget, surface, event.clientX, event.clientY)
              }}
              onMouseLeave={event => {
                const surface = event.currentTarget.querySelector<HTMLElement>('.cs-phone-card-tilt')
                tiltRef.current?.leave(surface)
              }}
              onPointerDown={event => handleCardPointerDown(event, item)}
              onClick={event => {
                if (!suppressClick.current || event.detail === 0) onOpen(album)
              }}
              onContextMenu={event => {
                event.preventDefault()
                onContext(event.clientX, event.clientY, album)
              }}
            >
              <span className="cs-phone-stack-edge" aria-hidden="true" />
              <span className="cs-phone-card-tilt">
                <span className="cs-phone-card-surface">
                  <span className="cs-phone-card-image">
                    {cover.thumbUrl ? (
                      <RetryThumbnail
                        identityKey={`phone-cover-${album.id}-${cover.id}`}
                        src={viewportThumbnailUrl(
                          cover.thumbUrl,
                          cover.kind === 'image' ? scale * 1.5 : 0,
                          typeof window === 'undefined' ? 1 : window.devicePixelRatio,
                          cover.sizeBytes
                        )}
                        alt=""
                        draggable={false}
                        fallback={<Images size={30} />}
                      />
                    ) : <Images size={30} />}
                  </span>
                  <span className="cs-phone-card-scrim" aria-hidden="true" />
                  <span className="cs-phone-card-overlay">
                    <strong className="cs-phone-card-title">{album.name}</strong>
                    <span className="cs-phone-card-badge cs-num">
                      {formatCount(photos, videos)}
                    </span>
                  </span>
                  <span className="cs-card-sheen" aria-hidden="true" />
                </span>
              </span>
            </button>
            <button type="button" className="cs-phone-hide" data-tip={hideAlbum}
              aria-label={hideAlbum + ' · ' + album.name} onClick={() => onToggle(phoneKey(album.id))}>
              <Eye size={15}/>
            </button>
            </div>
          )
        })}
      </div>

      {/* Solid physical floating card ghost driven by Pointer Events (zero semi-transparent browser HTML5 ghost) */}
      {ghost && typeof document !== 'undefined' && createPortal(
        <div
          ref={ghostRef}
          className={`cs-phone-floating-ghost ${ghost.listView ? 'is-list' : ''} ${ghost.settling ? 'settling' : ''}`}
          data-phone-ghost="true"
          style={{
            width: ghost.width,
            height: ghost.height,
            transform: `translate3d(${ghost.initX.toFixed(1)}px, ${ghost.initY.toFixed(1)}px, 0) scale(1.035)`
          }}
        >
          <span className="cs-phone-card-surface">
            <span className="cs-phone-card-image">
              {(ghost.coverSrc || ghost.card.cover.thumbUrl) ? (
                <img
                  src={ghost.coverSrc ?? viewportThumbnailUrl(
                    ghost.card.cover.thumbUrl!,
                    ghost.card.cover.kind === 'image' ? scale * 1.5 : 0,
                    typeof window === 'undefined' ? 1 : window.devicePixelRatio,
                    ghost.card.cover.sizeBytes
                  )}
                  alt=""
                  draggable={false}
                  loading="eager"
                  decoding="sync"
                />
              ) : <Images size={30} />}
            </span>
            <span className="cs-phone-card-scrim" aria-hidden="true" />
            <span className="cs-phone-card-overlay">
              <strong className="cs-phone-card-title">{ghost.card.album.name}</strong>
              <span className="cs-phone-card-badge cs-num">
                {formatCount(ghost.card.photos, ghost.card.videos)}
              </span>
            </span>
          </span>
        </div>,
        document.body
      )}
    </>
  )
}

export function PhoneAlbumMenu({ x, y, onRemove }: { x: number; y: number; onRemove: () => void }) {
  useUiLocale()

  const { ref, pos } = useSafeMenuPosition(x, y)
  const menu = (
    <div
      ref={ref}
      className="cs-context-menu cs-menu-origin-pop"
      role="menu"
      data-flip-y={pos.origin.startsWith('bottom') ? 'up' : 'down'}
      style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight, transformOrigin: pos.origin }}
      onClick={event => event.stopPropagation()}
    >
      <button className="cs-menu-item danger" onClick={onRemove}><Trash2 size={14} />{ui("删除该相册")}</button>
    </div>
  )
  return typeof document === 'undefined' ? menu : createPortal(menu, document.body)
}
