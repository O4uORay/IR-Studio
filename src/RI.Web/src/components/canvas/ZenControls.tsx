import { useEffect, useState } from 'react'
import { Minimize2 } from 'lucide-react'
import { tr as ui } from '../../utils/uiLanguage.ts'

export function ZenControls({ onExit, onDrag }: { onExit: () => void; onDrag: () => Promise<unknown> }) {
  const [intro, setIntro] = useState(true)
  const [nearTop, setNearTop] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setIntro(false), 2000)
    let active = false
    const move = (event: PointerEvent) => {
      if (event.buttons) return
      const next = event.clientY <= (active ? 64 : 20)
      if (next === active) return
      active = next
      setNearTop(next)
    }
    const leave = () => { active = false; setNearTop(false) }
    window.addEventListener('pointermove', move)
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [])
  return <>
    <div className="cs-zen-drag" aria-hidden="true" onMouseDown={event => {
      if (event.button === 0) void onDrag().catch(() => {})
    }}/>
    <button type="button" className={'cs-zen-pill' + (intro || nearTop ? ' visible' : '')}
      aria-label={ui("退出禅模式")} tabIndex={intro || nearTop ? 0 : -1} aria-hidden={!intro && !nearTop} onClick={onExit}>
      <Minimize2 size={14}/>{intro ? ui("禅模式 · 按 Tab 或 Esc 退出") : ui("退出禅模式")}
    </button>
  </>
}
