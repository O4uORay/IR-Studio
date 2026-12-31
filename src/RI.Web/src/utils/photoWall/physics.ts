import { clamp, type PhotoWallConfig } from './config.ts'
import type { LayoutMetrics } from './projection.ts'

export type PhysicsMode = 'idle' | 'dragging' | 'coasting' | 'snapping' | 'focused'

type MotionState = {
  camX: number
  camY: number
  vx: number
  vy: number
  tiltX: number
  tiltY: number
  targetX: number
  targetY: number
  mode: PhysicsMode
  locked: boolean
  cameraYaw: number
  cameraPitch: number
  cameraZoom: number
  targetYaw: number
  targetPitch: number
  targetZoom: number
  isOrbiting: boolean
}

export type PhysicsSnapshot = MotionState & { cameraOffset: boolean; isRunning: boolean }
export type PhotoWallPhysics = ReturnType<typeof createPhotoWallPhysics>

type PhysicsOptions = {
  getConfig: () => Readonly<PhotoWallConfig>
  getMetrics: () => Pick<LayoutMetrics, 'spacingX' | 'spacingY'>
  onFrame?: (snapshot: PhysicsSnapshot) => void
  onStateChange?: (snapshot: PhysicsSnapshot) => void
  raf: (callback: (time:number)=>void) => number
  cancelRaf: (id: number) => void
  now: () => number
  delay: (callback:()=>void,ms:number)=>()=>void
}

