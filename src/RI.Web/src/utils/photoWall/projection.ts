import { clamp, DEFAULT_CONFIG, WALL_CARD_LIMIT, type PhotoWallConfig } from './config.ts'

type Config = Readonly<PhotoWallConfig>

export function hashSlot(col: number, row: number) {
  let h = (col * 374761393 + row * 668265263) | 0
  h = ((h ^ (h >> 13)) * 1274126177) | 0
  return ((h ^ (h >> 16)) >>> 0) / 4294967295
}

export function computeLayoutMetrics(viewportWidth: number, viewportHeight: number, maxVisibleCards: number = DEFAULT_CONFIG.maxVisibleCards, wallDensity = 0.78) {
  const vw = Math.max(320, viewportWidth || 1280)
  const vh = Math.max(320, viewportHeight || 800)
  const isNarrow = vw < 900
  const density = clamp(wallDensity, 0.4, 1)
  const slotUnit = isNarrow
    ? clamp(Math.min(vw * 0.275, vh * 0.232), 160, 206)
    : clamp(Math.min(vw * 0.186, vh * 0.286), 232, Math.max(324, vw * 0.15))
  const spacingX = Math.round(slotUnit * 0.89)
  const spacingY = Math.round(slotUnit * 0.85)
  const slotFill = clamp(0.76 + density * 0.17, 0.80, 0.915)
  const maxW = spacingX * slotFill
  const maxH = spacingY * slotFill
  return {
    viewportWidth: vw, viewportHeight: vh, spacingX, spacingY, slotUnit, slotFill,
    equalArea: Math.min((maxW * maxW) / 1.36, (maxH * maxH) * 0.76) * 1.05,
    wallDensity: density,
    radiusX: Math.max(spacingX * 2, vw * (isNarrow ? 0.47 : 0.415)),
    radiusY: Math.max(spacingY * 2, vh * (isNarrow ? 0.47 : 0.44)),
    totalSlots: clamp(Math.round(maxVisibleCards || WALL_CARD_LIMIT), 1, WALL_CARD_LIMIT),
    isNarrow,
  }
}

export type LayoutMetrics = ReturnType<typeof computeLayoutMetrics>

export function computeAspectPreservingSize(aspectRatio: number, metrics: LayoutMetrics) {
  const ratio = clamp(aspectRatio || 1, .43, 2.3)
  const width = Math.min(Math.sqrt(metrics.equalArea*ratio), metrics.spacingX*.95, metrics.spacingY*.95*ratio)
  return { width, height:width/ratio }
}

// Work in screen pixels. The dome's apex is the native raster plane, not an
// enlarged texture in front of it. Move every other card back from z=0.
function createLens(config: Config, density: number) {
  const reduced = config.reducedMotion
  const perspective = Math.max(400, config.perspective)
  const curvature = reduced ? 0 : clamp(config.domeCurvature, 0, 1)
  const fisheye = reduced ? 0 : clamp(config.fisheyeStrength, 0, 1.2)
  const mix = clamp(fisheye / 0.92, 0, 1.25)
  const center = 1.06 + (clamp(config.fisheyeCenterScale, 1.05, 1.72) - 1.06) * mix
  const outer = 0.8 + (clamp(config.minOuterScale, 0.34, 0.85) - 0.8) * clamp(mix, 0, 1.15)
  const lift = reduced ? 0 : config.centerLift
  const native = center * perspective / (perspective - lift)
  const snug = reduced ? 0.03 : 0.02 + density * 0.092

  function optics(distance: number, orbit = 0) {
    const square = distance * distance
    const focusWeight = Math.exp(-square * 2.55)
    const cssScale = outer + (center - outer) * Math.exp(-Math.pow(distance / 0.52, 1.46))
    const depth = -((96 * square) / (1 + 0.32 * square)) * curvature
    const z = depth + lift * (1 - 0.36 * orbit) * Math.pow(focusWeight, 0.82)
    const perspFactor = perspective / Math.max(260, perspective - z)
    return { cssScale, z, focusWeight, perspFactor, screenScale: cssScale * perspFactor }
  }

  // Integrate once per configuration, then interpolate between adjacent
  // samples. No per-slot quadrature or array allocation inside drag frames.
  const step=1/256
  const integral=new Float64Array(1537)
  for(let i=1;i<integral.length;i++){
    const t=(i-.5)*step
    const pitch=(1-snug*Math.exp(-t*t/.36))*(1+.125*clamp((t-.56)/.94,0,1))
    integral[i]=integral[i-1]+optics(t).screenScale*pitch
  }
  function mean(distance:number) {
    const u=Math.max(.001,distance/step)
    const i=Math.min(Math.floor(u),integral.length-2)
    return (integral[i]+(integral[i+1]-integral[i])*(u-i))/u
  }
  // Album sleeves are all portrait. Keep the regular pitch for mixed
  // walls, where the adjacent item could be a landscape photograph.
  return { optics, mean, curvature, native, center, lift, perspective, columnPitch: config.columnPitch }
}

