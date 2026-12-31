import { memo, useEffect, useRef } from 'react'
import { surfaceAwake } from '../utils/surfaceActivity.ts'
import type { MellowGradientConfig } from './geminiSkins'

const W = 64
const H = 40

function hexToRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ]
}

function mellowRenderer(ctx:CanvasRenderingContext2D,theme:'light'|'dark',config:MellowGradientConfig){
    const intensity=Math.max(.3,Math.min(1,config.intensity/100))
    const palette=theme==='dark'?config.darkColors:config.colors
    const imgData = ctx.createImageData(W, H)
    const buf = imgData.data

    const neutral: [number, number, number] = theme === 'dark' ? [22, 24, 38] : [245, 246, 252]
    const mixNeutral = (c: [number, number, number]): [number, number, number] => [
      neutral[0] + (c[0] - neutral[0]) * intensity,
      neutral[1] + (c[1] - neutral[1]) * intensity,
      neutral[2] + (c[2] - neutral[2]) * intensity
    ]

    const k1 = mixNeutral(hexToRgb(palette.tl, theme === 'dark' ? [37, 35, 51] : [254, 245, 230]))
    const k2 = mixNeutral(hexToRgb(palette.tr, theme === 'dark' ? [21, 52, 63] : [187, 231, 225]))
    const k3 = mixNeutral(hexToRgb(palette.bl, theme === 'dark' ? [67, 44, 73] : [241, 203, 243]))
    const k4 = mixNeutral(hexToRgb(palette.br, theme === 'dark' ? [41, 46, 103] : [123, 130, 234]))

    const preset = config.motion
    // Motion tuning: perceptible within 3-5 seconds on 'breathe', gentle & never dizzying
    const speedMul = preset === 'flow' ? 1.48 : preset === 'breathe' ? 1.0 : preset === 'calm' ? 0.58 : 0
    const driftSpan = preset === 'flow' ? 0.21 : preset === 'breathe' ? 0.175 : 0.13
    const breathAmp = preset === 'flow' ? 0.16 : preset === 'breathe' ? 0.135 : preset === 'calm' ? 0.08 : 0
    const intervalMs = preset === 'flow' ? 50 : preset === 'breathe' ? 66 : 100 // 20fps / 15fps / 10fps

    const renderFrame = (sec: number) => {
      // Layer 1: Slow organic Lissajous drift (incommensurate 21s..35s periods, zero seam)
      const x1 = 0.16 + driftSpan * Math.sin(sec * (2 * Math.PI / 22) + 0.2)
      const y1 = 0.15 + (driftSpan * 0.92) * Math.cos(sec * (2 * Math.PI / 27) + 0.5)

      const x2 = 0.84 + driftSpan * Math.cos(sec * (2 * Math.PI / 29) + 1.4)
      const y2 = 0.16 + (driftSpan * 0.90) * Math.sin(sec * (2 * Math.PI / 23) + 0.9)

      const x3 = 0.20 + driftSpan * Math.sin(sec * (2 * Math.PI / 33) + 2.6)
      const y3 = 0.85 + (driftSpan * 0.88) * Math.cos(sec * (2 * Math.PI / 25) + 2.1)

      const x4 = 0.84 + driftSpan * Math.cos(sec * (2 * Math.PI / 31) + 3.7)
      const y4 = 0.84 + (driftSpan * 0.92) * Math.sin(sec * (2 * Math.PI / 26) + 3.1)

      // Layer 2: Staggered breathing (5.4s..8.1s periods, normalized so total brightness never flickers)
      const b1 = 1.0 + breathAmp * Math.sin(sec * (2 * Math.PI / 5.4) + 0.0)
      const b2 = 1.0 + breathAmp * Math.sin(sec * (2 * Math.PI / 6.3) + 1.6)
      const b3 = 1.0 + breathAmp * Math.sin(sec * (2 * Math.PI / 7.2) + 3.1)
      const b4 = 1.0 + breathAmp * Math.sin(sec * (2 * Math.PI / 8.1) + 4.7)

      // Slightly tighter softness than DESIGN03 (0.20 vs 0.28) so color lobes glide visibly yet stay silky smooth
      const softness = 0.20
      let idx = 0
      for (let py = 0; py < H; py++) {
        const ny = (py + 0.5) / H
        for (let px = 0; px < W; px++) {
          const nx = (px + 0.5) / W
          const d1 = (nx - x1) * (nx - x1) + (ny - y1) * (ny - y1) + softness
          const d2 = (nx - x2) * (nx - x2) + (ny - y2) * (ny - y2) + softness
          const d3 = (nx - x3) * (nx - x3) + (ny - y3) * (ny - y3) + softness
          const d4 = (nx - x4) * (nx - x4) + (ny - y4) * (ny - y4) + softness

          const w1 = b1 / (d1 * d1)
          const w2 = b2 / (d2 * d2)
          const w3 = b3 / (d3 * d3)
          const w4 = b4 / (d4 * d4)
          const inv = 1 / (w1 + w2 + w3 + w4)

          buf[idx++] = (w1 * k1[0] + w2 * k2[0] + w3 * k3[0] + w4 * k4[0]) * inv
          buf[idx++] = (w1 * k1[1] + w2 * k2[1] + w3 * k3[1] + w4 * k4[1]) * inv
          buf[idx++] = (w1 * k1[2] + w2 * k2[2] + w3 * k3[2] + w4 * k4[2]) * inv
          buf[idx++] = 255
        }
      }
      ctx.putImageData(imgData, 0, 0)
    }

    return {renderFrame,speedMul,intervalMs}
}

