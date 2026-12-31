import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_CONFIG, resolveStageScrim, WALLPAPER_MODES } from '../src/utils/photoWall/config.ts'
import {
  computeFocusStageSize, computeLayoutMetrics, getVisibleSlots, mapSlotToAssetIndex,
  projectSlot, projectVisiblePool,
} from '../src/utils/photoWall/projection.ts'
import { buildWallFrame, reuseCardSlots, wallSlot } from '../src/utils/photoWall/assetPool.ts'
import { createPhotoWallPhysics } from '../src/utils/photoWall/physics.ts'

const square = () => ({ aspectRatio: 1 })
const view = { viewportWidth: 1440, viewportHeight: 900, camX: 0, camY: 0, config: DEFAULT_CONFIG, resolveAsset: square }

// Deterministic 60 Hz scheduler. A second outstanding callback would double
// the simulation speed even if the final frame eventually looked correct.
function controller(overrides = {}, observe) {
  let clock = 0, nextId = 0
  const frames = new Map()
  const config = { ...DEFAULT_CONFIG, ...overrides }
  const metrics = computeLayoutMetrics(1440, 900)
  const modes = new Set()
  const physics = createPhotoWallPhysics({
    delay:(fn,ms)=>{const timer=setTimeout(fn,ms);return ()=>clearTimeout(timer)},
    getConfig: () => config, getMetrics: () => metrics, now: () => clock,
    onStateChange: state => modes.add(state.mode), onFrame: observe,
    raf(callback) {
      assert.equal(frames.size, 0, 'another frame is already scheduled')
      const id = nextId++
      frames.set(id, callback)
      return id
    },
    cancelRaf(id) { frames.delete(id) },
  })
  function advance(count = 1) {
    for (let i = 0; i < count; i++) {
      clock += 1000 / 60
      const entry = frames.entries().next().value
      if (entry) {
        frames.delete(entry[0])
        entry[1](clock)
      }
      assert.equal(physics.isRunning(), frames.size !== 0)
    }
  }
  function settle() {
    for (let i = 0; i < 420 && frames.size; i++) advance()
    assert.equal(frames.size, 0, 'animation should stop at rest')
    return physics.getSnapshot()
  }
  return { physics, modes, config, advance, settle, elapse(ms) { clock += ms } }
}

test('v6 native and tilted lens preserve centre depth contrast, always with an opaque face', () => {
  for (const [viewportWidth, viewportHeight] of [[1920,1080], [1440,900], [760,820]]) {
    const camera = { ...view, viewportWidth, viewportHeight }
    const { items, metrics } = projectVisiblePool(camera)
    assert.equal(items.length, 56)
    assert.equal(new Set(items.map(item => item.slotKey)).size, 56)
    assert.deepEqual(items.map(item => item.slotKey), getVisibleSlots(0, 0, metrics).map(slot => slot.key))
    const center = items[0]
    assert.deepEqual([center.slotKey, center.z, center.shade, center.scale, center.rotateZ], ['0,0',0,0,1,0])
    if (viewportWidth === 1440) {
      const next = items.find(item => item.slotKey === '1,0')
      assert.ok(next.z<0 && next.x>0 && next.rotateY<0 && next.scale<1 && next.shade===.094)
    }
    const tilted = projectVisiblePool({ ...camera, cameraYaw: 14, cameraPitch: -9, cameraZoom: 0.85 }).items
    assert.ok(tilted[0].z<0)
    const relative = cards => cards.find(item => item.slotKey === '1,0')
    assert.ok(Math.abs(relative(tilted).rotateY) < Math.abs(relative(items).rotateY))
    for (const item of [...items, ...tilted]) {
      assert.equal(item.opacity, 1)
      assert.ok(item.shade >= 0 && item.shade <= 0.3)
      assert.ok(item.width > 0 && item.height > 0 && Number.isFinite(item.scale))
    }
  }
})

test('visible calls stay bounded when a drag, coast and arrow step cross a large mixed library', () => {
  const library = Array.from({length: 22581}, (_, i) => ({
    id: i + 1, path: 'synthetic/' + i, kind: ['image','video','audio'][i%3],
    width: [640, 1920, 512][i%3], height: [960,1080,512][i%3],
  }))
  let reads = 0, rendered = 0, nodes = []
  const assets = new Proxy(library, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return target[key]
    },
  })
  const { physics, advance, settle, modes } = controller({}, snapshot => {
    reads = 0
    const items = buildWallFrame(assets, {}, {w:1440,h:900}, snapshot, DEFAULT_CONFIG)
    assert.ok(reads > 0 && reads <= 56)
    assert.equal(items.length, reads)
    assert.ok(items[0].asset.id > 20000)
    const previous = new Map(nodes.map(n => [n.slotKey,n.poolId]))
    nodes = reuseCardSlots(nodes, items)
    assert.equal(new Set(nodes.map(n => n.poolId)).size, nodes.length)
    for (const node of nodes) {
      assert.ok(node.poolId >= 0 && node.poolId < 56)
      if (previous.has(node.slotKey)) assert.equal(node.poolId, previous.get(node.slotKey))
    }
    rendered++
  })
  const target = wallSlot(21000, assets.length)
  physics.snapTo(target.col, target.row, true)
  assert.equal(nodes[0].asset.id, 21001)
  physics.beginDrag(70, 100)
  for (let i=1; i<=6; i++) {
    advance()
    physics.moveDrag(70 + i*42, 100 - i*20)
  }
  assert.equal(physics.endDrag().wasDrag, true)
  const after = settle()
  assert.equal(after.mode, 'idle')
  assert.ok(Number.isInteger(after.camX) && Number.isInteger(after.camY))
  assert.ok(modes.has('coasting') && modes.has('snapping'))
  physics.stepBy(1, 0)
  physics.stepBy(1, 0)
  assert.equal(settle().camX, after.camX + 2)
  const count = rendered
  advance(120)
  assert.equal(rendered, count)
  physics.destroy()
})