// The live config is memoized by the camera. Pure callers may also provide
// different density metrics with the same config.
const lenses = new WeakMap<Config,{density:number,lens:ReturnType<typeof createLens>}>()
function lensFor(config:Config, density:number) {
  const cached=lenses.get(config)
  if(cached?.density===density)return cached.lens
  const lens=createLens(config,density)
  lenses.set(config,{density,lens})
  return lens
}

type Lens = ReturnType<typeof createLens>
type CameraPosition = { camX: number; camY: number }
type Slot = { col: number; row: number }
type VelocityTilt = { velTiltX?: number; velTiltY?: number }
type SlotInput = CameraPosition & VelocityTilt & Slot & {
  aspectRatio: number
  orbitRatio?: number
  metrics: LayoutMetrics
  config: Config
}

function ray(col: number, row: number, camX: number, camY: number, metrics: LayoutMetrics, lens: Lens) {
  const dx = (col - camX) * metrics.spacingX
  const dy = (row - camY) * metrics.spacingY
  const nx = dx / metrics.radiusX
  const ny = dy / metrics.radiusY
  const distance = Math.hypot(nx, ny)
  const mean = lens.mean(distance)
  return { nx, ny, distance, xScreen: dx * mean * lens.columnPitch, yScreen: dy * mean }
}

type Ray = ReturnType<typeof ray>
type Candidate = Slot & { key: string; squircleDist: number; manhattan: number; ray: Ray }

// Candidate count depends only on the viewport (at most 17 x 15). Resolve
// actual assets after ranking, so library size cannot affect projection cost.
function candidates(camX: number, camY: number, metrics: LayoutMetrics, lens: Lens, cameraZoom: number, orbit: number) {
  const centerCol = Math.round(camX)
  const centerRow = Math.round(camY)
  const zoom = clamp(cameraZoom || 1, 0.70, 1.55)
  const orbitPad = 1 + 0.05 * orbit
  const needHalfW = ((metrics.viewportWidth * 0.5) / zoom) * 1.15 * orbitPad
  const needHalfH = ((metrics.viewportHeight * 0.5) / zoom) * 1.14 * orbitPad
  const outside = lens.optics(1.85).screenScale
  const scanCols = clamp(Math.ceil(needHalfW / Math.max(54, metrics.spacingX * outside * lens.columnPitch)) + 1, 4, 8)
  const scanRows = clamp(Math.ceil(needHalfH / Math.max(52, metrics.spacingY * outside)) + 1, 4, 7)
  const slots: Candidate[] = []
  for (let dr = -scanRows; dr <= scanRows; dr++) {
    for (let dc = -scanCols; dc <= scanCols; dc++) {
      const col = centerCol + dc
      const row = centerRow + dr
      const r = ray(col, row, camX, camY, metrics, lens)
      const rx = Math.abs(r.xScreen) / needHalfW
      const ry = Math.abs(r.yScreen) / needHalfH
      if (rx > 1.24 || ry > 1.24) continue
      slots.push({
        col, row, key: `${col},${row}`, ray: r,
        squircleDist: rx**6 + ry**6,
        manhattan: Math.abs(dc) + Math.abs(dr),
      })
    }
  }
  slots.sort((a, b) => a.squircleDist - b.squircleDist || a.manhattan - b.manhattan)
  // Recycle fewer cards when the user pushes in. Never exceed the user's
  // selected budget, including during pinch/rotation and at very wide ratios.
  const limit=Math.min(metrics.totalSlots,Math.ceil(metrics.totalSlots/Math.min(zoom,1.45)**2))
  return slots.slice(0, limit)
}

export function getVisibleSlots(camX: number, camY: number, metrics: LayoutMetrics, config: Config = DEFAULT_CONFIG, cameraZoom = 1, orbitRatio = 0) {
  const lens = lensFor(config, metrics.wallDensity)
  const orbit = config.reducedMotion ? 0 : clamp(orbitRatio, 0, 1)
  return candidates(camX, camY, metrics, lens, cameraZoom, orbit).map(({ray: _, ...slot}) => slot)
}

export function mapSlotToAssetIndex(col: number, row: number, virtualCols: number, virtualRows: number, totalItems: number) {
  if (totalItems <= 0 || virtualCols <= 0 || virtualRows <= 0) return 0
  const c = ((col % virtualCols) + virtualCols) % virtualCols
  const r = ((row % virtualRows) + virtualRows) % virtualRows
  return (r * virtualCols + (c + r * 7) % virtualCols) % totalItems
}