const stills=new WeakMap<MellowGradientConfig,Partial<Record<'light'|'dark',string>>>()
export function mellowStill(theme:'light'|'dark',config:MellowGradientConfig){
  const cached=stills.get(config)??{}
  if(!cached[theme]){
    const canvas=document.createElement('canvas')
    canvas.width=W;canvas.height=H
    const ctx=canvas.getContext('2d',{alpha:false})
    if(!ctx)return ''
    mellowRenderer(ctx,theme,config).renderFrame(0)
    cached[theme]=canvas.toDataURL()
    stills.set(config,cached)
  }
  return cached[theme]
}

interface MellowGradientBackdropProps {
  active: boolean
  theme: 'light' | 'dark'
  hasCustomBg: boolean
  windowActive: boolean
  config: MellowGradientConfig
}

/**
 * Dual-layer Ambient Four-Color Gradient Backdrop (DESIGN04):
 *  - Layer 1 (Slow Organic Drift): 4 control points orbit on incommensurate 22s..35s Lissajous paths (14%..20% span).
 *  - Layer 2 (Staggered Breathing): Each color's weight softly expands/contracts on staggered 5.4s..8.1s periods
 *    with normalized total sum so overall brightness stays calm and flicker-free.
 *  - Supports both Mellow Light and Mellow Dark palettes independently.
 *  - Renders to a tiny 64x40 offscreen buffer (2,560 px, ~0.10ms/frame) hardware bilinear-scaled to viewport;
 *    auto-pauses cleanly on minimize/hidden/reduced-motion/static mode.
 */
export const MellowGradientBackdrop = memo(function MellowGradientBackdrop({
  active,
  theme,
  hasCustomBg,
  windowActive,
  config
}: MellowGradientBackdropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const phaseRef = useRef(0)

  const shouldShow = active && !hasCustomBg
  const intensity = Math.max(0.3, Math.min(1, config.intensity / 100))
  const palette = theme === 'dark' ? config.darkColors : config.colors

  useEffect(() => {
    const canvas = canvasRef.current
    if (!shouldShow || !canvas) return
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) return

    const {renderFrame,speedMul,intervalMs}=mellowRenderer(ctx,theme,config)
    const preset=config.motion
    renderFrame(phaseRef.current)

    const reducedMotion = typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const shouldAnimate = config.enabled && preset !== 'static' && !reducedMotion

    let timer = 0
    let lastTick = performance.now()

    const updateRunState = () => {
      window.clearInterval(timer)
      timer = 0
      const hidden = !surfaceAwake() || document.hidden || !windowActive || document.documentElement.hasAttribute('data-ir-background')
      const running = shouldAnimate && !hidden
      canvas.dataset.mellowRunning = running ? 'true' : 'false'
      canvas.dataset.mellowMotion = preset
      canvas.dataset.mellowTheme = theme
      if (!running) return
      lastTick = performance.now()
      timer = window.setInterval(() => {
        if (document.hidden || document.documentElement.hasAttribute('data-ir-background')) {
          canvas.dataset.mellowRunning = 'false'
          window.clearInterval(timer)
          timer = 0
          return
        }
        const now = performance.now()
        const dt = Math.min(0.25, (now - lastTick) / 1000)
        lastTick = now
        phaseRef.current += dt * speedMul
        renderFrame(phaseRef.current)
      }, intervalMs)
    }

    updateRunState()
    document.addEventListener('visibilitychange', updateRunState)
    window.addEventListener('ir-visibility', updateRunState)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', updateRunState)
      window.removeEventListener('ir-visibility', updateRunState)
    }
  }, [shouldShow, theme, windowActive, config.enabled, config.motion, intensity, palette.tl, palette.tr, palette.bl, palette.br])

  if (!shouldShow) return null

  return (
    <div className="gm-mellow-backdrop" aria-hidden="true" data-mellow-backdrop="true" data-mellow-theme={theme}>
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        className="gm-mellow-canvas"
      />
      <div className="gm-mellow-grain" />
    </div>
  )
})
