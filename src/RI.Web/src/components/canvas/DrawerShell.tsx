import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { DRAWER_TRAVEL_MS } from '../../utils/drawerInteraction'

export function DrawerShell({ side, open, overlay = false, children }: {
  side: 'left' | 'right'
  open: boolean
  overlay?: boolean
  children: ReactNode
}) {
  const shell = useRef<HTMLDivElement>(null)
  const previous = useRef(open)
  useLayoutEffect(() => {
    const element = shell.current
    const changed = previous.current !== open
    previous.current = open
    if (!changed || !element || document.documentElement.dataset.motionOff === 'true' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    element.classList.add('is-travelling')
    // CSS travel starts after the commit. Restore glass on the actual last frame.
    const panel = element.querySelector(':scope > .cs-sidebar, :scope > .cs-inspector')
    const stop = () => {
      element.classList.remove('is-travelling')
      element.removeEventListener('transitionend', onEnd)
      window.clearTimeout(timer)
    }
    const onEnd = (e: TransitionEvent) => {
      if (e.target === panel && e.propertyName === 'transform') stop()
    }
    element.addEventListener('transitionend', onEnd)
    // Covers suppressed transitions and cancelled animations without a replacement.
    const timer = window.setTimeout(stop, DRAWER_TRAVEL_MS * 2)
    return stop
  }, [open])

  const mode = side === 'right' ? (overlay ? ' overlay' : ' docked') : ''
  return <div ref={shell} className={'cs-drawer-shell ' + side + mode + (open ? ' open' : '')} inert={!open}>
    {children}
  </div>
}
