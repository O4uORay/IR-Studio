// V6 runtime values only. The host supplies the asset grid, locale and wallpaper.
export const WALLPAPER_MODES = {
  HIGH_CONTRAST_LIGHT: 'high-contrast-light',
  BRIGHT_LIGHT: 'bright-light',
  DEEP_DARK: 'deep-dark',
  BUSY_COLOR: 'busy-color',
} as const
export type WallpaperMode = typeof WALLPAPER_MODES[keyof typeof WALLPAPER_MODES]

type Scrim = {
  veilBlur: number
  veilColor: string
  veilAlpha: number
  vignetteCenter: number
  vignetteMid: number
  vignetteEdge: number
}

export const STAGE_SCRIM_PRESETS: Readonly<Record<WallpaperMode, Readonly<Scrim>>> = {
  'high-contrast-light': {
    veilBlur: 6, veilColor: '14, 18, 28', veilAlpha: 0.34,
    vignetteCenter: 0.18, vignetteMid: 0.42, vignetteEdge: 0.72,
  },
  'bright-light': {
    veilBlur: 5, veilColor: '20, 22, 28', veilAlpha: 0.30,
    vignetteCenter: 0.16, vignetteMid: 0.38, vignetteEdge: 0.68,
  },
  'deep-dark': {
    veilBlur: 3, veilColor: '6, 8, 13', veilAlpha: 0.12,
    vignetteCenter: 0.04, vignetteMid: 0.18, vignetteEdge: 0.46,
  },
  'busy-color': {
    veilBlur: 8, veilColor: '12, 14, 22', veilAlpha: 0.40,
    vignetteCenter: 0.22, vignetteMid: 0.48, vignetteEdge: 0.78,
  },
}

// The v6 lens uses a bounded pool even for ultrawide displays.
export const WALL_CARD_LIMIT = 100

const defaults = {
  maxVisibleCards: 56,
  maxPoolSize: WALL_CARD_LIMIT,
  columnPitch: 1,
  perspective: 1120,
  wallDensity: 0.78,
  domeCurvature: 0.76,
  fisheyeStrength: 0.92,
  fisheyeCenterScale: 1.54,
  minOuterScale: 0.565,
  centerLift: 148,
  domeRollStrength: 15,
  organicTiltMaxDeg: 1.2,
  maxRotateY: 38,
  maxRotateX: 28,
  maxOuterShade: 0.30,
  stageDimAuto: true,
  stageDimStrength: 0.12,
  enableHoverTilt: true,
  hoverTiltMaxDeg: 7,
  cameraMaxYaw: 14,
  cameraMaxPitch: 9,
  cameraMinZoom: 0.85,
  cameraMaxZoom: 1.45,
  orbitAutoReturn: true,
  orbitThresholdPx: 5,
  orbitSensitivity: 0.095,
  zoomWheelSensitivity: 0.002,
  dragSensitivity: 1,
  friction: 4.2,
  magneticSnapEnabled: true,
  snapStiffness: 28,
  snapEnterSpeed: 0.72,
  velocityTiltEnabled: true,
  velocityTiltFactor: 2.2,
  maxVelocityTilt: 6.5,
  dragClickThresholdPx: 7,
  wheelStepScale: 0.0024,
  doubleClickWindowMs: 240,
  rightDoubleClickWindowMs: 340,
  reducedMotion: false,
}

export type PhotoWallConfig = typeof defaults
export const DEFAULT_CONFIG = Object.freeze(defaults)

export function clamp(value: number, min: number, max: number) {
  return value < min ? min : value > max ? max : value
}

export function resolveStageScrim(mode: WallpaperMode, config: Pick<PhotoWallConfig, 'stageDimAuto' | 'stageDimStrength'> = DEFAULT_CONFIG): Scrim {
  const preset = STAGE_SCRIM_PRESETS[mode] ?? STAGE_SCRIM_PRESETS[WALLPAPER_MODES.HIGH_CONTRAST_LIGHT]
  if (config.stageDimAuto) return { ...preset }
  const s = clamp(config.stageDimStrength, 0, 1)
  return {
    veilBlur: +(2 + s * 8).toFixed(1),
    veilColor: preset.veilColor,
    veilAlpha: +(0.06 + s * 0.46).toFixed(3),
    vignetteCenter: +(0.04 + s * 0.28).toFixed(3),
    vignetteMid: +(0.14 + s * 0.48).toFixed(3),
    vignetteEdge: +(0.32 + s * 0.56).toFixed(3),
  }
}
