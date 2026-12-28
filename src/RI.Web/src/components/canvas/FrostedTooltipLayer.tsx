import { useLayoutEffect, useRef, useState } from 'react'
import { useInterfaceLanguage } from '../../utils/uiLanguage'

type TipState = {
  text: string
  shortcut?: string
  anchorRect: { left: number; top: number; right: number; bottom: number; width: number; height: number }
}

function splitTipShortcut(raw: string): { text: string; shortcut?: string } {
  if (raw.includes('\n')) return { text: raw }
  // Support "文案 · H" or "文案 (Ctrl+K)" formatting
  const dotMatch = raw.match(/^(.*?)\s*·\s*([A-Za-z0-9+\[\]\\←→/]+)$/)
  if (dotMatch) return { text: dotMatch[1].trim(), shortcut: dotMatch[2].trim() }
  const parenMatch = raw.match(/^(.*?)\s*\(([A-Za-z0-9+\[\]\\←→/]+)\)$/)
  if (parenMatch) return { text: parenMatch[1].trim(), shortcut: parenMatch[2].trim() }
  return { text: raw }
}

/**
 * Global ultra-fast frosted-glass Tooltip layer (150ms hover delay) with viewport edge clamping.
 * Suppress the native tooltip only while hovering. React keeps ownership of the latest label.
 */
export function FrostedTooltipLayer() {
  const language = useInterfaceLanguage()
  const [tip, setTip] = useState<TipState | null>(null)
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false })
  const tipRef = useRef<HTMLDivElement>(null)
  const timerRef = useRef<number | null>(null)
  const activeElRef = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    let hiddenTitle: { element: HTMLElement; text: string } | undefined
    const restoreTitle = () => {
      // React can update or remove this title when the language, skin or tool changes.
      if (hiddenTitle?.element.getAttribute('title') === '') {
        hiddenTitle.element.setAttribute('title', hiddenTitle.text)
      }
      hiddenTitle = undefined
    }
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }

    const hide = () => {
      clearTimer()
      activeElRef.current = null
      setTip(null)
    }

    const showFor = (el: HTMLElement, rawText: string) => {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      const { text, shortcut } = splitTipShortcut(rawText)
      setCoords(prev => ({ ...prev, ready: false }))
      setTip({
        text,
        shortcut,
        anchorRect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height
        }
      })
    }

    const onPointerOver = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      const host = target.closest<HTMLElement>('[data-tip],[title]')
      if (!host || (host.closest('.cs-vms-window-controls') && !host.hasAttribute('data-tip'))) {
        if (activeElRef.current) hide()
        return
      }
      if (host === activeElRef.current) return
      if (hiddenTitle?.element !== host) restoreTitle()
      const title = host.getAttribute('title')
      if (title) {
        hiddenTitle = { element: host, text: title }
        host.setAttribute('title', '')
      }
      const raw = (host.getAttribute('data-tip') ?? hiddenTitle?.text)?.trim()
      if (!raw) {
        hide()
        return
      }

      clearTimer()
      activeElRef.current = host
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        if (activeElRef.current === host && document.contains(host)) {
          showFor(host, raw)
        }
      }, 150)
    }

    const onPointerOut = (e: PointerEvent) => {
      const related = e.relatedTarget as HTMLElement | null
      if (hiddenTitle && (!related || !hiddenTitle.element.contains(related))) restoreTitle()
      if (activeElRef.current && (!related || !activeElRef.current.contains(related))) {
        hide()
      }
    }

    setTip(null)
    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    window.addEventListener('pointerdown', hide, true)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('keydown', hide, true)
    window.addEventListener('blur', hide)

    return () => {
      restoreTitle()
      activeElRef.current = null
      clearTimer()
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      window.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('keydown', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [language])

  // Measure actual tooltip box and clamp strictly inside viewport (never clipped at right/left/top/bottom edges)
  useLayoutEffect(() => {
    const el = tipRef.current
    if (!tip || !el) return
    const pad = 10
    const gap = 8
    const box = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const a = tip.anchorRect

    // Default horizontally centered on anchor; automatically shifts inward so neither side overflows
    let left = a.left + a.width * 0.5 - box.width * 0.5
    left = Math.max(pad, Math.min(vw - box.width - pad, left))

    // Prefer above anchor; flip below if insufficient space at top
    let top = a.top - box.height - gap
    if (top < pad) {
      top = Math.min(vh - box.height - pad, a.bottom + gap)
    }
    top = Math.max(pad, top)

    setCoords({ left: Math.round(left), top: Math.round(top), ready: true })
  }, [tip])

  if (!tip) return null

  return (
    <div
      ref={tipRef}
      className={`cs-frosted-tooltip cs-tip-clamped ${tip.text.includes('\n') ? 'multiline' : ''}`}
      style={{
        left: coords.left,
        top: coords.top,
        visibility: coords.ready ? 'visible' : 'hidden'
      }}
      role="tooltip"
    >
      <span className="cs-tip-text">{tip.text}</span>
      {tip.shortcut && <kbd className="cs-tip-kbd">{tip.shortcut}</kbd>}
    </div>
  )
}
