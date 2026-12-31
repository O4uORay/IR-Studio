import type { Asset } from '../../types.ts'
import type { PhotoWallConfig } from './config.ts'
import type { PhysicsSnapshot } from './physics.ts'
import { projectVisiblePool } from './projection.ts'

export type Viewport = { w: number; h: number }
export type MediaDims = Record<string, Viewport>
type Pose = Pick<PhysicsSnapshot,'camX'|'camY'|'cameraYaw'|'cameraPitch'|'cameraZoom'|'tiltX'|'tiltY'>
const stride = (count: number) => Math.max(1, Math.ceil(Math.sqrt(count * 1.4)))

// A helical grid has no padded final row. Moving right visits the complete
// filtered order; the nearest representation also works across the end seam.
export function wallSlot(index: number, count: number, x = 0, y = 0) {
  const cols = stride(count), cx = Math.round(x), cy = Math.round(y)
  let dx = index - cx - cy * cols
  if (count) dx -= Math.round(dx / count) * count
  const dy = Math.round(dx / cols)
  return { col: cx + dx - dy * cols, row: cy + dy }
}

export function wallAspect(asset: Asset, dims: MediaDims) {
  const size = dims[asset.id]
  const w = asset.width || size?.w, h = asset.height || size?.h
  return w && h ? w/h : asset.kind === 'video' ? 16/9 : 1
}

export function buildWallFrame(assets: readonly Asset[], dims: MediaDims, viewport: Viewport, pose: Pose, config: PhotoWallConfig) {
  const count = assets.length
  const cols = stride(count)
  const seen = new Set<number>()
  const { items } = projectVisiblePool({
    viewportWidth:viewport.w, viewportHeight:viewport.h, config,
    camX:pose.camX,camY:pose.camY,cameraPitch:pose.cameraPitch,cameraYaw:pose.cameraYaw,
    cameraZoom:pose.cameraZoom,velTiltX:pose.tiltX,velTiltY:pose.tiltY,
    resolveAsset(col,row) {
      if (!count) return
      const index = ((col + row * cols) % count + count) % count
      // The projection lists nearest slots first. Never show a second copy
      // of the same recording in a small collection.
      if (seen.has(index)) return
      seen.add(index)
      const asset = assets[index]
      // Only the media housing has portrait proportions. Keep the actual
      // video ratio for playback and focus. Equal projected area is unchanged.
      const ratio = wallAspect(asset, dims)
      const aspectRatio = asset.kind==='audio' ? .78 : asset.kind==='video'
        ? Math.min(1.08,Math.max(.76,ratio*.59)) : ratio
      return { asset, aspectRatio }
    }
  })
  return items.map(item => ({ ...item, asset:item.asset.asset,
    qualityScale:item.scale * config.perspective / (config.perspective - item.z) }))
}
export type WallItem = ReturnType<typeof buildWallFrame>[number]
export type WallNode = WallItem & {poolId: number}

export function reuseCardSlots(previous: readonly WallNode[], next: readonly WallItem[]): WallNode[] {
  const retained = new Map(previous.map(n => [n.slotKey, n.poolId]))
  const used = new Set(next.map(n => retained.get(n.slotKey)))
  let free = 0
  return next.map(node => {
    while (used.has(free)) free++
    return { ...node, poolId: retained.get(node.slotKey) ?? free++ }
  })
}

// Scan only the two rings of neighbours of the active pool. Favour the current
// direction without abandoning the opposite edge during a quick reversal.
export function wallLookahead(pool: readonly WallItem[], assets: readonly Asset[], vx:number, vy:number) {
  const total=assets.length
  if(!pool.length || total<=pool.length)return []
  const cols=stride(total)
  const active=new Set(pool.map(item=>item.asset.id))
  const edge=new Map<number,{asset:Asset,score:number}>()
  const speed=Math.max(1,Math.hypot(vx,vy))
  if(!pool.length)return []
  const head=pool.reduce((best,n)=>n.distance<best.distance?n:best)
  for (const n of pool) {
    for (const step of [-1,1,-cols,cols,-2,2,-2*cols,2*cols]) {
      const offset=n.col+n.row*cols+step
      const asset=assets[((offset%total)+total)%total]
      if(active.has(asset.id)||asset.kind!=='image'||!asset.thumbUrl||asset.extension.toLowerCase()==='.gif')continue
      const x=n.col-head.col+(Math.abs(step)<=2?step:0)
      const y=n.row-head.row+(Math.abs(step)>2?step/cols:0)
      const score=Math.hypot(x*.68,y)-(x*vx*.68+y*vy)/speed*.72
      const known=edge.get(asset.id)
      if(!known||known.score>score)edge.set(asset.id,{asset,score})
    }
  }
  return [...edge.values()].sort((a,b)=>a.score-b.score).slice(0,32).map(n=>n.asset)
}
