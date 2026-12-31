import { memo, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { surfaceAwake } from '../utils/surfaceActivity.ts'
import type { GeminiSkinId, ThemeDecorIntensity } from './geminiSkins'
import { ThemeEmptyScene } from './ThemeEmptyScene'

interface ThemeAtmosphereLayerProps {
  skin: GeminiSkinId
  theme: 'light' | 'dark'
  decor: ThemeDecorIntensity
  windowActive: boolean
  /** True when gallery has assets so background atmosphere automatically yields and centers focus on artwork */
  hasAssets?: boolean
  /** True when user enables a custom image/video/preset wallpaper; ambient backdrops yield so wallpaper stays unobstructed */
  hasCustomBg?: boolean
  suspended?: boolean
  motionOff?: boolean
}

type ParticleKind = 'petal' | 'snow'

interface SakuraParticle {
  kind: ParticleKind
  layer: 0 | 1 | 2
  x: number
  y: number
  vx: number
  vy: number
  size: number
  angle: number
  spin: number
  swayPhase: number
  swaySpeed: number
  swayAmp: number
  flipPhase: number
  flipSpeed: number
  alpha: number
  tint: number
}

interface ObsidianNode {
  x: number
  y: number
  vx: number
  vy: number
  phase: number
  violet: boolean
}

function makeSakuraParticle(kind: ParticleKind, w: number, h: number, randomY: boolean, hasAssets: boolean): SakuraParticle {
  const layerRoll = Math.random()
  const layer: 0 | 1 | 2 = layerRoll < 0.34 ? 0 : layerRoll < 0.82 ? 1 : 2
  const depthScale = layer === 0 ? 0.56 : layer === 1 ? 0.92 : 1.32

  const corridorRoll = Math.random()
  let x = Math.random() * w
  const edgeBias = hasAssets ? 0.88 : 0.62
  if (corridorRoll < edgeBias * 0.5) {
    x = Math.random() * (w * 0.26)
  } else if (corridorRoll < edgeBias) {
    x = w * 0.74 + Math.random() * (w * 0.26)
  }
  const y = randomY ? Math.random() * h : -16 - Math.random() * 64

  if (kind === 'petal') {
    return {
      kind,
      layer,
      x,
      y,
      vx: (-5 - Math.random() * 12) * depthScale,
      vy: (12 + Math.random() * 16) * depthScale,
      size: (5.2 + Math.random() * 3.8) * depthScale,
      angle: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 1.1,
      swayPhase: Math.random() * Math.PI * 2,
      swaySpeed: 0.85 + Math.random() * 0.85,
      swayAmp: (10 + Math.random() * 14) * depthScale,
      flipPhase: Math.random() * Math.PI * 2,
      flipSpeed: 1.0 + Math.random() * 1.2,
      alpha: layer === 0 ? 0.30 : layer === 1 ? 0.64 : 0.78,
      tint: Math.random()
    }
  }

  return {
    kind: 'snow',
    layer,
    x,
    y,
    vx: (-2 + Math.random() * 4.5) * depthScale,
    vy: (8 + Math.random() * 10) * depthScale,
    size: (1.4 + Math.random() * 1.9) * depthScale,
    angle: 0,
    spin: 0,
    swayPhase: Math.random() * Math.PI * 2,
    swaySpeed: 0.4 + Math.random() * 0.5,
    swayAmp: 4 + Math.random() * 6,
    flipPhase: 0,
    flipSpeed: 0,
    alpha: layer === 0 ? 0.26 : layer === 1 ? 0.56 : 0.74,
    tint: Math.random()
  }
}

/**
 * Full-Viewport Borderless Theme Atmosphere & Corner Environment Layer (UI-01.2):
 * - Mellow (Flagship Liquid Aurora Glass): Multi-layered drifting aurora ribbons (day aurora & dark starlit night
 *   aurora), depth-of-field bokeh orbs, and pointer-following soft radial light field (zero React re-renders).
 *   Automatically yields when user enables a custom wallpaper (hasCustomBg=true) so wallpaper is never obscured.
 * - Hanami Sakura: Full-width borderless distant Kyoto mountains & drifting valley mist anchored along the bottom,
 *   moonlight halo in dark night mode, swaying window-edge cherry branches, and 3-depth-plane falling petals & snow.
 * - Neo Obsidian HUD: Calibrated corner reticles, edge telemetry rulers, and lightweight 15fps cursor-reactive nodes.
 * - Noel Hearth: Borderless winter fireside corner seamlessly blended into the bottom-right background (living arched
 *   fireplace, glowing embers, 4-tier Christmas tree with 9 sequential bulbs, ribboned gifts) + top-right pine &
 *   fairy-light garland + drifting winter snow. Interactive on hover in empty gallery; automatically recedes and
 *   becomes click-through when gallery displays user artwork.
 * - Strictly pauses & clears timers on minimize, blur, hidden, reduced-motion, painting, lightbox or zen mode.
 */
export const ThemeAtmosphereLayer = memo(function ThemeAtmosphereLayer({
  skin,
  theme,
  decor,
  windowActive,
  hasAssets = true,
  hasCustomBg = false,
  suspended = false,
  motionOff = false
}: ThemeAtmosphereLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({ x: -999, y: -999, active: false })
  const [hearthHovered, setHearthHovered] = useState(false)
  const [hearthBurstId, setHearthBurstId] = useState(0)
  const lastHearthBurstRef = useRef(0)

  const isMellow = skin === 'mellow'
  const isSakura = skin === 'sakura'
  const isObsidian = skin === 'obsidian'
  const isHearth = skin === 'hearth'
  const showDecor = decor !== 'off' && (isMellow || isSakura || isObsidian || isHearth)

  const handleHearthEnter = useCallback(() => {
    setHearthHovered(true)
    const now = performance.now()
    if (now - lastHearthBurstRef.current > 680) {
      lastHearthBurstRef.current = now
      setHearthBurstId(v => v + 1)
    }
  }, [])

  const handleHearthLeave = useCallback(() => {
    setHearthHovered(false)
  }, [])

  // Local non-reactive pointer tracker for Obsidian node tethers & Mellow soft cursor aurora glow
  useEffect(() => {
    if (!windowActive || (!isObsidian && !isMellow) || decor === 'off' || suspended) return
    let rafId = 0
    let pendingX = -999
    let pendingY = -999
    let active = false

    const flushMellowCursor = () => {
      rafId = 0
      const el = rootRef.current
      if (!el) return
      if (!active) {
        el.style.setProperty('--mellow-cursor-op', '0')
        return
      }
      el.style.setProperty('--mx', `${pendingX.toFixed(0)}px`)
      el.style.setProperty('--my', `${pendingY.toFixed(0)}px`)
      el.style.setProperty('--mellow-cursor-op', hasAssets ? '0.45' : '1')
    }

    const onMove = (e: PointerEvent) => {
      pointerRef.current.x = e.clientX
      pointerRef.current.y = e.clientY
      pointerRef.current.active = true
      if (isMellow && !hasCustomBg && !motionOff) {
        pendingX = e.clientX
        pendingY = e.clientY
        active = true
        if (!rafId) rafId = window.requestAnimationFrame(flushMellowCursor)
      }
    }
    const onLeave = () => {
      pointerRef.current.active = false
      if (isMellow) {
        active = false
        if (!rafId) rafId = window.requestAnimationFrame(flushMellowCursor)
      }
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerleave', onLeave)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerleave', onLeave)
    }
  }, [isObsidian, isMellow, decor, suspended, hasAssets, hasCustomBg, motionOff, windowActive])

  // Particle Canvas (Sakura petals+snow, Obsidian data nodes, Hearth gentle winter snow)
  useEffect(() => {
    const canvas = canvasRef.current
    if ((!isSakura && !isObsidian && !isHearth) || decor === 'off' || suspended || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reducedMotion =
      motionOff ||
      (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)

    let width = Math.max(320, window.innerWidth)
    let height = Math.max(240, window.innerHeight)
    const dpr = Math.min(1.5, window.devicePixelRatio || 1)

    const resize = () => {
      width = Math.max(320, window.innerWidth)
      height = Math.max(240, window.innerHeight)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()

    const assetScale = hasAssets ? 0.56 : 1.0
    const bgScale = hasCustomBg ? 0.68 : 1.0
    const levelMul = decor === 'gentle' ? 0.62 : decor === 'standard' ? 1.0 : 1.5

    const sakuraParticles: SakuraParticle[] = isSakura
      ? [
          ...Array.from({ length: Math.max(4, Math.round(11 * levelMul * assetScale * bgScale)) }, () =>
            makeSakuraParticle('petal', width, height, true, hasAssets)
          ),
          ...Array.from({ length: Math.max(6, Math.round(16 * levelMul * assetScale * bgScale)) }, () =>
            makeSakuraParticle('snow', width, height, true, hasAssets)
          )
        ]
      : isHearth
        ? Array.from({ length: Math.max(6, Math.round(14 * levelMul * assetScale * bgScale)) }, () =>
            makeSakuraParticle('snow', width, height, true, hasAssets)
          )
        : []

    const obsidianNodes: ObsidianNode[] = isObsidian
      ? Array.from({ length: Math.max(8, Math.round(18 * levelMul * assetScale * bgScale)) }, (_, i) => ({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * 9,
          vy: (Math.random() - 0.5) * 9,
          phase: Math.random() * Math.PI * 2,
          violet: i % 3 === 0
        }))
      : []

    const drawParticles = (dt: number) => {
      ctx.clearRect(0, 0, width, height)
      const dark = theme === 'dark' || isHearth
      for (let i = 0; i < sakuraParticles.length; i++) {
        const p = sakuraParticles[i]
        p.swayPhase += dt * p.swaySpeed
        p.flipPhase += dt * p.flipSpeed
        p.angle += dt * p.spin
        p.x += (p.vx + Math.sin(p.swayPhase) * p.swayAmp) * dt
        p.y += p.vy * dt

        if (p.y > height + 24 || p.x < -40 || p.x > width + 40) {
          sakuraParticles[i] = makeSakuraParticle(p.kind, width, height, false, hasAssets)
          continue
        }

        const nx = p.x / width
        const centerAttenuation = hasAssets && nx > 0.22 && nx < 0.78 ? 0.30 : nx > 0.28 && nx < 0.72 ? 0.74 : 1
        const alpha = p.alpha * centerAttenuation

        if (p.kind === 'snow') {
          ctx.save()
          ctx.globalAlpha = alpha * (isHearth ? 0.58 : dark ? 0.84 : 0.78)
          ctx.fillStyle = isHearth ? '#F8EFE0' : dark ? '#EFEAFF' : '#FFFFFF'
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        } else {
          const scaleY = 0.4 + 0.6 * Math.abs(Math.cos(p.flipPhase))
          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(p.angle)
          ctx.scale(1, scaleY)
          ctx.globalAlpha = alpha
          const s = p.size
          const grad = ctx.createLinearGradient(-s, -s, s, s)
          if (dark) {
            grad.addColorStop(0, p.tint > 0.5 ? '#FEE8F1' : '#F8C6DA')
            grad.addColorStop(1, p.tint > 0.5 ? '#E580A5' : '#C96B99')
          } else {
            grad.addColorStop(0, p.tint > 0.5 ? '#FFF5F8' : '#FCD8E2')
            grad.addColorStop(1, p.tint > 0.5 ? '#E88FA7' : '#DC7996')
          }
          ctx.fillStyle = grad
          ctx.beginPath()
          ctx.moveTo(0, s * 0.85)
          ctx.bezierCurveTo(s * 0.92, s * 0.45, s * 0.95, -s * 0.48, s * 0.24, -s * 0.82)
          ctx.lineTo(0, -s * 0.44)
          ctx.lineTo(-s * 0.24, -s * 0.82)
          ctx.bezierCurveTo(-s * 0.95, -s * 0.48, -s * 0.92, s * 0.45, 0, s * 0.85)
          ctx.closePath()
          ctx.fill()
          ctx.restore()
        }
      }
    }

    const drawObsidian = (dt: number) => {
      ctx.clearRect(0, 0, width, height)
      const ptr = pointerRef.current
      const baseAlpha = hasAssets ? 0.20 : 0.46
      const reactRadius = decor === 'rich' ? 170 : 135

      for (let i = 0; i < obsidianNodes.length; i++) {
        const n = obsidianNodes[i]
        n.phase += dt * 1.4
        n.x += n.vx * dt
        n.y += n.vy * dt
        if (n.x < 12 || n.x > width - 12) n.vx *= -1
        if (n.y < 12 || n.y > height - 12) n.vy *= -1

        let boost = 0
        if (ptr.active) {
          const dx = n.x - ptr.x
          const dy = n.y - ptr.y
          const dist = Math.hypot(dx, dy)
          if (dist < reactRadius) {
            boost = 1 - dist / reactRadius
            ctx.save()
            ctx.globalAlpha = boost * (hasAssets ? 0.22 : 0.42)
            ctx.strokeStyle = n.violet ? '#A78BFA' : '#22D3EE'
            ctx.lineWidth = 0.9
            ctx.beginPath()
            ctx.moveTo(n.x, n.y)
            ctx.lineTo(ptr.x, ptr.y)
            ctx.stroke()
            ctx.restore()
          }
        }

        const pulse = 0.65 + 0.35 * Math.sin(n.phase)
        ctx.save()
        ctx.globalAlpha = Math.min(0.85, baseAlpha * pulse + boost * 0.48)
        ctx.fillStyle = n.violet ? '#A78BFA' : '#22D3EE'
        const r = 1.6 + boost * 1.8
        ctx.fillRect(n.x - r, n.y - r, r * 2, r * 2)
        ctx.restore()
      }
    }

    const drawFrame = isObsidian ? drawObsidian : drawParticles
    drawFrame(0)

    let timer = 0
    let lastTs = performance.now()
    const intervalMs = isObsidian ? (decor === 'rich' ? 50 : 66) : isHearth ? 54 : decor === 'rich' ? 33 : 42

    const syncRunning = () => {
      window.clearInterval(timer)
      timer = 0
      const hidden =
        !surfaceAwake() || document.hidden ||
        !windowActive ||
        suspended ||
        reducedMotion ||
        document.documentElement.hasAttribute('data-ir-background')
      canvas.dataset.atmoRunning = hidden ? 'false' : 'true'
      if (hidden) return
      lastTs = performance.now()
      timer = window.setInterval(() => {
        if (document.hidden || document.documentElement.hasAttribute('data-ir-background')) {
          canvas.dataset.atmoRunning = 'false'
          window.clearInterval(timer)
          timer = 0
          return
        }
        const now = performance.now()
        const dt = Math.min(0.08, (now - lastTs) / 1000)
        lastTs = now
        drawFrame(dt)
      }, intervalMs)
    }

    syncRunning()
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', syncRunning)
    window.addEventListener('ir-visibility', syncRunning)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', syncRunning)
      window.removeEventListener('ir-visibility', syncRunning)
    }
  }, [isSakura, isObsidian, isHearth, theme, decor, hasAssets, hasCustomBg, windowActive, suspended, motionOff])

  if (!showDecor || suspended) return null

  const isDark = theme === 'dark'

  return (
    <div
      ref={rootRef}
      className={`gm-theme-atmosphere gm-atmo-${skin} gm-atmo-${decor} ${hasAssets ? 'is-with-assets' : 'is-empty-stage'} ${hasCustomBg ? 'is-custom-bg' : ''} ${isDark ? 'is-dark' : 'is-light'} ${!windowActive || motionOff ? 'is-paused' : ''}`}
      aria-hidden="true"
      data-theme-atmosphere={skin}
      data-skin-decor-layer={decor}
      data-has-custom-bg={hasCustomBg ? 'true' : 'false'}
    >
      {/* === 1. MELLOW FLAGSHIP: LIQUID AURORA RIBBONS, BOKEH ORBS & STARLIT NIGHT AURORA === */}
      {isMellow && !hasCustomBg && (
        <div className="gm-mellow-aurora-field" data-mellow-aurora={isDark ? 'starlit' : 'daylight'}>
          <div className="gm-mellow-ribbon gm-mellow-ribbon-a" />
          <div className="gm-mellow-ribbon gm-mellow-ribbon-b" />
          {decor !== 'gentle' && <div className="gm-mellow-ribbon gm-mellow-ribbon-c" />}
          <div className="gm-mellow-cursor-glow" />
          {/* Depth-of-field optical bokeh orbs */}
          <span className="gm-mellow-bokeh gm-bk-1" />
          <span className="gm-mellow-bokeh gm-bk-2" />
          <span className="gm-mellow-bokeh gm-bk-3" />
          {decor !== 'gentle' && (
            <>
              <span className="gm-mellow-bokeh gm-bk-4" />
              <span className="gm-mellow-bokeh gm-bk-5" />
            </>
          )}
          {/* Dark-mode exclusive starlit aurora dust */}
          {isDark && (
            <div className="gm-mellow-starfield">
              <span className="gm-mstar gm-ms-1" />
              <span className="gm-mstar gm-ms-2" />
              <span className="gm-mstar gm-ms-3" />
              <span className="gm-mstar gm-ms-4" />
              <span className="gm-mstar gm-ms-5" />
              <span className="gm-mstar gm-ms-6" />
              <span className="gm-mstar gm-ms-7" />
              <span className="gm-mstar gm-ms-8" />
            </div>
          )}
        </div>
      )}

      {/* === 2. HANAMI SAKURA: BORDERLESS BOTTOM MOUNTAINS/MIST + EDGE BRANCHES + 3-DEPTH PETALS/SNOW === */}
      {isSakura && (
        <>
          {/* Full-width seamless Kyoto distant mountains & drifting mist along bottom edge (yields to custom bg) */}
          {!hasCustomBg && (
            <div className="gm-sakura-horizon-backdrop" data-sakura-horizon="true">
              {isDark && <div className="gm-sakura-night-moon" />}
              <svg
                className="gm-sakura-mountains-svg"
                viewBox="0 0 1440 260"
                preserveAspectRatio="none"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  <linearGradient id="sakMtFar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={isDark ? '#2B2242' : '#EFD7E0'} stopOpacity={isDark ? '0.46' : '0.42'} />
                    <stop offset="100%" stopColor={isDark ? '#141022' : '#F6ECEE'} stopOpacity="0.06" />
                  </linearGradient>
                  <linearGradient id="sakMtMid" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={isDark ? '#221A36' : '#E7C8D4'} stopOpacity={isDark ? '0.58' : '0.46'} />
                    <stop offset="100%" stopColor={isDark ? '#120E1D' : '#F3E5EA'} stopOpacity="0.12" />
                  </linearGradient>
                  <linearGradient id="sakMtNear" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={isDark ? '#1A1429' : '#DFBBCB'} stopOpacity={isDark ? '0.68' : '0.38'} />
                    <stop offset="100%" stopColor={isDark ? '#100C1A' : '#EFE0E6'} stopOpacity="0.24" />
                  </linearGradient>
                  <linearGradient id="sakValleyMist" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor={isDark ? '#58447A' : '#FFFFFF'} stopOpacity="0" />
                    <stop offset="50%" stopColor={isDark ? '#695190' : '#FFFFFF'} stopOpacity={isDark ? '0.26' : '0.66'} />
                    <stop offset="100%" stopColor={isDark ? '#58447A' : '#FFFFFF'} stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d="M0 156 Q220 72 480 128 T980 104 T1440 142 V260 H0 Z" fill="url(#sakMtFar)" />
                <path d="M0 194 Q280 118 590 164 T1120 144 T1440 176 V260 H0 Z" fill="url(#sakMtMid)" />
                <ellipse cx="460" cy="186" rx="380" ry="26" fill="url(#sakValleyMist)" className="gm-sak-mist gm-sak-mist-a" />
                <ellipse cx="1020" cy="202" rx="410" ry="24" fill="url(#sakValleyMist)" className="gm-sak-mist gm-sak-mist-b" />
                <path d="M0 222 Q360 174 740 206 T1440 198 V260 H0 Z" fill="url(#sakMtNear)" />
              </svg>
            </div>
          )}

          {/* Top-right & bottom-left natural edge cherry branches */}
          <svg
            className="gm-sakura-branch gm-sakura-branch-tr"
            viewBox="0 0 280 185"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M282 6 C244 22 214 42 180 56 C148 69 120 72 86 88" stroke="var(--gm-sakura-bark)" strokeWidth="2.9" strokeLinecap="round" />
            <path d="M222 36 C204 58 192 76 168 96" stroke="var(--gm-sakura-bark)" strokeWidth="1.7" strokeLinecap="round" />
            <path d="M162 61 C148 45 136 37 116 32" stroke="var(--gm-sakura-bark)" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M272 13 C240 29 214 47 182 59" stroke="var(--gm-sakura-gold)" strokeWidth="0.7" strokeOpacity="0.58" />
            {[
              { x: 178, y: 54, s: 1.08, r: -14 },
              { x: 134, y: 71, s: 0.90, r: 22 },
              { x: 170, y: 92, s: 0.80, r: -30 },
              { x: 216, y: 36, s: 0.96, r: 10 },
              { x: 118, y: 34, s: 0.68, r: -18 },
              { x: 92, y: 85, s: 0.64, r: 35 }
            ].map((b, idx) => (
              <g key={idx} transform={`translate(${b.x} ${b.y}) rotate(${b.r}) scale(${b.s})`} className="gm-sakura-blossom">
                {[0, 72, 144, 216, 288].map(deg => (
                  <path
                    key={deg}
                    transform={`rotate(${deg})`}
                    d="M0 -1 C3 -4 5 -9 2 -13 L0 -10.5 L-2 -13 C-5 -9 -3 -4 0 -1 Z"
                    fill="var(--gm-sakura-blossom)"
                    fillOpacity="0.90"
                    stroke="var(--gm-sakura-blossom-edge)"
                    strokeWidth="0.45"
                  />
                ))}
                <circle cx="0" cy="0" r="2.2" fill="var(--gm-sakura-gold)" />
              </g>
            ))}
          </svg>

          <svg
            className="gm-sakura-branch gm-sakura-branch-bl"
            viewBox="0 0 220 150"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M-4 142 C30 124 58 106 88 97 C112 90 132 90 156 76" stroke="var(--gm-sakura-bark)" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M62 108 C72 88 84 74 102 61" stroke="var(--gm-sakura-bark)" strokeWidth="1.4" strokeLinecap="round" />
            {[
              { x: 90, y: 96, s: 0.88, r: 18 },
              { x: 148, y: 78, s: 0.72, r: -24 },
              { x: 100, y: 63, s: 0.76, r: 8 }
            ].map((b, idx) => (
              <g key={idx} transform={`translate(${b.x} ${b.y}) rotate(${b.r}) scale(${b.s})`}>
                {[0, 72, 144, 216, 288].map(deg => (
                  <path
                    key={deg}
                    transform={`rotate(${deg})`}
                    d="M0 -1 C3 -4 5 -9 2 -13 L0 -10.5 L-2 -13 C-5 -9 -3 -4 0 -1 Z"
                    fill="var(--gm-sakura-blossom)"
                    fillOpacity="0.84"
                    stroke="var(--gm-sakura-blossom-edge)"
                    strokeWidth="0.45"
                  />
                ))}
                <circle cx="0" cy="0" r="2" fill="var(--gm-sakura-gold)" />
              </g>
            ))}
          </svg>

          <canvas ref={canvasRef} className="gm-sakura-particle-canvas" />
        </>
      )}

      {/* === 3. NEO OBSIDIAN HUD: CALIBRATED CORNER RETICLES + PROXIMITY DATA NODES === */}
      {isObsidian && (
        <>
          <div className="gm-obsidian-frame-hud">
            <span className="gm-obs-corner gm-obs-tl" />
            <span className="gm-obs-corner gm-obs-tr" />
            <span className="gm-obs-corner gm-obs-bl" />
            <span className="gm-obs-corner gm-obs-br" />
            {(decor === 'standard' || decor === 'rich') && (
              <>
                <span className="gm-obs-ruler gm-obs-ruler-l" />
                <span className="gm-obs-ruler gm-obs-ruler-r" />
              </>
            )}
          </div>
          <canvas ref={canvasRef} className="gm-sakura-particle-canvas" />
        </>
      )}

      {/* === 4. NOEL HEARTH: BORDERLESS FIRESIDE CORNER + TOP PINE GARLAND + FALLING WINTER SNOW === */}
      {isHearth && (
        <>
          {!hasCustomBg && <div className="gm-hearth-room-glow" />}

          {/* Top-right pine bough & fairy string light garland integrated into window corner */}
          <svg
            className="gm-hearth-top-garland"
            viewBox="0 0 260 96"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M264 6 C214 14 176 28 134 26 C98 24 68 14 34 2" stroke="#1E4631" strokeWidth="7" strokeLinecap="round" />
            <path d="M262 8 C214 16 176 30 134 27 C98 25 68 15 36 4" stroke="#31684A" strokeWidth="2.1" strokeLinecap="round" />
            <path d="M254 14 Q212 36 168 24 Q124 38 78 16" stroke="rgba(222,182,110,0.42)" strokeWidth="1" fill="none" />
            {[
              { x: 224, y: 26, c: '#FFE08A', k: 1 },
              { x: 186, y: 27, c: '#DC4842', k: 2 },
              { x: 146, y: 31, c: '#FFE499', k: 3 },
              { x: 106, y: 24, c: '#F5BA54', k: 1 }
            ].map(b => (
              <circle key={b.x} cx={b.x} cy={b.y} r="2.7" fill={b.c} className={`gm-h-mantel-bulb gm-h-mb-${b.k}`} />
            ))}
          </svg>

          {/* Bottom-right borderless living Fireplace + Christmas Tree + Gifts corner vignette (zero box frame!) */}
          <div
            className={`gm-hearth-corner-vignette ${hearthHovered ? 'is-hovered' : ''} ${hasAssets ? 'is-receded' : ''} ${hasCustomBg ? 'is-custom-bg' : ''}`}
            data-hearth-corner-scene="true"
            data-hovered={hearthHovered ? 'true' : 'false'}
            onPointerEnter={!hasAssets ? handleHearthEnter : undefined}
            onPointerLeave={!hasAssets ? handleHearthLeave : undefined}
          >
            <svg className="gm-hearth-corner-svg" viewBox="0 0 430 226" fill="none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <radialGradient id="hcFireGlow" cx="38%" cy="76%" r="58%">
                  <stop offset="0%" stopColor="#FF9E3D" stopOpacity="0.46" />
                  <stop offset="48%" stopColor="#D66D24" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#0C1410" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="hcWalnut" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#72462A" />
                  <stop offset="50%" stopColor="#4F2D19" />
                  <stop offset="100%" stopColor="#301A0D" />
                </linearGradient>
                <linearGradient id="hcBrass" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#F8DC98" />
                  <stop offset="50%" stopColor="#D09E52" />
                  <stop offset="100%" stopColor="#8C6126" />
                </linearGradient>
                <linearGradient id="hcStone" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2B3630" stopOpacity="0.92" />
                  <stop offset="100%" stopColor="#161E1A" stopOpacity="0.95" />
                </linearGradient>
                <linearGradient id="hcFireOut" x1="0.5" y1="1" x2="0.5" y2="0">
                  <stop offset="0%" stopColor="#C44114" />
                  <stop offset="52%" stopColor="#EE8229" />
                  <stop offset="100%" stopColor="#FBC964" />
                </linearGradient>
                <linearGradient id="hcFireCore" x1="0.5" y1="1" x2="0.5" y2="0">
                  <stop offset="0%" stopColor="#F8B042" />
                  <stop offset="65%" stopColor="#FFE49E" />
                  <stop offset="100%" stopColor="#FFF9E3" />
                </linearGradient>
                <linearGradient id="hcPine" x1="0.5" y1="0" x2="0.5" y2="1">
                  <stop offset="0%" stopColor="#31664A" />
                  <stop offset="55%" stopColor="#1E4430" />
                  <stop offset="100%" stopColor="#10291D" />
                </linearGradient>
                <linearGradient id="hcFloorFade" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="#F2983D" stopOpacity="0" />
                  <stop offset="42%" stopColor="#F2983D" stopOpacity="0.28" />
                  <stop offset="85%" stopColor="#D48436" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="#0C1410" stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* Soft seamless ambient firelight wash (no rectangle frame) */}
              <ellipse cx="184" cy="176" rx="190" ry="102" fill="url(#hcFireGlow)" className="gm-h-ambient-wash" />
              <ellipse cx="215" cy="212" rx="190" ry="12" fill="url(#hcFloorFade)" className="gm-h-floor-glow" />

              {/* === BORDERLESS STONE & WALNUT FIREPLACE === */}
              <g className="gm-h-fireplace">
                <rect x="66" y="88" width="176" height="122" rx="4" fill="url(#hcStone)" stroke="rgba(217,176,108,0.24)" strokeWidth="0.9" />
                <path d="M70 116 H94 M214 116 H238 M70 148 H92 M216 148 H238 M70 178 H92 M216 178 H238" stroke="rgba(8,12,10,0.48)" strokeWidth="1.1" />
                {/* Walnut Mantel */}
                <rect x="54" y="76" width="200" height="13" rx="3" fill="url(#hcWalnut)" stroke="url(#hcBrass)" strokeWidth="0.85" />
                <line x1="58" y1="78.2" x2="250" y2="78.2" stroke="rgba(255,235,192,0.36)" strokeWidth="0.9" />
                {/* Pine mantel garland */}
                <path d="M64 89 Q96 100 128 89 Q154 100 182 89 Q212 100 242 89" stroke="#214B34" strokeWidth="5.4" strokeLinecap="round" fill="none" />
                <path d="M64 89 Q96 98 128 89 Q154 98 182 89 Q212 98 242 89" stroke="#377352" strokeWidth="1.6" strokeLinecap="round" fill="none" />
                {[82, 112, 144, 176, 208, 232].map((x, idx) => (
                  <circle key={x} cx={x} cy={idx % 2 === 0 ? 94 : 91} r="2.3" fill={idx % 2 === 0 ? '#FFE08A' : '#DC4842'} className={`gm-h-mantel-bulb gm-h-mb-${(idx % 3) + 1}`} />
                ))}
                {/* Mantel candlesticks */}
                <rect x="74" y="59" width="5" height="17" rx="1" fill="#EFE4D0" />
                <ellipse cx="76.5" cy="54.8" rx="2.1" ry="3.7" fill="#FFD166" className="gm-hearth-candle-flame" />
                <rect x="71" y="74" width="11" height="2.4" rx="1" fill="url(#hcBrass)" />

                <rect x="226" y="61" width="4.6" height="15" rx="1" fill="#EFE4D0" />
                <ellipse cx="228.3" cy="56.8" rx="1.9" ry="3.4" fill="#FFD166" className="gm-hearth-candle-flame gm-hearth-candle-flame-b" />
                <rect x="223.2" y="74" width="10.2" height="2.4" rx="1" fill="url(#hcBrass)" />

                {/* Arched firebox */}
                <path d="M100 210 V142 C100 116 122 105 154 105 C186 105 208 116 208 142 V210 Z" fill="#080A09" stroke="url(#hcBrass)" strokeWidth="2.5" />
                <ellipse cx="154" cy="202" rx="40" ry="7.5" fill="#BD3C12" opacity="0.78" className="gm-h-embers" />
                <rect x="118" y="190" width="60" height="8.5" rx="4" transform="rotate(11 148 194)" fill="#3F2312" stroke="#62381E" strokeWidth="0.8" />
                <rect x="128" y="190" width="60" height="8.5" rx="4" transform="rotate(-13 158 194)" fill="#4D2B17" stroke="#754527" strokeWidth="0.8" />

                {/* Living multi-layer flames */}
                <g className="gm-h-flame-cluster">
                  <path className="gm-flame-outer" d="M154 126 C168 144 183 160 180 182 C177 198 166 201 154 201 C141 201 130 197 128 180 C126 162 141 144 154 126 Z" fill="url(#hcFireOut)" />
                  <path className="gm-flame-side-l" d="M134 150 C142 162 146 174 144 188 C142 197 134 199 128 194 C122 187 124 168 134 150 Z" fill="#E86E1E" opacity="0.9" />
                  <path className="gm-flame-side-r" d="M174 148 C184 162 187 176 182 190 C178 197 170 199 166 192 C162 181 167 164 174 148 Z" fill="#F08328" opacity="0.88" />
                  <path className="gm-flame-core" d="M154 146 C162 159 170 171 168 186 C166 196 160 199 154 199 C148 199 142 195 141 186 C140 173 147 159 154 146 Z" fill="url(#hcFireCore)" />
                  <circle cx="144" cy="144" r="1.8" fill="#FFE8A8" className="gm-spark gm-spark-1" />
                  <circle cx="164" cy="150" r="1.5" fill="#FFCA69" className="gm-spark gm-spark-2" />
                  <circle cx="154" cy="136" r="1.7" fill="#FFF3C9" className="gm-spark gm-spark-3" />
                  {hearthBurstId > 0 && (
                    <g key={hearthBurstId} className="gm-h-hover-sparks">
                      <circle cx="148" cy="152" r="2" fill="#FFF2BF" className="gm-hs gm-hs-1" />
                      <circle cx="161" cy="156" r="1.6" fill="#FFD06E" className="gm-hs gm-hs-2" />
                      <circle cx="138" cy="158" r="1.5" fill="#FFE599" className="gm-hs gm-hs-3" />
                      <circle cx="168" cy="156" r="1.8" fill="#FFF6D6" className="gm-hs gm-hs-4" />
                    </g>
                  )}
                </g>
                <path d="M108 205 H200 M122 196 V210 M138 196 V210 M154 196 V210 M170 196 V210 M186 196 V210" stroke="#A67838" strokeWidth="1.8" strokeLinecap="round" opacity="0.88" />
              </g>

              {/* === FOUR-TIER CHRISTMAS SPRUCE TREE (SEQUENTIAL LIGHTS ON HOVER) === */}
              <g className="gm-h-tree">
                <rect x="326" y="184" width="14" height="26" rx="2" fill="#4B2B17" />
                <path d="M333 116 L274 188 H392 Z" fill="url(#hcPine)" stroke="rgba(218,176,108,0.18)" strokeWidth="0.9" />
                <path d="M333 84 L284 148 H382 Z" fill="url(#hcPine)" stroke="rgba(218,176,108,0.20)" strokeWidth="0.9" />
                <path d="M333 54 L294 110 H372 Z" fill="url(#hcPine)" stroke="rgba(218,176,108,0.22)" strokeWidth="0.9" />
                <path d="M333 28 L306 74 H360 Z" fill="url(#hcPine)" stroke="rgba(218,176,108,0.26)" strokeWidth="0.9" />
                <path d="M313 64 Q333 73 353 64 M303 100 Q333 111 363 100 M292 138 Q333 151 374 138 M282 176 Q333 190 384 176" stroke="rgba(240,200,122,0.48)" strokeWidth="1.4" fill="none" strokeLinecap="round" />
                <path
                  className="gm-h-star"
                  d="M333 8 L336.8 17.2 L346.6 17.8 L339 23.8 L341.5 33.2 L333 27.8 L324.5 33.2 L327 23.8 L319.4 17.8 L329.2 17.2 Z"
                  fill="#F9D67F"
                />
                {[
                  { cx: 296, cy: 176, c: '#FFE08A', step: 1 },
                  { cx: 326, cy: 180, c: '#E5534B', step: 2 },
                  { cx: 364, cy: 174, c: '#FFD97A', step: 3 },
                  { cx: 304, cy: 138, c: '#E5534B', step: 4 },
                  { cx: 340, cy: 142, c: '#FFE499', step: 5 },
                  { cx: 358, cy: 130, c: '#F5BA54', step: 6 },
                  { cx: 316, cy: 100, c: '#FFE08A', step: 7 },
                  { cx: 348, cy: 94, c: '#E5534B', step: 8 },
                  { cx: 332, cy: 60, c: '#FFF0B8', step: 9 }
                ].map(b => (
                  <circle
                    key={b.step}
                    cx={b.cx}
                    cy={b.cy}
                    r="3.2"
                    fill={b.c}
                    className={`gm-h-tree-bulb gm-h-tb-${b.step}`}
                    style={{ '--step': b.step } as CSSProperties}
                  />
                ))}
              </g>

              {/* === GIFT BOXES (GENTLE WIGGLE ON HOVER) === */}
              <g className="gm-h-gift gm-h-gift-l">
                <rect x="24" y="182" width="38" height="28" rx="3" fill="#822428" stroke="rgba(244,205,134,0.48)" strokeWidth="1" />
                <rect x="21" y="177" width="44" height="7" rx="2" fill="#9A2D32" stroke="rgba(244,205,134,0.5)" strokeWidth="0.9" />
                <rect x="40" y="177" width="6" height="33" fill="#E7BA66" />
                <rect x="24" y="193" width="38" height="4.8" fill="#E7BA66" opacity="0.9" />
                <path d="M43 177 C36 168 28 172 36 177 M43 177 C50 168 58 172 50 177" stroke="#F4D285" strokeWidth="2" strokeLinecap="round" fill="none" />
              </g>

              <g className="gm-h-gift gm-h-gift-c">
                <rect x="258" y="186" width="36" height="24" rx="2.5" fill="#1F5038" stroke="rgba(238,200,130,0.48)" strokeWidth="1" />
                <rect x="273" y="186" width="5.8" height="24" fill="#ECC77B" />
                <rect x="258" y="196" width="36" height="4.2" fill="#ECC77B" opacity="0.92" />
                <path d="M276 186 C270 178 263 181 271 186 M276 186 C282 178 289 181 281 186" stroke="#F8DC98" strokeWidth="1.9" strokeLinecap="round" fill="none" />
              </g>

              <g className="gm-h-gift gm-h-gift-r">
                <rect x="366" y="189" width="28" height="21" rx="2.5" fill="#BD7E36" stroke="rgba(255,230,178,0.54)" strokeWidth="0.9" />
                <rect x="377.5" y="189" width="4.8" height="21" fill="#9E272C" />
                <path d="M380 189 C375 182 369 185 376 189 M380 189 C385 182 391 185 384 189" stroke="#CC3C42" strokeWidth="1.8" strokeLinecap="round" fill="none" />
              </g>
            </svg>
          </div>

          <canvas ref={canvasRef} className="gm-sakura-particle-canvas" />
        </>
      )}
    </div>
  )
})

/** Borderless theme-integrated centerpiece & IR Logo delegator */
export const ThemeEmptyStateOrnament = memo(function ThemeEmptyStateOrnament({
  skin,
  theme = 'light',
  decor,
  paused = false
}: {
  skin: GeminiSkinId
  theme?: 'light' | 'dark'
  decor: ThemeDecorIntensity
  paused?: boolean
}) {
  return <ThemeEmptyScene skin={skin} theme={theme} decor={decor} paused={paused} />
})
