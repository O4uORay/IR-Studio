export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) * 0.5
  const d = max - min
  if (d < 1e-6) return [0, 0, l]
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
  else if (max === g) h = ((b - r) / d + 2) / 6
  else h = ((r - g) / d + 4) / 6
  return [h, s, l]
}

function hue2rgb(p: number, q: number, t: number): number {
  let tt = t
  if (tt < 0) tt += 1
  if (tt > 1) tt -= 1
  if (tt < 1 / 6) return p + (q - p) * 6 * tt
  if (tt < 1 / 2) return q
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
  return p
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 1e-6) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)]
}


export type Hsl = [number, number, number]

export function hexToHsl(color: string): Hsl {
  const rgb = parseInt(color.slice(1),16)
  return rgbToHsl((rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255)
}

export function hslToHex(value: Hsl) {
  return '#' + hslToRgb(...value).map(n => Math.round(n * 255).toString(16).padStart(2,'0')).join('').toUpperCase()
}

export function wheelPoint(x: number, y: number, previous: Hsl): Hsl {
  const s = Math.min(1, Math.hypot(x,y))
  return [s < .01 ? previous[0] : (Math.atan2(y,x)/(2*Math.PI)+1)%1, s < .01 ? 0 : s, previous[2]]
}
