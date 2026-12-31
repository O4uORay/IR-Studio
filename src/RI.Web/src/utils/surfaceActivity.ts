// Window activation and visibility are different: an unfocused window on another
// monitor remains visible. Tray, host minimization and document visibility can
// arrive in any order. Resume only after the last hidden reason clears.
export type SurfaceSignals = { hidden: boolean; minimized: boolean; tray: boolean }
export function isSurfaceAwake(state: SurfaceSignals) {
  return !(state.hidden || state.minimized || state.tray)
}

export function createSurfaceActivity(initial: SurfaceSignals) {
  let state = initial
  let awake = isSurfaceAwake(state)
  const listeners = new Set<() => void>()
  const read = () => awake
  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  function update(change: Partial<SurfaceSignals>) {
    state = { ...state, ...change }
    const next = isSurfaceAwake(state)
    if (awake === next) return
    awake = next
    listeners.forEach(listener => listener())
  }
  return { read, subscribe, update }
}

const surface = createSurfaceActivity({ hidden: false, minimized: false, tray: false })
export const surfaceAwake = surface.read
export const onSurfaceChange = surface.subscribe

// Do not restyle every node and pseudo-element when the native window
// disappears. Freeze only running visual effects, not script-driven tasks.
// Weak ownership lets recycled gallery cards and discarded views be collected.
export function createVisualPause() {
  const paused = new WeakSet<Animation>()
  return (items: Animation[], hidden: boolean) => {
    for (const animation of items) {
      if (hidden) {
        if (animation.playState !== 'running' || paused.has(animation)) continue
        if (!('animationName' in animation || 'transitionProperty' in animation)) continue
        animation.pause()
        paused.add(animation)
      } else if (paused.delete(animation) && animation.playState === 'paused') {
        animation.play()
      }
    }
  }
}

export function connectSurfaceActivity() {
  const root = document.documentElement
  const freeze = createVisualPause()
  const sync = () => surface.update({
    hidden: document.hidden,
    tray: root.hasAttribute('data-ir-background')
  })
  const incoming = (event: Event) => {
    if (!surface.read() && event.target instanceof Element) freeze(event.target.getAnimations(), true)
  }
  function apply() {
    const hidden = !surface.read()
    if (root.hasAttribute('data-ir-sleep') === hidden) return
    root.toggleAttribute('data-ir-sleep', hidden)
    freeze(document.getAnimations(), hidden)
    for (const type of ['animationstart', 'transitionrun']) {
      if (hidden) document.addEventListener(type, incoming, true)
      else document.removeEventListener(type, incoming, true)
    }
  }
  const off = surface.subscribe(apply)
  document.addEventListener('visibilitychange', sync)
  window.addEventListener('ir-visibility', sync)
  sync()
  apply()
  return () => {
    off()
    document.removeEventListener('visibilitychange', sync)
    window.removeEventListener('ir-visibility', sync)
    document.removeEventListener('animationstart', incoming, true)
    document.removeEventListener('transitionrun', incoming, true)
    if (root.hasAttribute('data-ir-sleep')) {
      root.removeAttribute('data-ir-sleep')
      freeze(document.getAnimations(), false)
    }
  }
}

export function hostSurfaceHidden(hidden: boolean) {
  const previous = surface.read()
  surface.update({ minimized: hidden })
  if (previous !== surface.read()) window.dispatchEvent(new Event('ir-visibility'))
}

// Only for presentation refresh. Never use for alarms, media clocks, persistence,
// user-requested operations or transfers. The worker continues while UI polling sleeps.
export function visibleInterval(callback: () => void, milliseconds: number, activity = surface) {
  let interval: ReturnType<typeof setInterval> | undefined
  let disposed = false
  const stop = () => {
    if (interval !== undefined) clearInterval(interval)
    interval = undefined
  }
  const refresh = () => {
    stop()
    if (!activity.read() || disposed) return
    interval = setInterval(callback, milliseconds)
    callback()
  }
  if (activity.read()) interval = setInterval(callback, milliseconds)
  const off = activity.subscribe(refresh)
  return () => { disposed = true; off(); stop() }
}
