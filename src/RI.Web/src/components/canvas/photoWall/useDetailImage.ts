import { useLayoutEffect, useRef } from 'react'
import { approachDetail, fitDetail, panDetail, zoomDetail } from '../../../utils/photoWall/detail.ts'

// Only the photograph moves; the containing viewport, close button and
// action bar never inherit this transform or the pointer capture.
export function useDetailImage(source: string | undefined, reduced: boolean, blocked: boolean) {
  const frame = useRef<HTMLDivElement>(null)
  const latest = useRef(blocked)
  useLayoutEffect(() => { latest.current = blocked })
  useLayoutEffect(() => {
    const box = frame.current
    const image = box?.querySelector<HTMLImageElement>('img[data-wall-original]')
    if (!source || !box || !image) return
    let view = fitDetail, target = view
    let raf: number | undefined
    let last = 0
    let bounds: DOMRect | undefined
    const measure = () => bounds ??= box.getBoundingClientRect()
    let drag: { id: number; x: number; y: number } | undefined

    const paint = () => {
      image.style.transform = view.scale === 1 ? '' : `translate3d(${view.x}px,${view.y}px,0) scale(${view.scale})`
      image.dataset.detailScale = String(+view.scale.toFixed(5))
      image.style.cursor = drag ? 'grabbing' : view.scale > 1 ? 'grab' : 'zoom-in'
    }
    const stop = () => {
      if (raf !== undefined) cancelAnimationFrame(raf)
      raf = undefined
      bounds = undefined
    }
    const animate = (time: number) => {
      bounds = undefined
      view = reduced || drag ? target : approachDetail(view, target, time - last)
      last = time
      paint()
      raf = view === target ? undefined : requestAnimationFrame(animate)
    }
    const release = (event?: PointerEvent) => {
      if (!drag || (event && drag.id !== event.pointerId)) return
      const { id } = drag
      drag = undefined
      bounds = undefined
      if (image.hasPointerCapture(id)) image.releasePointerCapture(id)
      paint()
    }
    const reset = () => {
      stop()
      release()
      target = view = fitDetail
      paint()
    }
    const zoom = (event: MouseEvent, scale: number) => {
      const rect = measure()
      if (!rect.width || !rect.height) return
      const point = { x: event.clientX - rect.left - rect.width/2, y: event.clientY - rect.top - rect.height/2 }
      target = zoomDetail(target, rect, point, scale)
      if (raf === undefined) {
        last = performance.now()
        raf = requestAnimationFrame(animate)
      }
    }
    const wheel = (event: WheelEvent) => {
      if (latest.current) return
      event.preventDefault()
      event.stopPropagation()
      if (drag || !event.deltaY) return
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? measure().height : 1
      zoom(event, target.scale * Math.exp(-event.deltaY * unit * 0.002))
    }
    const toggle = (event: MouseEvent) => {
      if (latest.current || drag || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      zoom(event, target.scale > 1 ? 1 : 2)
    }
    const down = (event: PointerEvent) => {
      if (latest.current || drag || !event.isPrimary || event.button !== 0 || view.scale <= 1) return
      try { image.setPointerCapture(event.pointerId) } catch { return }
      event.preventDefault()
      stop()
      bounds = undefined
      target = view
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
      paint()
    }
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return
      if (!(event.buttons & 1)) { release(event); return }
      view = target = panDetail(view, measure(), event.clientX-drag.x, event.clientY-drag.y)
      drag.x = event.clientX
      drag.y = event.clientY
      if (raf === undefined) raf = requestAnimationFrame(animate)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== '0' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented ||
          latest.current || (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true]'))) return
      event.preventDefault()
      event.stopImmediatePropagation()
      reset()
    }
    const interrupt = () => {
      release()
      stop()
      target = view
    }
    const observer = new ResizeObserver(() => {
      bounds = undefined
      if (view.scale <= 1) return
      stop()
      view = target = panDetail(view, box.getBoundingClientRect(), 0, 0)
      paint()
    })
    observer.observe(box)
    const lifetime = new AbortController()
    const options = { signal: lifetime.signal }
    image.addEventListener('wheel', wheel, { ...options, passive: false })
    image.addEventListener('dblclick', toggle, options)
    image.addEventListener('pointerdown', down, options)
    image.addEventListener('pointermove', move, options)
    image.addEventListener('pointerup', release, options)
    image.addEventListener('pointercancel', release, options)
    image.addEventListener('lostpointercapture', release, options)
    window.addEventListener('keydown', key, { ...options, capture: true })
    window.addEventListener('blur', interrupt, options)
    window.addEventListener('ir-visibility', interrupt, options)
    document.addEventListener('visibilitychange', interrupt, options)
    paint()
    return () => {
      lifetime.abort()
      observer.disconnect()
      stop()
      release()
    }
  }, [source, reduced])
  return frame
}