test('pool supports empty and sparse sources, downscaling, negatives and reduced motion', () => {
  assert.deepEqual(projectVisiblePool({...view, resolveAsset: () => null}).items, [])
  const one = projectVisiblePool({...view, resolveAsset: (col,row) => !col && !row ? square() : undefined})
  assert.equal(one.items.length, 1)
  const config = { ...DEFAULT_CONFIG, maxVisibleCards:42 }
  assert.equal(projectVisiblePool({...view, config}).items.length, 42)
  assert.equal(mapSlotToAssetIndex(-1,-1,20,18,360), mapSlotToAssetIndex(19,17,20,18,360))
  const planar = projectSlot({ ...view, config:{...config, reducedMotion:true}, col:2, row:-1,
    velTiltX:2, velTiltY:3, metrics:one.metrics, aspectRatio:2 })
  assert.deepEqual([planar.rotateX,planar.rotateY,planar.rotateZ,Math.abs(planar.z)], [0,0,0,0])
  assert.deepEqual(computeFocusStageSize(.5,760,820), {width:328,height:656})
  assert.equal(resolveStageScrim(WALLPAPER_MODES.BUSY_COLOR).veilAlpha, .4)
  assert.equal(resolveStageScrim(WALLPAPER_MODES.DEEP_DARK,{stageDimAuto:false,stageDimStrength:1}).vignetteEdge,.88)
})

test('a 6 px flick in 4 ms stays a click without moving the wall, but an 8 px drag coasts', () => {
  for (const opts of [{}, {magneticSnapEnabled:false}, {reducedMotion:true}]) {
    const { physics, modes, settle, elapse } = controller(opts)
    physics.snapTo(12.49, -7.48, true)
    physics.beginDrag(100,100)
    elapse(4)
    physics.moveDrag(94,100)
    assert.equal(physics.endDrag().wasDrag, false)
    assert.ok(!modes.has('coasting'))
    const end = settle()
    assert.deepEqual([end.camX, end.camY, end.vx, end.vy, end.tiltX, end.tiltY],
      [12.49, -7.48, 0, 0, 0, 0])
    physics.destroy()
  }
  const { physics, elapse, settle } = controller()
  physics.beginDrag(100,100)
  elapse(4)
  physics.moveDrag(92,100)
  assert.equal(physics.endDrag().wasDrag, true)
  assert.equal(physics.getSnapshot().mode, 'coasting')
  assert.ok(settle().camX > 0)
  physics.destroy()
})

test('drag suppression uses total travel even when returning to the press position', () => {
  const { physics, settle } = controller()
  physics.beginDrag(0, 0)
  physics.moveDrag(7, 0)
  assert.equal(physics.endDrag().wasDrag, false)
  physics.beginDrag(0, 0)
  physics.moveDrag(4, 0)
  physics.moveDrag(0, 0)
  assert.deepEqual(physics.endDrag(), {wasDrag:true,dragDistancePx:8,maxDisplacementPx:4})
  settle()
  physics.destroy()
})

test('stationary left and right holds stop requesting frames, then resume with the same gesture', () => {
  const { physics, settle, advance } = controller()
  physics.beginDrag(25, 35)
  assert.equal(settle().mode, 'dragging')
  physics.moveDrag(120, 35)
  assert.equal(physics.isRunning(), true)
  assert.equal(settle().vx, 0)
  physics.moveDrag(25, 35)
  assert.equal(physics.endDrag().wasDrag, true)
  settle()
  physics.beginOrbit(10, 10)
  assert.equal(physics.moveOrbit(13, 14).activated, false)
  assert.equal(physics.endOrbit().wasOrbit, false)
  physics.beginOrbit(10, 10)
  assert.equal(physics.moveOrbit(15.01, 10).activated, true)
  physics.moveOrbit(10000, -10000)
  const held = settle()
  assert.deepEqual([held.cameraYaw,held.cameraPitch,held.isOrbiting], [14,9,true])
  physics.moveOrbit(9990,-10000)
  advance()
  assert.ok(physics.getSnapshot().cameraYaw < 14)
  assert.equal(physics.endOrbit().wasOrbit,true)
  const neutral=settle()
  assert.deepEqual([neutral.cameraYaw,neutral.cameraPitch,neutral.cameraOffset],[0,0,false])
  physics.destroy()
})

