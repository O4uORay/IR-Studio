import { tr as ui, useInterfaceLanguage as useUiLocale } from '../utils/uiLanguage.ts'
import { memo, useEffect, useRef } from 'react'
import { useSurfaceAwake } from '../hooks/useSurfaceAwake.ts'

type AnalogVuMeterProps = {
  playing: boolean
  active?: boolean
  size?: 'dock' | 'stage'
  /** Optional instantaneous energy level 0..1 when available from audio analyser */
  levelRef?: { current: number }
}

/**
 * Tactile warm-backlit analog needle VU meter for the Noel Hearth Hi-Fi console.
 * Uses a damped spring-ballistic needle loop only while playing & visible; sleeps at 0 CPU when paused.
 */
export const AnalogVuMeter = memo(function AnalogVuMeter({
  playing,
  active = true,
  size = 'dock',
  levelRef
}: AnalogVuMeterProps) {
  useUiLocale()
  const awake = useSurfaceAwake()

  const needleRef = useRef<SVGLineElement | null>(null)
  const glowRef = useRef<SVGRectElement | null>(null)

  useEffect(() => {
    const needle = needleRef.current
    if (!needle) return
    if (!awake || !playing || !active) {
      needle.style.transform = 'rotate(-42deg)'
      if (glowRef.current) glowRef.current.style.opacity = '0.28'
      return
    }
    if (glowRef.current) glowRef.current.style.opacity = '0.92'

    let rafId = 0
    let lastTs = 0
    let angle = -38
    let velocity = 0
    let phase = Math.random() * 10

    const tick = (ts: number) => {
      if (ts - lastTs >= 32) {
        const dt = Math.min(0.05, lastTs ? (ts - lastTs) / 1000 : 0.032)
        lastTs = ts
        phase += dt * 4.6
        const sampled = levelRef && levelRef.current > 0.01
          ? Math.min(1, levelRef.current)
          : (0.42 + 0.24 * Math.sin(phase) + 0.16 * Math.sin(phase * 2.37 + 1.1) + 0.11 * Math.cos(phase * 3.9))
        const targetAngle = -42 + Math.max(0.06, Math.min(0.96, sampled)) * 82
        // Authentic VU ballistic response: fast attack, warm damped release
        const stiffness = targetAngle > angle ? 160 : 68
        const damping = 14
        const acc = (targetAngle - angle) * stiffness - velocity * damping
        velocity += acc * dt
        angle = Math.max(-44, Math.min(44, angle + velocity * dt))
        needle.style.transform = `rotate(${angle.toFixed(1)}deg)`
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [awake, playing, active, levelRef])

  const w = size === 'stage' ? 84 : 54
  const h = size === 'stage' ? 42 : 28

  return (
    <span
      className={`gm-vu-meter gm-vu-${size} ${playing ? 'is-playing' : ''}`}
      aria-hidden="true"
      title={ui("模拟 VU 电平表")}
    >
      <svg viewBox="0 0 84 42" width={w} height={h} fill="none">
        <defs>
          <radialGradient id={`gmVuGlow-${size}`} cx="50%" cy="92%" r="78%">
            <stop offset="0%" stopColor="#ffcf78" stopOpacity="0.92" />
            <stop offset="68%" stopColor="#d99642" stopOpacity="0.46" />
            <stop offset="100%" stopColor="#3a2514" stopOpacity="0.18" />
          </radialGradient>
        </defs>
        <rect x="1.5" y="1.5" width="81" height="39" rx="4" fill="#1d150e" stroke="#8f6b3a" strokeWidth="1.2" />
        <rect ref={glowRef} x="3" y="3" width="78" height="36" rx="3" fill={`url(#gmVuGlow-${size})`} opacity={playing ? 0.92 : 0.28} />
        {/* Scale arc */}
        <path d="M13 29 A33 33 0 0 1 56 12.5" stroke="#2c1d10" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M57 12.7 A33 33 0 0 1 71 29" stroke="#a63428" strokeWidth="1.8" strokeLinecap="round" />
        {/* Major ticks */}
        <g stroke="#2a1b0e" strokeWidth="1" opacity="0.85">
          <line x1="16" y1="27" x2="18.5" y2="29" />
          <line x1="27" y1="18" x2="28.5" y2="20.8" />
          <line x1="42" y1="12.5" x2="42" y2="15.8" />
          <line x1="56" y1="16" x2="54.5" y2="19" />
          <line x1="68" y1="26" x2="65.5" y2="28" stroke="#9e2d22" />
        </g>
        <text x="42" y="27" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#2a1b0e" fontFamily="Consolas, monospace" opacity="0.72">VU</text>
        {/* Physical damped needle */}
        <line
          ref={needleRef}
          className="gm-vu-needle"
          x1="42"
          y1="38"
          x2="42"
          y2="11"
          stroke="#1e120a"
          strokeWidth="1.35"
          strokeLinecap="round"
          style={{ transformOrigin: '42px 38px', transform: 'rotate(-42deg)' }}
        />
        {/* Brass pivot cap */}
        <circle cx="42" cy="38" r="3.4" fill="#c99b56" stroke="#3c2612" strokeWidth="1" />
      </svg>
    </span>
  )
})
