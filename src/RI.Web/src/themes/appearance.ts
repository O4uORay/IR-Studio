export type DisplayMode = 'light' | 'dark' | 'system'
export type Tone = Exclude<DisplayMode, 'system'>

export function displayMode(raw: unknown): DisplayMode {
  return raw === 'dark' || raw === 'system' ? raw : 'light'
}

export function resolveTone(mode: DisplayMode, polarity: Tone | 'auto', systemDark: boolean): Tone {
  if (polarity !== 'auto') return polarity
  if (mode === 'system') return systemDark ? 'dark' : 'light'
  return mode
}
