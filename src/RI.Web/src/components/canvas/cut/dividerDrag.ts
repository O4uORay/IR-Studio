type PointerAction = (event: PointerEvent) => void

// A single pointer owns the workspace's width or height drag. Unmount just
// detaches listeners. Interruptions in a live workspace restore its layout.
export function createDividerDrag(target: Window) {
  let detach: (() => void) | undefined

  function start(pointerId: number, preview: PointerAction, commit: PointerAction, restore: () => void) {
    if (detach) return
    function move(event: PointerEvent) {
      if (event.pointerId === pointerId) preview(event)
    }
    function release(event: PointerEvent) {
      if (event.pointerId !== pointerId) return
      cleanup()
      commit(event)
    }
    function cancel(event: PointerEvent) {
      if (event.pointerId === pointerId) abort()
    }
    function abort() {
      cleanup()
      restore()
    }
    function cleanup() {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', release)
      target.removeEventListener('pointercancel', cancel)
      target.removeEventListener('blur', abort)
      detach = undefined
    }
    detach = cleanup
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', release)
    target.addEventListener('pointercancel', cancel)
    target.addEventListener('blur', abort)
  }

  return { start, dispose: () => detach?.() }
}
