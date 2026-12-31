import { clamp, DEFAULT_CONFIG, WALL_CARD_LIMIT } from './config.ts'

const schema = 'ir-studio.photowall.preset.v6'
const limit = (min: number, max: number, step: number) => ({ min, max, step })
export const WALL_RANGES = {
  stageDimStrength: limit(0,1,.02),
  maxOuterShade: limit(0,.36,.01),
  fisheyeStrength: limit(0,1.2,.02),
  domeCurvature: limit(0,1,.02),
  wallDensity: limit(.4,1,.02),
  maxVisibleCards: limit(36,WALL_CARD_LIMIT,1),
  snapStiffness: limit(14,56,1),
  hoverTiltMaxDeg: limit(0,12,.5),
  friction: limit(2,8.5,.1)
}
const switches = {
  wallBlur:false, magneticSnapEnabled:true, velocityTiltEnabled:true,
  enableHoverTilt:true, orbitAutoReturn:true
}
type Slider = keyof typeof WALL_RANGES
export type WallEffects = Record<Slider,number> & typeof switches
const sliders = Object.keys(WALL_RANGES) as Slider[]
const toggles = Object.keys(switches) as (keyof typeof switches)[]
export const DEFAULT_WALL_EFFECTS: Readonly<WallEffects> = Object.freeze({
  ...switches, ...Object.fromEntries(sliders.map(k=>[k,DEFAULT_CONFIG[k]])) as Record<Slider,number>
})

function validated(input:unknown) {
  const value = {...DEFAULT_WALL_EFFECTS}
  let adjusted = false, valid = false
  if (input && typeof input==='object' && !Array.isArray(input)) {
    const raw = input as Record<string,unknown>
    for (const key of sliders) {
      if (!Object.hasOwn(raw,key)) continue
      const n = raw[key]
      if (typeof n !== 'number' || !Number.isFinite(n)) { adjusted=true; continue }
      const { min,max,step } = WALL_RANGES[key]
      const safe = min+Math.round((clamp(n,min,max)-min)/step)*step
      value[key] = Number(safe.toFixed(3))
      if (value[key] !== n) adjusted=true
      valid = true
    }
    for (const key of toggles) {
      if (!Object.hasOwn(raw,key)) continue
      const flag = raw[key]
      if (typeof flag !== 'boolean') { adjusted=true; continue }
      value[key]=flag
      valid = true
    }
  }
  return { value, adjusted, valid }
}

export function normalizeWallEffects(input:unknown):WallEffects {
  return validated(input).value
}

export function serializeWallPreset(value:WallEffects) {
  return JSON.stringify({schema,name:'IR Studio',params:normalizeWallEffects(value)},null,2)
}

export function parseWallPreset(raw:string):{ok:true,value:WallEffects,adjusted:boolean}|{ok:false} {
  if (raw.length>65536) return {ok:false}
  try {
    const preset=JSON.parse(raw.replace(/^\uFEFF/,''))
    if (preset?.schema!==schema) return {ok:false}
    const {value,adjusted,valid}=validated(preset.params)
    return valid?{ok:true,value,adjusted}:{ok:false}
  } catch { return {ok:false} }
}
