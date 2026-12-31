import { useSurfaceAwake } from '../hooks/useSurfaceAwake.ts'
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { BrandMark06 } from './BrandMark06'
import type { GeminiSkinId, ThemeDecorIntensity } from './geminiSkins'

interface ThemeEmptySceneProps {
  skin: GeminiSkinId
  theme: 'light' | 'dark'
  decor: ThemeDecorIntensity
  paused?: boolean
}

/**
 * Borderless Theme-Integrated Centerpiece & Interactive IR Logo Stage (UI-01.2):
 * Completely eliminates rectangular illustration boxes; seamlessly blends brand Logo & theme accents into the canvas:
 * - Mellow (Flagship Liquid Aurora Glass): Semi-transparent optical glass badge with prismatic flowing edge light,
 *   pointer-tracked smooth 3D parallax tilt (rAF damped, zero React re-renders), gentle floating idle breath,
 *   and throttled water ripple + floating glass beads on hover.
 * - Neo Obsidian HUD: Fuses the holographic multi-layer mechanical energy core directly around the central IR Logo,
 *   with laser circuit conduits seamlessly fading out into the background dot-matrix grid. Hover charges core,
 *   expands/spins rings, fires laser pulses & energy ripple.
 * - Hanami Sakura: Preserves beloved Sakura IR Logo hover + borderless delicate blooming sakura blossom & flowing
 *   gold-leaf ribbons below (petals bloom/unfurl, gold shimmer waves, throttled 6-petal drift on hover).
 * - Noel Hearth: Brushed-brass medallion IR Logo with warm hearth reflection + subtle brass star hairline below
 *   (while the fireplace, Christmas tree & gifts live seamlessly in the window corner without blocking content).
 * - Classic: Clean original IR Logo badge.
 */