function transform(col: number, row: number, aspectRatio: number, metrics: LayoutMetrics, lens: Lens, r: Ray,
                   config: Config, orbit: number, velTiltX: number, velTiltY: number, zoom=1) {
  const { width, height } = computeAspectPreservingSize(aspectRatio, metrics)
  const { distance, nx, ny } = r
  const { cssScale, z:depth, focusWeight } = lens.optics(distance, orbit)
  const z=Math.min(0,depth-lens.lift)*lens.perspective/(lens.perspective-lens.lift)
  // At zoom > 1 the layout itself grows. Quantize only during the gesture,
  // compensating on the compositor so even a transient frame cannot upscale.
  const rasterZoom=Math.max(1,Math.ceil(zoom*20)/20)
  // Distant faces can use smaller backing surfaces. Fold the exact inverse
  // into their transform. A near card always gets the full centre raster
  // before it can approach 1x. No texture is ever enlarged.
  const relative=cssScale/lens.center
  const distant=distance>.82 && relative<.49 && lens.curvature>0
  const backing=distant ? .68 : 1
  const raster=lens.native*rasterZoom*backing
  const scale=Math.min(1,relative*zoom/(rasterZoom*backing))
  const offset=zoom*(1-z/lens.perspective)
  const damp = 1 - 0.32 * orbit
  const sx = Math.tanh(nx * 0.85) / 0.85
  const sy = Math.tanh(ny * 0.85) / 0.85
  const reduced = config.reducedMotion
  const rotateY = clamp(reduced ? 0 : -sx * 30 * lens.curvature * damp + velTiltX, -config.maxRotateY, config.maxRotateY)
  const rotateX = clamp(reduced ? 0 : sy * 23 * lens.curvature * damp + velTiltY, -config.maxRotateX, config.maxRotateX)
  const roll = -clamp(config.domeRollStrength, 0, 24) * (1 - 0.15 * orbit) * clamp(sx * sy * 1.40, -1.18, 1.18)
  const organic = distance < 0.08 ? 0 :
    (hashSlot(col, row) - 0.5) * 2 * clamp(config.organicTiltMaxDeg, 0, 3) * (1 - Math.pow(focusWeight, 0.78))
  const rotateZ = reduced ? 0 : clamp(roll + organic, -24, 24)
  const maxShade = clamp(config.maxOuterShade, 0, 0.36)
  const shade = distance < 0.08 ? 0 : clamp((1 - focusWeight) * maxShade, 0, maxShade)
  return {
    x: Math.round(r.xScreen*offset*100)/100, y: Math.round(r.yScreen*offset*100)/100, z: Math.round(z*100)/100,
    width:width*raster, height:height*raster, raster, distant, rotateX: +rotateX.toFixed(2), rotateY: +rotateY.toFixed(2), rotateZ: +rotateZ.toFixed(2),
    scale: Math.round(scale*1e5)/1e5, shade: +shade.toFixed(3), opacity: 1 as const,
    zIndex: Math.round(1400 - distance * 280 + focusWeight * 260),
    focusWeight: +focusWeight.toFixed(4), distance: +distance.toFixed(4),
  }
}

export function projectSlot({col, row, aspectRatio, camX, camY, velTiltX = 0, velTiltY = 0, orbitRatio = 0, metrics, config}: SlotInput) {
  const lens = lensFor(config, metrics.wallDensity)
  const orbit = config.reducedMotion ? 0 : clamp(orbitRatio, 0, 1)
  return transform(col, row, aspectRatio, metrics, lens, ray(col, row, camX, camY, metrics, lens), config, orbit, velTiltX, velTiltY)
}

export type ProjectedItem<T> = Slot & { slotKey: string; asset: T } & ReturnType<typeof projectSlot>
type PoolInput<T> = CameraPosition & VelocityTilt & {
  viewportWidth: number
  viewportHeight: number
  cameraYaw?: number
  cameraPitch?: number
  cameraZoom?: number
  config: Config
  resolveAsset: (col: number, row: number) => T | null | undefined
}

export function projectVisiblePool<T extends { aspectRatio: number }>({
  viewportWidth, viewportHeight, camX, camY, cameraYaw = 0, cameraPitch = 0, cameraZoom = 1,
  velTiltX = 0, velTiltY = 0, config, resolveAsset,
}: PoolInput<T>) {
  const metrics = computeLayoutMetrics(viewportWidth, viewportHeight, config.maxVisibleCards ?? config.maxPoolSize, config.wallDensity)
  const lens = lensFor(config, metrics.wallDensity)
  const orbit = config.reducedMotion ? 0 : clamp(Math.hypot(
    (cameraYaw || 0) / Math.max(4, config.cameraMaxYaw), (cameraPitch || 0) / Math.max(4, config.cameraMaxPitch)
  ), 0, 1)
  const items: ProjectedItem<T>[] = []
  for (const { col, row, key, ray } of candidates(camX, camY, metrics, lens, cameraZoom, orbit)) {
    const asset = resolveAsset(col, row)
    if (asset == null) continue
    items.push({
      slotKey: key, col, row, asset,
      ...transform(col, row, asset.aspectRatio, metrics, lens, ray, config, orbit, velTiltX, velTiltY,cameraZoom),
    })
  }
  return { metrics, items }
}

export function computeFocusStageSize(aspectRatio: number, viewportWidth: number, viewportHeight: number, transport=false) {
  const ratio = aspectRatio>0 && Number.isFinite(aspectRatio) ? aspectRatio : 1
  const maxW=Math.max(1,Math.min(viewportWidth*.86,viewportWidth-96))
  const maxH=Math.max(1,Math.min(viewportHeight*.80,viewportHeight-(transport ? 168 : 114)))
  const width=Math.min(maxW,maxH*ratio)
  return {width,height:width/ratio}
}
