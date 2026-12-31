import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { Asset, CardSizeOverride } from '../../../types'
import type { WallNode } from '../../../utils/photoWall/assetPool.ts'
import { playable } from '../../../utils/photoWall/useWallPlayer.ts'
import { clamp } from '../../../utils/photoWall/config.ts'

export const wallControlSpace = (asset:Asset) => playable(asset) ? 30 : 0
export function wallDimensions(node:WallNode,saved?:CardSizeOverride) {
  const w=saved?.customWidth && saved.customWidth>=120 ? clamp(saved.customWidth,140,560) : node.width/node.raster
  const h=saved?.customHeight && saved.customHeight>=90 ? clamp(saved.customHeight,100,520)
    : saved?.heightRatio ? clamp(Math.round(w*saved.heightRatio),100,520) : node.height/node.raster
  // V6 dimensions include the transport. Existing custom heights describe only the media.
  const controls = wallControlSpace(node.asset)
  return {w,h:saved?.customHeight||saved?.heightRatio ? h+controls : h}
}


type ResizeCommit=(assetId:number,patch:CardSizeOverride|null)=>void
export function useWallResize(onUpdateCardSize:ResizeCommit|undefined,freeze:()=>void) {
  const [liveWallResize,setLiveWallResize]=useState<{assetId:number;w:number;h:number}|null>(null)
  const wallResizeRef = useRef<{
    active: boolean
    mode: 'right' | 'bottom' | 'corner'
    pointerId: number
    assetId: number
    startX: number
    startY: number
    startW: number
    startH: number
    visualScale: number
    lastW: number
    lastH: number
    controls: number
  }>({
    active: false, mode: 'corner', pointerId: -1, assetId: 0,
    startX: 0, startY: 0, startW: 220, startH: 220, visualScale: 1, lastW: 220, lastH: 220, controls: 0
  })
  const onUpdateCardSizeRef = useRef(onUpdateCardSize)
  onUpdateCardSizeRef.current = onUpdateCardSize

  // Free in-place resize handler for 3D PhotoWall cards (3D perspective-compensated & persisted to cardSizes)
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const r = wallResizeRef.current
      if (!r.active || e.pointerId !== r.pointerId) return
      if ((e.buttons & 1) === 0) { finish(); return }
      const scale = Math.max(0.5, r.visualScale)
      const dx = (e.clientX - r.startX) / scale
      const dy = (e.clientY - r.startY) / scale
      const nextW = r.mode === 'bottom' ? r.startW : clamp(Math.round(r.startW + dx), 140, 560)
      const nextH = r.mode === 'right' ? r.startH : clamp(Math.round(r.startH + dy), 100 + r.controls, 520 + r.controls)
      r.lastW = nextW
      r.lastH = nextH
      setLiveWallResize({ assetId: r.assetId, w: nextW, h: nextH })
    }
    const finish = () => {
      const r = wallResizeRef.current
      if (!r.active) return
      r.active = false
      r.pointerId = -1
      setLiveWallResize(null)
      onUpdateCardSizeRef.current?.(r.assetId, {
        customWidth: r.lastW,
        customHeight: Math.max(90, r.lastH - r.controls),
        heightRatio: undefined
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
    }
  }, [])

  const handleWallResizeDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    asset: Asset,
    dims: { w: number; h: number },
    mode: 'right' | 'bottom' | 'corner'
  ) => {
    e.stopPropagation()
    e.preventDefault()
    if (e.button !== 0 || !e.isPrimary) return
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
    // Freeze any active 3D hover tilt & cancel wall pan so resizing never fights camera movement
    freeze()
    const cardEl = e.currentTarget.closest('.cs-wall-card')
    const cardRect = cardEl?.getBoundingClientRect()
    const visualScale = cardRect && cardRect.width > 0 && dims.w > 0
      ? clamp(cardRect.width / dims.w, 0.52, 1.85)
      : 1

    wallResizeRef.current = {
      active: true,
      mode,
      pointerId: e.pointerId,
      assetId: asset.id,
      startX: e.clientX,
      startY: e.clientY,
      startW: dims.w,
      startH: dims.h,
      visualScale,
      lastW: dims.w,
      lastH: dims.h,
      controls: wallControlSpace(asset)
    }
  }


  return {liveWallResize,handleWallResizeDown}
}
