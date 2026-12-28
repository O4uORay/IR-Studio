import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { memo } from 'react'
import type { ColorBasicParams } from '../../../utils/imageEffects'
import { ColorGradientSlider } from './ColorGradientSlider'

export interface SharedColorControlsProps {
  params: ColorBasicParams
  /** 'full' for Pro Image Editor (all 12 params); 'sketchbook' for focused drawing color grading */
  mode?: 'full' | 'sketchbook'
  disabled?: boolean
  onChange: (patch: Partial<ColorBasicParams>) => void
  onCommit: () => void
  onCancel?: () => void
}

/**
 * Shared professional color adjustment sliders with real physical spectrum tracks.
 * Reused directly by both Pro Image Editor (EffectInspector) and Sketchbook (ArtAdjustPanel).
 */
export const SharedColorControls = memo(function SharedColorControls({
  params,
  mode = 'full',
  disabled = false,
  onChange,
  onCommit,
  onCancel
}: SharedColorControlsProps) {
  useInterfaceLanguage()
  return (
    <div className="irc-shared-color" data-shared-color={mode}>
      <div className="irc-section-block">
        <div className="irc-section-title">{tr('白平衡与影调')}</div>
        <div className="irc-slider-stack">
          <ColorGradientSlider
            label={tr('色温')}
            value={params.temperature}
            min={-100}
            max={100}
            track="temp"
            disabled={disabled}
            onChange={temperature => onChange({ temperature })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <ColorGradientSlider
            label={tr('色调')}
            value={params.tint}
            min={-100}
            max={100}
            track="tint"
            disabled={disabled}
            onChange={tint => onChange({ tint })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <ColorGradientSlider
            label={tr('曝光')}
            value={params.exposure}
            min={-4}
            max={4}
            step={0.05}
            precision={2}
            unit=" EV"
            track="exposure"
            disabled={disabled}
            onChange={exposure => onChange({ exposure })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <ColorGradientSlider
            label={tr('对比度')}
            value={params.contrast}
            min={-100}
            max={100}
            track="contrast"
            disabled={disabled}
            onChange={contrast => onChange({ contrast })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <ColorGradientSlider
            label={tr('亮度')}
            value={params.brightness}
            min={-100}
            max={100}
            track="exposure"
            disabled={disabled}
            onChange={brightness => onChange({ brightness })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          {mode === 'full' && (
            <>
              <ColorGradientSlider
                label={tr('高光')}
                value={params.highlights}
                min={-100}
                max={100}
                track="bipolar"
                disabled={disabled}
                onChange={highlights => onChange({ highlights })}
                onCommit={onCommit}
                onCancel={onCancel}
              />
              <ColorGradientSlider
                label={tr('阴影')}
                value={params.shadows}
                min={-100}
                max={100}
                track="bipolar"
                disabled={disabled}
                onChange={shadows => onChange({ shadows })}
                onCommit={onCommit}
                onCancel={onCancel}
              />
              <ColorGradientSlider
                label={tr('白场')}
                value={params.whites}
                min={-100}
                max={100}
                track="bipolar"
                disabled={disabled}
                onChange={whites => onChange({ whites })}
                onCommit={onCommit}
                onCancel={onCancel}
              />
              <ColorGradientSlider
                label={tr('黑场')}
                value={params.blacks}
                min={-100}
                max={100}
                track="bipolar"
                disabled={disabled}
                onChange={blacks => onChange({ blacks })}
                onCommit={onCommit}
                onCancel={onCancel}
              />
            </>
          )}
        </div>
      </div>

      <div className="irc-section-block">
        <div className="irc-section-title">{tr('色相与饱和度')}</div>
        <div className="irc-slider-stack">
          <ColorGradientSlider
            label={tr('饱和度')}
            value={params.saturation}
            min={-100}
            max={100}
            track="saturation"
            accentColor="#f97316"
            disabled={disabled}
            onChange={saturation => onChange({ saturation })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <ColorGradientSlider
            label={tr('自然饱和')}
            value={params.vibrance}
            min={-100}
            max={100}
            track="saturation"
            accentColor="#ec4899"
            disabled={disabled}
            onChange={vibrance => onChange({ vibrance })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          <ColorGradientSlider
            label={tr('色相')}
            value={params.hue}
            min={-180}
            max={180}
            unit="°"
            track="hue"
            disabled={disabled}
            onChange={hue => onChange({ hue })}
            onCommit={onCommit}
            onCancel={onCancel}
          />
        </div>
      </div>
    </div>
  )
})