export const ThemeEmptyScene = memo(function ThemeEmptyScene({
  skin,
  theme,
  decor,
  paused = false
}: ThemeEmptySceneProps) {
  const awake = useSurfaceAwake()
  const [hovered, setHovered] = useState(false)
  const [burstId, setBurstId] = useState(0)
  const lastBurstRef = useRef(0)
  const stageRef = useRef<HTMLDivElement>(null)
  const tiltElRef = useRef<HTMLDivElement>(null)
  const tiltTargetRef = useRef({ rx: 0, ry: 0, gx: 50, gy: 50 })
  const tiltCurRef = useRef({ rx: 0, ry: 0, gx: 50, gy: 50 })
  const rafRef = useRef(0)

  const triggerBurst = useCallback(() => {
    const now = performance.now()
    if (now - lastBurstRef.current > 680) {
      lastBurstRef.current = now
      setBurstId(v => v + 1)
    }
  }, [])

  const scheduleTilt = useCallback(() => {
    if (!awake || rafRef.current) return
    const step = () => {
      rafRef.current = 0
      const el = tiltElRef.current
      if (!el) return
      const cur = tiltCurRef.current
      const tgt = tiltTargetRef.current
      cur.rx += (tgt.rx - cur.rx) * 0.16
      cur.ry += (tgt.ry - cur.ry) * 0.16
      cur.gx += (tgt.gx - cur.gx) * 0.18
      cur.gy += (tgt.gy - cur.gy) * 0.18

      el.style.setProperty('--tilt-rx', `${cur.rx.toFixed(2)}deg`)
      el.style.setProperty('--tilt-ry', `${cur.ry.toFixed(2)}deg`)
      el.style.setProperty('--spec-x', `${cur.gx.toFixed(1)}%`)
      el.style.setProperty('--spec-y', `${cur.gy.toFixed(1)}%`)

      if (
        Math.abs(tgt.rx - cur.rx) > 0.04 ||
        Math.abs(tgt.ry - cur.ry) > 0.04 ||
        Math.abs(tgt.gx - cur.gx) > 0.25 ||
        Math.abs(tgt.gy - cur.gy) > 0.25
      ) {
        rafRef.current = window.requestAnimationFrame(step)
      }
    }
    rafRef.current = window.requestAnimationFrame(step)
  }, [awake])

  useEffect(() => {
    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
    }
  }, [awake])

  const handleEnter = useCallback(() => {
    setHovered(true)
    triggerBurst()
  }, [triggerBurst])

  const handleLeave = useCallback(() => {
    setHovered(false)
    tiltTargetRef.current = { rx: 0, ry: 0, gx: 50, gy: 50 }
    if (skin === 'mellow') scheduleTilt()
    if (stageRef.current) {
      stageRef.current.style.setProperty('--hx', '50%')
      stageRef.current.style.setProperty('--hy', '50%')
    }
  }, [skin, scheduleTilt])

  const handlePointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const el = stageRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    el.style.setProperty('--hx', `${(nx * 100).toFixed(1)}%`)
    el.style.setProperty('--hy', `${(ny * 100).toFixed(1)}%`)

    if (skin === 'mellow' && !paused) {
      // Gentle physical glass lens 3D parallax tilt (+/- 11deg) + moving specular reflection
      tiltTargetRef.current = {
        rx: (0.5 - ny) * 20,
        ry: (nx - 0.5) * 22,
        gx: nx * 100,
        gy: ny * 100
      }
      scheduleTilt()
    }
  }, [skin, paused, scheduleTilt])

  const isDark = theme === 'dark'
  const isGentle = decor === 'gentle'
  const isOff = decor === 'off'

  // === 1. MELLOW · FLAGSHIP LIQUID AURORA GLASS LOGO ===
  if (skin === 'mellow') {
    return (
      <div
        ref={stageRef}
        className={`gm-center-stage gm-center-mellow gm-decor-${decor} ${hovered ? 'is-hovered' : ''} ${paused ? 'is-paused' : ''} ${isDark ? 'is-dark' : 'is-light'}`}
        data-theme-center-stage="mellow"
        data-theme-hero="mellow"
        data-hovered={hovered ? 'true' : 'false'}
        onPointerEnter={handleEnter}
        onPointerLeave={handleLeave}
        onPointerMove={handlePointerMove}
      >
        <div className="gm-mellow-logo-aura" aria-hidden="true" />
        {/* Throttled water ripple + floating optical glass beads on hover */}
        {!isOff && burstId > 0 && (
          <div key={burstId} className="gm-mellow-logo-burst" aria-hidden="true">
            <span className="gm-mellow-ripple gm-mr-1" />
            {!isGentle && <span className="gm-mellow-ripple gm-mr-2" />}
            <span className="gm-mellow-bead gm-mb-1" />
            <span className="gm-mellow-bead gm-mb-2" />
            {!isGentle && (
              <>
                <span className="gm-mellow-bead gm-mb-3" />
                <span className="gm-mellow-bead gm-mb-4" />
              </>
            )}
          </div>
        )}
        {/* Liquid glass badge with smooth 3D parallax & flowing prismatic rim */}
        <div
          ref={tiltElRef}
          className="cs-state-icon gm-state-brand-icon gm-logo-interactive gm-mellow-glass-logo"
          data-theme-logo="empty"
        >
          <span className="gm-mellow-prism-rim" aria-hidden="true" />
          <span className="gm-mellow-glass-specular" aria-hidden="true" />
          <span className="gm-logo-fx-ring" aria-hidden="true" />
          <BrandMark06 size={44} className="gm-empty-cat-mark gm-mellow-cat-mark" title="IR Studio" />
        </div>
        {!isOff && (
          <div className="gm-mellow-horizon-accent" aria-hidden="true">
            <span className="gm-mh-line" />
            <span className="gm-mh-dot" />
            <span className="gm-mh-line" />
          </div>
        )}
      </div>
    )
  }

  // === 2. NEO OBSIDIAN HUD · HOLOGRAPHIC ENERGY CORE FUSED DIRECTLY AROUND IR LOGO (ZERO RECTANGLE BOX) ===
  if (skin === 'obsidian') {
    return (
      <div
        ref={stageRef}
        className={`gm-center-stage gm-center-obsidian gm-decor-${decor} ${hovered ? 'is-hovered' : ''} ${paused ? 'is-paused' : ''}`}
        data-theme-center-stage="obsidian"
        data-theme-hero="obsidian"
        data-hovered={hovered ? 'true' : 'false'}
        onPointerEnter={handleEnter}
        onPointerLeave={handleLeave}
        onPointerMove={handlePointerMove}
      >
        <div className="gm-obs-fused-field" aria-hidden="true" />
        {!isOff && (
          <svg
            className="gm-obs-fused-svg"
            viewBox="0 0 520 184"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="obsFusedGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#67E8F9" stopOpacity="0.46" />
                <stop offset="42%" stopColor="#22D3EE" stopOpacity="0.16" />
                <stop offset="72%" stopColor="#8B5CF6" stopOpacity="0.08" />
                <stop offset="100%" stopColor="#070A0F" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="obsConduitFadeL" x1="1" y1="0" x2="0" y2="0">
                <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.52" />
                <stop offset="68%" stopColor="#8B5CF6" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#22D3EE" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="obsConduitFadeR" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.52" />
                <stop offset="68%" stopColor="#8B5CF6" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#22D3EE" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Borderless energy circuits extending seamlessly into the background dot-matrix grid */}
            <g className="gm-obs-conduits">
              <path d="M188 92 H122 L104 74 H14" stroke="url(#obsConduitFadeL)" strokeWidth="1.15" />
              <path d="M192 92 H142 L126 110 H36" stroke="url(#obsConduitFadeL)" strokeWidth="0.95" opacity="0.82" />
              <path d="M332 92 H398 L416 74 H506" stroke="url(#obsConduitFadeR)" strokeWidth="1.15" />
              <path d="M328 92 H378 L394 110 H484" stroke="url(#obsConduitFadeR)" strokeWidth="0.95" opacity="0.82" />

              {/* Live laser pulses radiating outward from Logo core */}
              <path className="gm-obs-laser-trace gm-obs-lt-l" d="M188 92 H122 L104 74 H14" stroke="#22D3EE" strokeWidth="1.8" strokeLinecap="round" pathLength={100} />
              <path className="gm-obs-laser-trace gm-obs-lt-r" d="M332 92 H398 L416 74 H506" stroke="#22D3EE" strokeWidth="1.8" strokeLinecap="round" pathLength={100} />
              <path className="gm-obs-laser-trace gm-obs-lt-v1" d="M192 92 H142 L126 110 H36" stroke="#A78BFA" strokeWidth="1.4" strokeLinecap="round" pathLength={100} />
              <path className="gm-obs-laser-trace gm-obs-lt-v2" d="M328 92 H378 L394 110 H484" stroke="#A78BFA" strokeWidth="1.4" strokeLinecap="round" pathLength={100} />

              {/* Relay nodes fading cleanly into canvas */}
              {[
                { x: 104, y: 74, c: '#22D3EE' },
                { x: 126, y: 110, c: '#A78BFA' },
                { x: 416, y: 74, c: '#22D3EE' },
                { x: 394, y: 110, c: '#A78BFA' }
              ].map((n, idx) => (
                <g key={idx} className="gm-obs-node">
                  <circle cx={n.x} cy={n.y} r="4.5" stroke={n.c} strokeWidth="0.9" fill="rgba(7,10,15,0.85)" opacity="0.72" />
                  <circle cx={n.x} cy={n.y} r="1.9" fill={n.c} />
                </g>
              ))}
            </g>

            {/* Multi-layer precision mechanical holographic rings orbiting directly around the IR Logo */}
            <g className="gm-obs-core-assembly" transform="translate(260 92)">
              <circle cx="0" cy="0" r="88" fill="url(#obsFusedGlow)" className="gm-obs-core-aura" />

              {burstId > 0 && (
                <circle key={burstId} cx="0" cy="0" r="36" stroke="#22D3EE" strokeWidth="1.4" fill="none" className="gm-obs-energy-ripple" />
              )}

              {/* Ring 1: Outer calibrated degree ring */}
              <g className="gm-obs-ring gm-obs-ring-outer">
                <circle cx="0" cy="0" r="76" stroke="rgba(34,211,238,0.24)" strokeWidth="1" strokeDasharray="3 6" />
                <path d="M-76 0 A76 76 0 0 1 -53.7 -53.7 M53.7 -53.7 A76 76 0 0 1 76 0 M53.7 53.7 A76 76 0 0 1 0 76" stroke="#22D3EE" strokeWidth="1.6" strokeLinecap="round" opacity="0.76" />
                <path d="M-53.7 53.7 A76 76 0 0 1 -76 0 M0 -76 A76 76 0 0 1 53.7 -53.7" stroke="#8B5CF6" strokeWidth="1.35" strokeLinecap="round" opacity="0.64" />
              </g>

              {/* Ring 2: Mid segmented mechanical ring */}
              <g className="gm-obs-ring gm-obs-ring-mid">
                <circle cx="0" cy="0" r="58" stroke="rgba(139,92,246,0.32)" strokeWidth="1" />
                {[0, 90, 180, 270].map(deg => (
                  <path
                    key={deg}
                    transform={`rotate(${deg})`}
                    d="M-13 -58 A58 58 0 0 1 13 -58"
                    stroke="#67E8F9"
                    strokeWidth="2.4"
                    strokeLinecap="square"
                  />
                ))}
              </g>

              {/* Ring 3: Inner calibration reticle framing the Logo */}
              <g className="gm-obs-ring gm-obs-ring-inner">
                <circle cx="0" cy="0" r="42" stroke="rgba(34,211,238,0.44)" strokeWidth="1" strokeDasharray="7 5" />
                {[0, 45, 90, 135, 180, 225, 270, 315].map(deg => (
                  <line key={deg} transform={`rotate(${deg})`} x1="0" y1="-38" x2="0" y2="-45" stroke={deg % 90 === 0 ? '#22D3EE' : '#A78BFA'} strokeWidth="1.2" />
                ))}
              </g>
            </g>
          </svg>
        )}

        {/* Central IR Logo seated right inside the holographic core */}
        <div
          className="cs-state-icon gm-state-brand-icon gm-logo-interactive gm-obs-core-logo"
          data-theme-logo="empty"
        >
          <span className="gm-logo-fx-ring" aria-hidden="true" />
          <BrandMark06 size={42} className="gm-empty-cat-mark" title="IR Studio" />
        </div>
      </div>
    )
  }

  // === 3. HANAMI SAKURA · IR LOGO + BORDERLESS BLOOMING SAKURA & GOLD-LEAF RIBBONS ===
  if (skin === 'sakura') {
    return (
      <div className={`gm-center-stage gm-center-sakura gm-decor-${decor} ${paused ? 'is-paused' : ''} ${isDark ? 'is-dark' : 'is-light'}`} data-theme-center-stage="sakura">
        <div className="cs-state-icon gm-state-brand-icon gm-logo-interactive" data-theme-logo="empty">
          <span className="gm-logo-fx-ring" aria-hidden="true" />
          <span className="gm-logo-fx-petal gm-lfp-a" aria-hidden="true" />
          <span className="gm-logo-fx-petal gm-lfp-b" aria-hidden="true" />
          <BrandMark06 size={42} className="gm-empty-cat-mark" title="IR Studio" />
        </div>

        {!isOff && (
          <div
            ref={stageRef}
            className={`gm-sakura-ribbon-ornament ${hovered ? 'is-hovered' : ''} ${paused ? 'is-paused' : ''}`}
            data-theme-hero="sakura"
            data-hovered={hovered ? 'true' : 'false'}
            onPointerEnter={handleEnter}
            onPointerLeave={handleLeave}
            aria-hidden="true"
          >
            <svg className="gm-sakura-ribbon-svg" viewBox="0 0 360 88" fill="none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <linearGradient id="sakRibbonGold" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="var(--gm-sakura-gold)" stopOpacity="0" />
                  <stop offset="30%" stopColor="#F6DC9B" stopOpacity="0.92" />
                  <stop offset="50%" stopColor="#FFF5D6" stopOpacity="1" />
                  <stop offset="70%" stopColor="#E2B86A" stopOpacity="0.88" />
                  <stop offset="100%" stopColor="var(--gm-sakura-gold)" stopOpacity="0" />
                </linearGradient>
                <linearGradient id="sakBaseL" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="var(--gm-sakura-gold)" stopOpacity="0" />
                  <stop offset="35%" stopColor="var(--gm-sakura-gold)" stopOpacity="0.52" />
                  <stop offset="100%" stopColor="var(--gm-sakura-gold)" stopOpacity="0.72" />
                </linearGradient>
                <linearGradient id="sakBaseR" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stopColor="var(--gm-sakura-gold)" stopOpacity="0.72" />
                  <stop offset="65%" stopColor="var(--gm-sakura-gold)" stopOpacity="0.52" />
                  <stop offset="100%" stopColor="var(--gm-sakura-gold)" stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* Borderless flowing gold-leaf curves */}
              <g className="gm-sak-gold-ribbons">
                <path className="gm-sak-gold-base" d="M12 48 C68 24 114 66 156 44" stroke="url(#sakBaseL)" strokeWidth="1.2" fill="none" />
                <path className="gm-sak-gold-base" d="M204 44 C246 66 292 24 348 48" stroke="url(#sakBaseR)" strokeWidth="1.2" fill="none" />
                <path className="gm-sak-gold-shimmer" d="M12 48 C68 24 114 66 156 44" stroke="url(#sakRibbonGold)" strokeWidth="2.1" strokeLinecap="round" fill="none" pathLength={100} />
                <path className="gm-sak-gold-shimmer gm-sak-gold-shimmer-r" d="M204 44 C246 66 292 24 348 48" stroke="url(#sakRibbonGold)" strokeWidth="2.1" strokeLinecap="round" fill="none" pathLength={100} />
              </g>

              {/* Delicate central interactive blooming sakura blossom */}
              <g className="gm-sak-hero-flower" transform="translate(180 44)">
                <circle cx="0" cy="0" r="28" fill="var(--accent)" fillOpacity="0.11" className="gm-sak-hero-aura" />
                <g className="gm-sak-outer-petals">
                  {[0, 72, 144, 216, 288].map(deg => (
                    <path
                      key={deg}
                      transform={`rotate(${deg})`}
                      d="M0 -2.5 C7.5 -8.5 11.5 -19.5 4.6 -26.5 L0 -21.5 L-4.6 -26.5 C-11.5 -19.5 -7.5 -8.5 0 -2.5 Z"
                      fill="var(--gm-sakura-blossom)"
                      fillOpacity="0.95"
                      stroke="var(--gm-sakura-blossom-edge)"
                      strokeWidth="0.85"
                    />
                  ))}
                </g>
                <g className="gm-sak-inner-petals">
                  {[36, 108, 180, 252, 324].map(deg => (
                    <path
                      key={deg}
                      transform={`rotate(${deg})`}
                      d="M0 -1.8 C4.5 -5.8 7 -13 2.8 -18 L0 -14.5 L-2.8 -18 C-7 -13 -4.5 -5.8 0 -1.8 Z"
                      fill={isDark ? '#FDE4EE' : '#FFF4F7'}
                      fillOpacity="0.92"
                      stroke="var(--gm-sakura-blossom-edge)"
                      strokeWidth="0.6"
                    />
                  ))}
                </g>
                <g className="gm-sak-stamen">
                  {[0, 45, 90, 135, 180, 225, 270, 315].map(deg => (
                    <g key={deg} transform={`rotate(${deg})`}>
                      <line x1="0" y1="-2" x2="0" y2="-7.5" stroke="var(--gm-sakura-gold)" strokeWidth="0.8" />
                      <circle cx="0" cy="-8.2" r="1.2" fill="#F8DC92" />
                    </g>
                  ))}
                  <circle cx="0" cy="0" r="3" fill="var(--gm-sakura-gold)" />
                </g>

                {burstId > 0 && !isGentle && (
                  <g key={burstId} className="gm-sak-burst-group">
                    {[
                      { cls: 'p1', dx: -56, dy: -28, r: -42 },
                      { cls: 'p2', dx: 60, dy: -24, r: 38 },
                      { cls: 'p3', dx: -44, dy: 34, r: 52 },
                      { cls: 'p4', dx: 50, dy: 30, r: -48 },
                      { cls: 'p5', dx: -14, dy: -42, r: 24 },
                      { cls: 'p6', dx: 20, dy: 40, r: -30 }
                    ].map(p => (
                      <g
                        key={p.cls}
                        className={`gm-sak-burst-petal gm-sak-bp-${p.cls}`}
                        style={{ '--tx': `${p.dx}px`, '--ty': `${p.dy}px`, '--rot': `${p.r}deg` } as CSSProperties}
                      >
                        <path
                          d="M0 3.6 C3.6 1.8 4 -2.2 1 -4 L0 -2.1 L-1 -4 C-4 -2.2 -3.6 1.8 0 3.6 Z"
                          fill="var(--gm-sakura-blossom)"
                          stroke="var(--gm-sakura-blossom-edge)"
                          strokeWidth="0.4"
                        />
                      </g>
                    ))}
                  </g>
                )}
              </g>
            </svg>
          </div>
        )}
      </div>
    )
  }

  // === 4. NOEL HEARTH · BRUSHED-BRASS IR LOGO MEDALLION + SUBTLE BRASS FILIGREE (NO CENTER BOX) ===
  if (skin === 'hearth') {
    return (
      <div
        ref={stageRef}
        className={`gm-center-stage gm-center-hearth gm-decor-${decor} ${hovered ? 'is-hovered' : ''} ${paused ? 'is-paused' : ''}`}
        data-theme-center-stage="hearth"
        data-theme-hero="hearth"
        data-hovered={hovered ? 'true' : 'false'}
        onPointerEnter={handleEnter}
        onPointerLeave={handleLeave}
      >
        <div
          className="cs-state-icon gm-state-brand-icon gm-logo-interactive gm-hearth-brass-logo"
          data-theme-logo="empty"
        >
          <span className="gm-logo-fx-ring" aria-hidden="true" />
          <span className="gm-hearth-logo-sheen" aria-hidden="true" />
          <BrandMark06 size={44} className="gm-empty-cat-mark gm-hearth-cat-mark" title="IR Studio" />
        </div>

        {!isOff && (
          <svg
            className="gm-hearth-filigree-svg"
            viewBox="0 0 280 28"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="hFiligreeFade" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#D8A75A" stopOpacity="0" />
                <stop offset="35%" stopColor="#E6BD74" stopOpacity="0.62" />
                <stop offset="50%" stopColor="#FFF0C4" stopOpacity="0.95" />
                <stop offset="65%" stopColor="#E6BD74" stopOpacity="0.62" />
                <stop offset="100%" stopColor="#D8A75A" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M18 14 H116 M164 14 H262" stroke="url(#hFiligreeFade)" strokeWidth="1" />
            <path className="gm-hearth-filigree-star" d="M140 5 L142.3 11.4 L149 14 L142.3 16.6 L140 23 L137.7 16.6 L131 14 L137.7 11.4 Z" fill="#F4CE7C" />
            <circle cx="118" cy="14" r="1.6" fill="#D8A75A" opacity="0.72" />
            <circle cx="162" cy="14" r="1.6" fill="#D8A75A" opacity="0.72" />
          </svg>
        )}
      </div>
    )
  }

  // === 5. CLASSIC · CLEAN ORIGINAL IR LOGO ===
  return (
    <div className="gm-center-stage gm-center-classic" data-theme-center-stage="classic">
      <div className="cs-state-icon gm-state-brand-icon gm-logo-interactive" data-theme-logo="empty">
        <span className="gm-logo-fx-ring" aria-hidden="true" />
        <BrandMark06 size={42} className="gm-empty-cat-mark" title="IR Studio" />
      </div>
    </div>
  )
})
