import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'ir-art-drawer-prefs-v1'
export const ART_LEFT_DEFAULT_WIDTH = 244
export const ART_RIGHT_DEFAULT_WIDTH = 304
export const ART_LEFT_MIN = 196
export const ART_LEFT_MAX = 360
export const ART_RIGHT_MIN = 264
export const ART_RIGHT_MAX = 420

export interface ArtWorkspaceLayoutState {
  active: boolean
  immersed: boolean
  leftOpen: boolean
  rightOpen: boolean
  rightPinned: boolean
  leftWidth: number
  rightWidth: number
}

export interface ArtDrawerSlots {
  leftEl: HTMLDivElement | null
  rightEl: HTMLDivElement | null
}

function clampWidth(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return Math.min(max, Math.max(min, n))
}

function loadPrefs(): Pick<ArtWorkspaceLayoutState, 'leftOpen' | 'rightOpen' | 'rightPinned' | 'leftWidth' | 'rightWidth'> {
  const defaults = {
    leftOpen: true,
    rightOpen: true,
    rightPinned: true,
    leftWidth: ART_LEFT_DEFAULT_WIDTH,
    rightWidth: ART_RIGHT_DEFAULT_WIDTH
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      leftOpen: typeof parsed.leftOpen === 'boolean' ? parsed.leftOpen : defaults.leftOpen,
      rightOpen: typeof parsed.rightOpen === 'boolean' ? parsed.rightOpen : defaults.rightOpen,
      rightPinned: typeof parsed.rightPinned === 'boolean' ? parsed.rightPinned : defaults.rightPinned,
      leftWidth: clampWidth(parsed.leftWidth, defaults.leftWidth, ART_LEFT_MIN, ART_LEFT_MAX),
      rightWidth: clampWidth(parsed.rightWidth, defaults.rightWidth, ART_RIGHT_MIN, ART_RIGHT_MAX)
    }
  } catch {
    return defaults
  }
}

function persistPrefs(s: ArtWorkspaceLayoutState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      leftOpen: s.leftOpen,
      rightOpen: s.rightOpen,
      rightPinned: s.rightPinned,
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth
    }))
  } catch {
    // ignore storage quota errors
  }
}

const initialPrefs = loadPrefs()
let layoutState: ArtWorkspaceLayoutState = {
  active: false,
  immersed: false,
  ...initialPrefs
}

let slotState: ArtDrawerSlots = {
  leftEl: null,
  rightEl: null
}

const layoutListeners = new Set<() => void>()
const slotListeners = new Set<() => void>()

function emitLayout() {
  layoutListeners.forEach(fn => fn())
}

function emitSlots() {
  slotListeners.forEach(fn => fn())
}

function updateLayout(patch: Partial<ArtWorkspaceLayoutState>, persist = false) {
  const next: ArtWorkspaceLayoutState = { ...layoutState, ...patch }
  const changed = (Object.keys(next) as (keyof ArtWorkspaceLayoutState)[]).some(k => next[k] !== layoutState[k])
  if (!changed) return
  layoutState = next
  if (persist) persistPrefs(layoutState)
  emitLayout()
}

export function enterArtWorkspace() {
  const prefs = loadPrefs()
  const narrow = typeof window !== 'undefined' && window.innerWidth < 1020
  updateLayout({
    active: true,
    immersed: false,
    leftOpen: narrow ? false : prefs.leftOpen,
    rightOpen: narrow ? false : prefs.rightOpen,
    rightPinned: narrow ? false : prefs.rightPinned,
    leftWidth: prefs.leftWidth,
    rightWidth: prefs.rightWidth
  })
}

export function leaveArtWorkspace() {
  updateLayout({ active: false, immersed: false })
}

export function setArtLeftOpen(open: boolean) {
  updateLayout({ leftOpen: open, ...(open ? { immersed: false } : {}) }, true)
}

export function toggleArtLeftOpen() {
  setArtLeftOpen(!layoutState.leftOpen)
}

export function setArtRightOpen(open: boolean) {
  updateLayout({ rightOpen: open, ...(open ? { immersed: false } : {}) }, true)
}

export function toggleArtRightOpen() {
  setArtRightOpen(!layoutState.rightOpen)
}

export function setArtRightPinned(pinned: boolean) {
  updateLayout({ rightPinned: pinned }, true)
}

export function toggleArtRightPinned() {
  setArtRightPinned(!layoutState.rightPinned)
}

export function setArtImmersed(immersed: boolean) {
  updateLayout({ immersed })
}

export function toggleArtImmersed() {
  updateLayout({ immersed: !layoutState.immersed })
}

export function setArtDrawerWidth(side: 'left' | 'right', width: number, persist = false) {
  if (side === 'left') {
    updateLayout({ leftWidth: clampWidth(width, ART_LEFT_DEFAULT_WIDTH, ART_LEFT_MIN, ART_LEFT_MAX) }, persist)
  } else {
    updateLayout({ rightWidth: clampWidth(width, ART_RIGHT_DEFAULT_WIDTH, ART_RIGHT_MIN, ART_RIGHT_MAX) }, persist)
  }
}

export function resetArtDrawerWidth(side: 'left' | 'right') {
  setArtDrawerWidth(side, side === 'left' ? ART_LEFT_DEFAULT_WIDTH : ART_RIGHT_DEFAULT_WIDTH, true)
}

export function startArtDrawerResize(side: 'left' | 'right', e: { button: number; clientX: number; pointerId: number; currentTarget: HTMLElement; preventDefault: () => void; stopPropagation: () => void }) {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  const target = e.currentTarget
  const startX = e.clientX
  const startWidth = side === 'left' ? layoutState.leftWidth : layoutState.rightWidth
  const dir = side === 'left' ? 1 : -1
  let latest = startWidth
  target.dataset.resizing = 'true'
  try { target.setPointerCapture(e.pointerId) } catch { /* synthetic */ }
  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return
    latest = startWidth + (ev.clientX - startX) * dir
    setArtDrawerWidth(side, latest, false)
  }
  const onEnd = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return
    delete target.dataset.resizing
    setArtDrawerWidth(side, latest, true)
    target.removeEventListener('pointermove', onMove)
    target.removeEventListener('pointerup', onEnd)
    target.removeEventListener('pointercancel', onEnd)
    target.removeEventListener('lostpointercapture', onEnd)
  }
  target.addEventListener('pointermove', onMove)
  target.addEventListener('pointerup', onEnd)
  target.addEventListener('pointercancel', onEnd)
  target.addEventListener('lostpointercapture', onEnd)
}

export function setArtLeftSlotEl(el: HTMLDivElement | null) {
  if (slotState.leftEl === el) return
  slotState = { ...slotState, leftEl: el }
  emitSlots()
}

export function setArtRightSlotEl(el: HTMLDivElement | null) {
  if (slotState.rightEl === el) return
  slotState = { ...slotState, rightEl: el }
  emitSlots()
}

export function getArtWorkspaceLayout(): ArtWorkspaceLayoutState {
  return layoutState
}

export function useArtWorkspaceLayout(): ArtWorkspaceLayoutState {
  return useSyncExternalStore(
    cb => {
      layoutListeners.add(cb)
      return () => layoutListeners.delete(cb)
    },
    () => layoutState,
    () => layoutState
  )
}

export function useArtDrawerSlots(): ArtDrawerSlots {
  return useSyncExternalStore(
    cb => {
      slotListeners.add(cb)
      return () => slotListeners.delete(cb)
    },
    () => slotState,
    () => slotState
  )
}
