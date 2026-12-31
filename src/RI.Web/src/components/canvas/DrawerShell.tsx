import { drawerGate, guardFirstReveal } from '../../utils/drawerGate'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { DRAWER_TRAVEL_EASE, DRAWER_TRAVEL_MS } from '../../utils/drawerInteraction'

export function DrawerShell({ side, open, overlay = false, deferFirstDock = false, children }: {
  side: 'left' | 'right'
  open: boolean
  overlay?: boolean
  deferFirstDock?: boolean
  children: ReactNode
}) {
  const shell = useRef<HTMLDivElement>(null)
  const previous = useRef(open)
  const dockedOnce = useRef(open && !overlay)
  useLayoutEffect(() => {
    const element = shell.current
    const changed = previous.current !== open
    previous.current = open
    if (!changed || !element || document.documentElement.dataset.motionOff === 'true' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Hold the gallery footprint until the first large-grid slide finishes.
    // Otherwise WebView2 invalidates all gallery textures on the first frame
    // even though the actual destination grid has not been committed yet.
    const hold=deferFirstDock && side==='right' && !overlay && open && !dockedOnce.current
    if(hold)element.dataset.initialDock='true'
    const finishTravel=drawerGate.begin()
    element.classList.add('is-travelling')
    // CSS travel starts after the commit. Restore glass on the actual last frame.
    const panel = element.querySelector(':scope > .cs-sidebar, :scope > .cs-inspector')
    // On a cold dock, present content on the very first paint. Starting
    // completely offscreen leaves nothing to see if the GPU misses a frame.
    const reveal=hold && panel ? panel.animate([
      { transform:'translate3d(18px,0,0)',opacity:.94 },
      { transform:'translate3d(0,0,0)',opacity:1 }
    ],{duration:DRAWER_TRAVEL_MS,easing:DRAWER_TRAVEL_EASE}) : null
    const stopGuard=reveal ? guardFirstReveal(()=>performance.now(),tick=>{
      const id=window.requestAnimationFrame(tick)
      return ()=>window.cancelAnimationFrame(id)
    },()=>{
      if(reveal.playState!=='running')return false
      reveal.finish()
      performance.clearMarks('ir.drawer.travel.shortened')
      performance.mark('ir.drawer.travel.shortened')
      return true
    }) : undefined
    const stop = () => {
      stopGuard?.()
      if(reveal){
        reveal.onfinish=null
        reveal.cancel()
      }
      if(hold){
        delete element.dataset.initialDock
        if(element.classList.contains('open'))dockedOnce.current=true
      }
      element.classList.remove('is-travelling')
      finishTravel()
      element.removeEventListener('transitionend', onEnd)
      window.clearTimeout(timer)
    }
    const onEnd = (e: TransitionEvent) => {
      if (e.target === panel && e.propertyName === 'transform') stop()
    }
    if(reveal)reveal.onfinish=stop
    else element.addEventListener('transitionend', onEnd)
    // Covers suppressed transitions and cancelled animations without a replacement.
    const timer = window.setTimeout(stop, DRAWER_TRAVEL_MS * 2)
    return stop
  }, [open, overlay, side, deferFirstDock])

  const mode = side === 'right' ? (overlay ? ' overlay' : ' docked') : ''
  return <div ref={shell} className={'cs-drawer-shell ' + side + mode + (open ? ' open' : '')} inert={!open}>
    {children}
  </div>
}
