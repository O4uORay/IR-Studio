import { useMemo } from 'react'
import type { FONT_PRESETS, TypographyConfig } from './CanvasModals'
import { tr as ui } from '../../utils/uiLanguage'

import { builtins, resolveBundledFamily } from '../../utils/fontRender.ts'

const bundled: string[] = builtins.map(face => face.family)
const bundledNames = new Set(bundled.map(font => font.toLowerCase()))

type Props = {
  typography: TypographyConfig
  presets: typeof FONT_PRESETS
  installed: string[]
  onChange: (patch: Partial<TypographyConfig>) => void
}

export function PreferenceFonts({ typography, presets, installed, onChange }: Props) {
  const presetKeys = Object.keys(presets) as (keyof typeof presets)[]
  const localFonts = useMemo(() => [...new Set(installed.map(resolveBundledFamily))].filter(name => !bundledNames.has(name.toLowerCase())), [installed])
  const localChoices = useMemo(() => localFonts.map(font => <option key={font} value={'font:' + font}>{font}</option>), [localFonts])
  const family = typography.preset === 'system' && typography.systemFont ? resolveBundledFamily(typography.systemFont) : undefined
  const current = bundled.find(name => name.toLowerCase() === family?.toLowerCase()) ?? family
  const missing = current && !bundled.includes(current) && !localFonts.includes(current)
  return (
    <div className="cs-setting-row ir-prefs-font">
      <label htmlFor="ir-font-family">{ui("界面字体")}</label>
      <select
        id="ir-font-family"
        className="cs-select"
        value={current ? 'font:' + current : typography.preset === 'system' ? 'default' : typography.preset}
        onChange={event => {
          const key = event.currentTarget.value
          const preset = presetKeys.find(k => k === key)
          if (preset) onChange({ preset })
          else if (key.startsWith('font:')) onChange({ preset: 'system', systemFont: key.slice(5) })
        }}
      >
        <optgroup label={ui("内置字体")}>
          {bundled.map(font => <option key={font} value={'font:' + font}>{font}</option>)}
        </optgroup>
        <optgroup label={ui("字体预设")}>
          {presetKeys.map(key => <option key={key} value={key}>{presets[key].label}</option>)}
        </optgroup>
        <optgroup label={ui("本机字体")}>
          {missing && <option value={'font:' + current}>{current}{installed.length > 0 ? ' (' + ui("未安装") + ')' : ''}</option>}
          {localChoices}
        </optgroup>
      </select>
    </div>
  )
}