test('orbit damping, lock, zoom bounds and full reset use independent camera axes', () => {
  const { physics, settle } = controller({orbitAutoReturn:false})
  physics.beginOrbit(0,0)
  physics.moveOrbit(80,0)
  physics.moveOrbit(100,0)
  assert.ok(physics.getSnapshot().targetYaw < 9.5)
  physics.endOrbit()
  assert.ok(settle().cameraYaw > 0)
  physics.applyZoomDelta(5000)
  assert.equal(settle().cameraZoom,.85)
  physics.stepZoom(6)
  assert.equal(settle().cameraZoom,1.45)
  physics.resetCamera()
  physics.setLocked(true)
  physics.stepBy(5,3)
  physics.applyZoomDelta(100)
  physics.beginDrag(12,12)
  physics.beginOrbit(12,12)
  assert.equal(physics.moveOrbit(40,40).activated,false)
  const focused = settle()
  assert.deepEqual([focused.mode,focused.camX,focused.camY,focused.cameraZoom,focused.cameraYaw],['focused',0,0,1,0])
  physics.snapTo(8,9,true)
  physics.setLocked(false)
  assert.equal(physics.getSnapshot().camX,8)
  physics.destroy()
})

test('reduced motion handles shift-wheel, zoom and rotation immediately', () => {
  const { physics, settle } = controller({reducedMotion:true})
  physics.applyWheel(0,120,true)
  physics.stepBy(0,-1)
  physics.applyZoomDelta(200)
  physics.beginOrbit(0,0)
  physics.moveOrbit(-500,400)
  const held=physics.getSnapshot()
  assert.deepEqual([held.camX,held.camY,held.cameraZoom,held.cameraYaw,held.cameraPitch],[1,-1,.85,-14,-9])
  physics.endOrbit()
  assert.equal(physics.getSnapshot().cameraYaw,0)
  physics.resetCamera()
  assert.equal(physics.isRunning(),false)
  assert.equal(settle().cameraOffset,false)
  physics.destroy()
})

test('hiding and disposal cancel wheel timers and scheduled work without forcing a snap', t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const { physics, settle, config } = controller()
  physics.applyWheel(0,120)
  physics.beginOrbit(0,0)
  physics.moveOrbit(12,30)
  physics.pauseForHidden()
  t.mock.timers.tick(200)
  assert.equal(physics.isRunning(),false)
  assert.equal(physics.getSnapshot().cameraOffset,false)
  config.magneticSnapEnabled=false
  physics.applyWheel(0,120)
  const free=settle()
  assert.ok(!Number.isInteger(free.camY))
  physics.applyWheel(0,200)
  physics.destroy()
  t.mock.timers.tick(500)
  assert.equal(physics.isRunning(),false)
})

test('100 is a hard ceiling even for custom limits and extreme viewports', () => {
  for(const [w,h] of [[3440,1440],[1920,1080],[1440,900],[760,820],[460,700]]) {
    for(const cameraZoom of [.85,1,1.45]){
      const {items}=projectVisiblePool({...view, viewportWidth:w, viewportHeight:h,
        cameraZoom, camX:15.7,camY:-2.3,cameraYaw:14,cameraPitch:9,
        config:{...DEFAULT_CONFIG,maxVisibleCards:400,maxPoolSize:400}})
      assert.ok(items.length>0 && items.length<=100)
      assert.equal(new Set(items.map(n=>n.slotKey)).size,items.length)
    }
  }
  assert.equal(computeLayoutMetrics(1440,900,999).totalSlots,100)
})

test('the wider album pool fills the edges while the centre and first-ring depth stay fixed', () => {
  for(const [viewportWidth,viewportHeight] of [[1920,1080],[1440,900],[760,820]]){
    const input={...view,viewportWidth,viewportHeight,resolveAsset:()=>({aspectRatio:.78})}
    const base=projectVisiblePool(input).items
    const album=projectVisiblePool({...input,config:{...DEFAULT_CONFIG,columnPitch:.84}}).items
    assert.deepEqual(base[0],album[0])
    const right=items=>items.find(item=>item.slotKey==='1,0')
    assert.equal(right(base).z,right(album).z)
    assert.ok(right(album).x<right(base).x)
    const screen=node=>DEFAULT_CONFIG.perspective/(DEFAULT_CONFIG.perspective-node.z)
    assert.ok((right(album).x-right(album).width*right(album).scale/2)*screen(right(album)) >
      album[0].width*album[0].scale/2*screen(album[0]))
    const onScreen=items=>items.filter(n=>(Math.abs(n.x)-n.width*n.scale/2)*screen(n)<viewportWidth/2 &&
      (Math.abs(n.y)-n.height*n.scale/2)*screen(n)<viewportHeight/2)
    assert.ok(onScreen(album).length>=onScreen(base).length)
    for(const dx of [-1,1])for(const dy of [-1,1]){
      assert.ok(onScreen(album).some(n=>dx*n.x*screen(n)>viewportWidth*.3 && dy*n.y*screen(n)>viewportHeight*.3))
    }
  }
})
