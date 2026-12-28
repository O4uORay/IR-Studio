import { useId } from 'react'

type SettingSliderProps = {
  label: string
  description: string
  min: number
  max: number
  step: number
  unit: 'px' | '%'
  value: number
  onChange: (value: number) => void
}

/** Controlled preference with immediate updates. Persistence belongs to the caller. */
export function SettingSlider({ label, description, min, max, step, unit, value, onChange }: SettingSliderProps) {
  const id = useId()
  const display = unit === 'px' ? `${value} px` : `${value}%`
  return (
    <div className="cs-setting-row cs-tab-enter cs-setting-slider">
      <div>
        <strong><label htmlFor={id}>{label}</label></strong>
        <div id={id + '-hint'} className="cs-setting-slider-hint">{description}</div>
      </div>
      <div className="cs-slider-row">
        <input id={id} type="range" min={min} max={max} step={step} value={value}
          aria-describedby={id + '-hint'} aria-valuetext={display}
          onChange={event => onChange(Number(event.currentTarget.value))} />
        <span>{display}</span>
      </div>
    </div>
  )
}