export function createPhotoWallPhysics({
  getConfig,
  getMetrics,
  onFrame,
  onStateChange,
  raf, cancelRaf, now, delay,
}: PhysicsOptions) {
  const state: MotionState & { vYaw: number; vPitch: number; vZoom: number } = {
    camX: 0,
    camY: 0,
    vx: 0,
    vy: 0,
    tiltX: 0,
    tiltY: 0,
    targetX: 0,
    targetY: 0,
    mode: 'idle',
    locked: false,

    cameraYaw: 0,
    cameraPitch: 0,
    cameraZoom: 1,
    targetYaw: 0,
    targetPitch: 0,
    targetZoom: 1,
    vYaw: 0,
    vPitch: 0,
    vZoom: 0,
    isOrbiting: false,
  }

  let rafId: number | null = null
  let destroyed = false
  let stopEpoch = 0
  let lastTimeMs = 0

  let isDragging = false
  let pressCamX = 0
  let pressCamY = 0
  let startPointerX = 0
  let startPointerY = 0
  let lastPointerX = 0
  let lastPointerY = 0
  let lastPointerTime = 0
  let totalDragPathPx = 0
  let maxDisplacementPx = 0

  let isRightPointerDown = false
  let orbitStartX = 0
  let orbitStartY = 0
  let orbitLastX = 0
  let orbitLastY = 0
  let orbitMaxDispPx = 0

  let wheelSettleTimer: (()=>void) | null = null

  function isCameraOffset() {
    return (
      Math.abs(state.cameraYaw) > 0.35 ||
      Math.abs(state.cameraPitch) > 0.35 ||
      Math.abs(state.cameraZoom - 1) > 0.015 ||
      Math.abs(state.targetYaw) > 0.35 ||
      Math.abs(state.targetPitch) > 0.35 ||
      Math.abs(state.targetZoom - 1) > 0.015
    )
  }

  function isCameraSettled() {
    return (
      !state.isOrbiting &&
      Math.abs(state.targetYaw - state.cameraYaw) < 0.08 &&
      Math.abs(state.targetPitch - state.cameraPitch) < 0.08 &&
      Math.abs(state.targetZoom - state.cameraZoom) < 0.0025 &&
      Math.abs(state.vYaw) < 0.35 &&
      Math.abs(state.vPitch) < 0.35 &&
      Math.abs(state.vZoom) < 0.012
    )
  }

  function getSnapshot(): PhysicsSnapshot {
    return {
      camX: state.camX,
      camY: state.camY,
      vx: state.vx,
      vy: state.vy,
      tiltX: state.tiltX,
      tiltY: state.tiltY,
      targetX: state.targetX,
      targetY: state.targetY,
      cameraYaw: +state.cameraYaw.toFixed(3),
      cameraPitch: +state.cameraPitch.toFixed(3),
      cameraZoom: +state.cameraZoom.toFixed(4),
      targetYaw: +state.targetYaw.toFixed(3),
      targetPitch: +state.targetPitch.toFixed(3),
      targetZoom: +state.targetZoom.toFixed(4),
      isOrbiting: state.isOrbiting,
      cameraOffset: isCameraOffset(),
      mode: state.mode,
      isRunning: rafId !== null,
      locked: state.locked,
    }
  }

  function emitState() {
    if (!destroyed && onStateChange) {
      onStateChange(getSnapshot())
    }
  }

  function setMode(nextMode: PhysicsMode) {
    if (state.mode !== nextMode) {
      state.mode = nextMode
      emitState()
    }
  }

  function stopLoop() {
    stopEpoch++
    if (rafId !== null) {
      cancelRaf(rafId)
      rafId = null
    }
    lastTimeMs = 0
    previousFrame=Number.NEGATIVE_INFINITY
    emitState()
  }

  function ensureLoop() {
    if (destroyed || rafId !== null) return
    lastTimeMs = now()
    rafId = raf(tick)
    emitState()
  }

  function clearWheelTimer() {
    if (wheelSettleTimer !== null) {
      wheelSettleTimer()
      wheelSettleTimer = null
    }
  }

  function renderNow() {
    if (!destroyed && onFrame) {
      onFrame(getSnapshot())
    }
  }

  function setLocked(locked: boolean) {
    state.locked = Boolean(locked)
    if (state.locked) {
      clearWheelTimer()
      isDragging = false
      isRightPointerDown = false
      state.isOrbiting = false
      state.vx = 0
      state.vy = 0
      state.tiltX = 0
      state.tiltY = 0
      setMode('focused')

      if (isCameraSettled()) {
        stopLoop()
        renderNow()
      } else {
        ensureLoop()
      }
    } else {
      setMode('idle')
      if (isCameraSettled()) {
        renderNow()
      } else {
        ensureLoop()
      }
    }
  }

  function beginDrag(clientX: number, clientY: number) {
    if (destroyed || state.locked) return
    clearWheelTimer()
    isDragging = true
    pressCamX = state.camX
    pressCamY = state.camY
    startPointerX = clientX
    startPointerY = clientY
    lastPointerX = clientX
    lastPointerY = clientY
    lastPointerTime = now()
    totalDragPathPx = 0
    maxDisplacementPx = 0
    state.vx = 0
    state.vy = 0
    setMode('dragging')
    ensureLoop()
  }

  function moveDrag(clientX: number, clientY: number) {
    if (!isDragging || state.locked) return
    const config = getConfig()
    const metrics = getMetrics()
    const t = now()
    const dt = Math.max(0.004, Math.min(0.06, (t - lastPointerTime) / 1000))

    const dxPx = clientX - lastPointerX
    const dyPx = clientY - lastPointerY
    totalDragPathPx += Math.hypot(dxPx, dyPx)
    const dispFromStart = Math.hypot(clientX - startPointerX, clientY - startPointerY)
    if (dispFromStart > maxDisplacementPx) {
      maxDisplacementPx = dispFromStart
    }

    const sens = config.dragSensitivity

    const zoomComp = Math.max(0.65, state.cameraZoom)
    const deltaCol = (-dxPx / (metrics.spacingX * zoomComp)) * sens
    const deltaRow = (-dyPx / (metrics.spacingY * zoomComp)) * sens

    state.camX += deltaCol
    state.camY += deltaRow

    const instVx = clamp(deltaCol / dt, -22, 22)
    const instVy = clamp(deltaRow / dt, -22, 22)
    state.vx = state.vx * 0.42 + instVx * 0.58
    state.vy = state.vy * 0.42 + instVy * 0.58

    lastPointerX = clientX
    lastPointerY = clientY
    lastPointerTime = t
    ensureLoop()
  }

  function endDrag() {
    if (!isDragging) return { wasDrag: false, dragDistancePx: 0, maxDisplacementPx: 0 }
    const config = getConfig()
    const threshold = config.dragClickThresholdPx
    const effectiveDragPx = Math.max(maxDisplacementPx, totalDragPathPx)
    const wasDrag = effectiveDragPx > threshold
    const finalPath = totalDragPathPx
    const finalMaxDisp = maxDisplacementPx
    isDragging = false

    // A short, fast tap can have a high measured velocity. Restore the
    // exact press location, including fractional positions between slots.
    if (!wasDrag) {
      snapTo(pressCamX, pressCamY, true)
      return { wasDrag, dragDistancePx: finalPath, maxDisplacementPx: finalMaxDisp }
    }

    if (now() - lastPointerTime > 90) {
      state.vx *= 0.15
      state.vy *= 0.15
    }

    if (config.reducedMotion) {
      if (config.magneticSnapEnabled !== false) {
        state.targetX = Math.round(state.camX)
        state.targetY = Math.round(state.camY)
        state.camX = state.targetX
        state.camY = state.targetY
      }
      state.vx = 0
      state.vy = 0
      state.tiltX = 0
      state.tiltY = 0
      setMode('idle')
      if (isCameraSettled()) stopLoop()
      renderNow()
      return { wasDrag, dragDistancePx: finalPath, maxDisplacementPx: finalMaxDisp }
    }

    const speed = Math.hypot(state.vx, state.vy)
    const snapEnter = config.snapEnterSpeed
    const snapEnabled = config.magneticSnapEnabled !== false

    if (speed > snapEnter) {
      setMode('coasting')
    } else if (snapEnabled) {
      engageSnap()
    } else if (speed > 0.015 || Math.hypot(state.tiltX, state.tiltY) > 0.02) {
      setMode('coasting')
    } else {
      state.vx = 0
      state.vy = 0
      state.tiltX = 0
      state.tiltY = 0
      setMode('idle')
      if (isCameraSettled()) stopLoop()
      renderNow()
      return { wasDrag, dragDistancePx: finalPath, maxDisplacementPx: finalMaxDisp }
    }
    ensureLoop()
    return { wasDrag, dragDistancePx: finalPath, maxDisplacementPx: finalMaxDisp }
  }

  function beginOrbit(clientX: number, clientY: number) {
    if (destroyed || state.locked) return
    isRightPointerDown = true
    orbitStartX = clientX
    orbitStartY = clientY
    orbitLastX = clientX
    orbitLastY = clientY
    orbitMaxDispPx = 0
    state.isOrbiting = false
  }

  function moveOrbit(clientX: number, clientY: number) {
    if (!isRightPointerDown || state.locked) return { activated: false }
    const config = getConfig()
    const threshold = config.orbitThresholdPx
    const disp = Math.hypot(clientX - orbitStartX, clientY - orbitStartY)
    if (disp > orbitMaxDispPx) orbitMaxDispPx = disp

    const dx = clientX - orbitLastX
    const dy = clientY - orbitLastY
    orbitLastX = clientX
    orbitLastY = clientY

    if (!state.isOrbiting && orbitMaxDispPx > threshold) {
      state.isOrbiting = true
      emitState()
    }

    if (!state.isOrbiting) {
      return { activated: false }
    }

    const maxYaw = clamp(config.cameraMaxYaw, 6, 32)
    const maxPitch = clamp(config.cameraMaxPitch, 4, 22)
    const sens = config.orbitSensitivity

    const rawDeltaYaw = dx * sens
    const rawDeltaPitch = -dy * sens
    const yawNorm = clamp(Math.abs(state.targetYaw) / maxYaw, 0, 1)
    const pitchNorm = clamp(Math.abs(state.targetPitch) / maxPitch, 0, 1)
    const yawResist = rawDeltaYaw * state.targetYaw > 0 ? 1 - 0.72 * yawNorm * yawNorm : 1
    const pitchResist = rawDeltaPitch * state.targetPitch > 0 ? 1 - 0.72 * pitchNorm * pitchNorm : 1

    state.targetYaw = clamp(state.targetYaw + rawDeltaYaw * yawResist, -maxYaw, maxYaw)
    state.targetPitch = clamp(state.targetPitch + rawDeltaPitch * pitchResist, -maxPitch, maxPitch)

    if (config.reducedMotion) {
      state.cameraYaw = state.targetYaw
      state.cameraPitch = state.targetPitch
      state.vYaw = 0
      state.vPitch = 0
      renderNow()
      emitState()
    } else {
      ensureLoop()
    }
    return { activated: true }
  }

  function endOrbit() {
    if (!isRightPointerDown) return { wasOrbit: false, maxDispPx: 0 }
    const config = getConfig()
    const wasOrbit = state.isOrbiting
    const maxDispPx = orbitMaxDispPx
    isRightPointerDown = false
    state.isOrbiting = false

    if (wasOrbit && config.orbitAutoReturn !== false) {
      state.targetYaw = 0
      state.targetPitch = 0
      if (config.reducedMotion) {
        state.cameraYaw = 0
        state.cameraPitch = 0
        state.vYaw = 0
        state.vPitch = 0
        renderNow()
        emitState()
        return { wasOrbit, maxDispPx }
      }
    }

    emitState()
    if (!isCameraSettled()) {
      ensureLoop()
    }
    return { wasOrbit, maxDispPx }
  }

  function setZoom(target: number, config: Readonly<PhotoWallConfig>) {
    const minZoom = clamp(config.cameraMinZoom, 0.70, 0.96)
    const maxZoom = clamp(config.cameraMaxZoom, 1.1, 1.8)
    state.targetZoom = clamp(target, minZoom, maxZoom)
    if (config.reducedMotion) {
      state.cameraZoom = state.targetZoom
      state.vZoom = 0
      renderNow()
    } else {
      ensureLoop()
    }
    emitState()
  }

  function applyZoomDelta(wheelDeltaY: number) {
    if (destroyed || state.locked) return
    const config = getConfig()
    setZoom(state.targetZoom * Math.exp(-wheelDeltaY * config.zoomWheelSensitivity), config)
  }

  function stepZoom(delta: number) {
    if (!state.locked) setZoom(state.targetZoom + delta, getConfig())
  }

  function resetCamera(immediate = false) {
    const config = getConfig()
    state.targetYaw = 0
    state.targetPitch = 0
    state.targetZoom = 1
    state.isOrbiting = false

    if (immediate || config.reducedMotion) {
      state.cameraYaw = 0
      state.cameraPitch = 0
      state.cameraZoom = 1
      state.vYaw = 0
      state.vPitch = 0
      state.vZoom = 0
      renderNow()
      emitState()
      return
    }
    ensureLoop()
    emitState()
  }

  function engageSnap(explicitX?: number, explicitY?: number) {
    const leadTime = 0.11
    state.targetX = typeof explicitX === 'number' ? explicitX : Math.round(state.camX + state.vx * leadTime)
    state.targetY = typeof explicitY === 'number' ? explicitY : Math.round(state.camY + state.vy * leadTime)
    setMode('snapping')
    ensureLoop()
  }

  function applyWheel(deltaX: number, deltaY: number, shiftKey = false) {
    if (destroyed || state.locked) return
    const config = getConfig()
    const scale = config.wheelStepScale

    let dx = deltaX
    let dy = deltaY
    if (shiftKey && Math.abs(deltaX) < Math.abs(deltaY)) {
      dx = deltaY
      dy = 0
    }

    const stepX = clamp(dx * scale, -1.8, 1.8)
    const stepY = clamp(dy * scale, -1.8, 1.8)

    if (config.reducedMotion) {
      const dirX = Math.abs(stepX) > 0.08 ? Math.sign(stepX) : 0
      const dirY = Math.abs(stepY) > 0.08 ? Math.sign(stepY) : 0
      state.camX = Math.round(state.camX) + dirX
      state.camY = Math.round(state.camY) + dirY
      state.targetX = state.camX
      state.targetY = state.camY
      state.vx = 0
      state.vy = 0
      state.tiltX = 0
      state.tiltY = 0
      setMode('idle')
      renderNow()
      return
    }

    state.camX += stepX
    state.camY += stepY
    state.vx = clamp(state.vx * 0.5 + stepX * 5.2, -12, 12)
    state.vy = clamp(state.vy * 0.5 + stepY * 5.2, -12, 12)
    setMode('coasting')
    ensureLoop()

    clearWheelTimer()
    wheelSettleTimer = delay(() => {
      wheelSettleTimer = null
      const latestConfig = getConfig()
      if (!isDragging && !state.locked && state.mode === 'coasting' && latestConfig.magneticSnapEnabled !== false) {
        engageSnap()
      }
    }, 150)
  }

  function stepBy(dCol: number, dRow: number) {
    if (destroyed || state.locked) return
    clearWheelTimer()
    const config = getConfig()
    const baseCol = state.mode === 'snapping' ? state.targetX : Math.round(state.camX)
    const baseRow = state.mode === 'snapping' ? state.targetY : Math.round(state.camY)
    const nextX = baseCol + dCol
    const nextY = baseRow + dRow

    if (config.reducedMotion) {
      state.camX = nextX
      state.camY = nextY
      state.targetX = nextX
      state.targetY = nextY
      state.vx = 0
      state.vy = 0
      state.tiltX = 0
      state.tiltY = 0
      setMode('idle')
      renderNow()
      return
    }

    engageSnap(nextX, nextY)
  }

  function snapTo(col: number, row: number, immediate = false) {
    clearWheelTimer()
    const config = getConfig()
    if (immediate || config.reducedMotion) {
      state.camX = col
      state.camY = row
      state.targetX = col
      state.targetY = row
      state.vx = 0
      state.vy = 0
      state.tiltX = 0
      state.tiltY = 0
      setMode(state.locked ? 'focused' : 'idle')
      if (isCameraSettled()) stopLoop()
      renderNow()
      return
    }
    engageSnap(col, row)
  }

  function stepCameraSpring(dt: number, reduced: boolean) {
    if (reduced) {
      state.cameraYaw = state.targetYaw
      state.cameraPitch = state.targetPitch
      state.cameraZoom = state.targetZoom
      state.vYaw = 0
      state.vPitch = 0
      state.vZoom = 0
      return true
    }

    if (state.isOrbiting) {
      const follow = 1 - Math.exp(-18 * dt)
      state.cameraYaw += (state.targetYaw - state.cameraYaw) * follow
      state.cameraPitch += (state.targetPitch - state.cameraPitch) * follow
      state.cameraZoom += (state.targetZoom - state.cameraZoom) * follow
      state.vYaw = 0
      state.vPitch = 0
      state.vZoom = 0
      // Retain pointer ownership, but park the loop on a stationary orbit.
      if (Math.abs(state.targetYaw - state.cameraYaw) < 0.0005 &&
          Math.abs(state.targetPitch - state.cameraPitch) < 0.0005 &&
          Math.abs(state.targetZoom - state.cameraZoom) < 0.00005) {
        state.cameraYaw = state.targetYaw
        state.cameraPitch = state.targetPitch
        state.cameraZoom = state.targetZoom
        return true
      }
      return false
    }

    const k = 72
    const c = 2 * Math.sqrt(k) * 1.02

    const aYaw = k * (state.targetYaw - state.cameraYaw) - c * state.vYaw
    const aPitch = k * (state.targetPitch - state.cameraPitch) - c * state.vPitch
    const aZoom = k * (state.targetZoom - state.cameraZoom) - c * state.vZoom

    state.vYaw += aYaw * dt
    state.vPitch += aPitch * dt
    state.vZoom += aZoom * dt

    state.cameraYaw += state.vYaw * dt
    state.cameraPitch += state.vPitch * dt
    state.cameraZoom += state.vZoom * dt

    if (isCameraSettled()) {
      state.cameraYaw = state.targetYaw
      state.cameraPitch = state.targetPitch
      state.cameraZoom = state.targetZoom
      state.vYaw = 0
      state.vPitch = 0
      state.vZoom = 0
      return true
    }
    return false
  }

  // Do not rebuild a 3D scene at 144/240 Hz between input samples.
  // Use elapsed time for the spring. 60/75 Hz displays keep every frame.
  let previousFrame = Number.NEGATIVE_INFINITY
  function tick(frameTimeMs: number) {
    if (destroyed) return
    if (frameTimeMs-previousFrame<12 && frameTimeMs>=previousFrame) {
      rafId=raf(tick)
      return
    }
    previousFrame=frameTimeMs
    const epoch = stopEpoch
    rafId = null
    const dt = clamp((frameTimeMs - lastTimeMs) / 1000, 0.001, 0.05)
    lastTimeMs = frameTimeMs

    const config = getConfig()
    const reduced = Boolean(config.reducedMotion)
    const tiltEnabled = !reduced && config.velocityTiltEnabled !== false
    const snapEnabled = config.magneticSnapEnabled !== false

    const cameraDone = stepCameraSpring(dt, reduced)
    let roamDone = true

    if (state.mode === 'dragging') {
      roamDone = false
      if (tiltEnabled) {
        const tiltGain = config.velocityTiltFactor
        const maxTilt = config.maxVelocityTilt
        const desiredTiltX = clamp(-state.vx * tiltGain, -maxTilt, maxTilt)
        const desiredTiltY = clamp(state.vy * tiltGain, -maxTilt, maxTilt)
        const lerp = 1 - Math.exp(-14 * dt)
        state.tiltX += (desiredTiltX - state.tiltX) * lerp
        state.tiltY += (desiredTiltY - state.tiltY) * lerp
      } else {
        state.tiltX = 0
        state.tiltY = 0
      }
      if (frameTimeMs - lastPointerTime > 48) {
        const holdDecay = Math.exp(-12 * dt)
        state.vx *= holdDecay
        state.vy *= holdDecay
      }
      if (Math.hypot(state.vx, state.vy) < 0.0005 && Math.hypot(state.tiltX, state.tiltY) < 0.001) {
        state.vx = state.vy = state.tiltX = state.tiltY = 0
        roamDone = true
      }
    } else if (state.mode === 'coasting') {
      const friction = clamp(config.friction, 1.2, 12)
      const decay = Math.exp(-friction * dt)
      state.camX += state.vx * dt
      state.camY += state.vy * dt
      state.vx *= decay
      state.vy *= decay

      if (tiltEnabled) {
        const tiltGain = config.velocityTiltFactor * 0.72
        const maxTilt = config.maxVelocityTilt
        const desiredTiltX = clamp(-state.vx * tiltGain, -maxTilt, maxTilt)
        const desiredTiltY = clamp(state.vy * tiltGain, -maxTilt, maxTilt)
        const tiltLerp = 1 - Math.exp(-10 * dt)
        state.tiltX += (desiredTiltX - state.tiltX) * tiltLerp
        state.tiltY += (desiredTiltY - state.tiltY) * tiltLerp
      } else {
        state.tiltX = 0
        state.tiltY = 0
      }

      const speed = Math.hypot(state.vx, state.vy)
      const snapEnter = config.snapEnterSpeed
      if (snapEnabled && speed <= snapEnter) {
        engageSnap()
        roamDone = false
      } else if (!snapEnabled && speed < 0.008 && Math.hypot(state.tiltX, state.tiltY) < 0.02) {
        state.vx = 0
        state.vy = 0
        state.tiltX = 0
        state.tiltY = 0
        setMode('idle')
        roamDone = true
      } else {
        roamDone = false
      }
    } else if (state.mode === 'snapping') {
      const stiffness = clamp(config.snapStiffness, 10, 80)
      const damping = 2 * Math.sqrt(stiffness) * 1.03

      const errX = state.targetX - state.camX
      const errY = state.targetY - state.camY
      const ax = stiffness * errX - damping * state.vx
      const ay = stiffness * errY - damping * state.vy

      state.vx += ax * dt
      state.vy += ay * dt
      state.camX += state.vx * dt
      state.camY += state.vy * dt

      const tiltDecay = Math.exp(-12 * dt)
      state.tiltX *= tiltDecay
      state.tiltY *= tiltDecay

      const posErr = Math.hypot(state.targetX - state.camX, state.targetY - state.camY)
      const velMag = Math.hypot(state.vx, state.vy)
      const tiltMag = Math.hypot(state.tiltX, state.tiltY)

      if (posErr < 0.0028 && velMag < 0.012 && tiltMag < 0.04) {
        state.camX = state.targetX
        state.camY = state.targetY
        state.vx = 0
        state.vy = 0
        state.tiltX = 0
        state.tiltY = 0
        setMode('idle')
        roamDone = true
      } else {
        roamDone = false
      }
    }

    renderNow()
    // engageSnap() or a host callback can already have scheduled the next frame.
    if (destroyed || epoch !== stopEpoch || rafId !== null) return
    if (!roamDone || !cameraDone) rafId = raf(tick)
    else emitState()
  }

  function pauseForHidden() {
    clearWheelTimer()
    if (state.isOrbiting && getConfig().orbitAutoReturn) {
      state.targetYaw = 0
      state.targetPitch = 0
    }
    isDragging = false
    isRightPointerDown = false
    state.isOrbiting = false
    state.vx = 0
    state.vy = 0
    state.tiltX = 0
    state.tiltY = 0
    state.cameraYaw = state.targetYaw
    state.cameraPitch = state.targetPitch
    state.cameraZoom = state.targetZoom
    state.vYaw = 0
    state.vPitch = 0
    state.vZoom = 0
    if (!state.locked) {
      setMode('idle')
    }
    stopLoop()
    renderNow()
  }

  function destroy() {
    destroyed = true
    isDragging = false
    isRightPointerDown = false
    clearWheelTimer()
    stopLoop()
  }

  return {
    beginDrag,
    moveDrag,
    endDrag,
    beginOrbit,
    moveOrbit,
    endOrbit,
    applyZoomDelta,
    stepZoom,
    resetCamera,
    applyWheel,
    stepBy,
    snapTo,
    setLocked,
    pauseForHidden,
    renderNow,
    getSnapshot,
    isRunning: () => rafId !== null,
    destroy,
  }
}
