import { tr, useInterfaceLanguage } from '../../../utils/uiLanguage'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Plus, Search, Star, Trash2, Upload } from 'lucide-react'
import { BUILTIN_PRESETS, type AnyEffectNode, type EditorPreset } from '../../../utils/imageEffects'
import { loadFavoritePresetIds, saveFavoritePresetIds } from '../../../utils/prismHandoff'
import type { LutRegistry } from '../../../utils/imageCpuPipeline'
import type { ProPreviewSession } from '../../../utils/imageEditing'

interface PresetBrowserProps {
  source: HTMLImageElement | undefined
  previewSession: ProPreviewSession
  lutRegistry: LutRegistry
  userPresets: readonly EditorPreset[]
  currentEffects: readonly AnyEffectNode[]
  activePresetId: string | null
  onApplyPreset: (preset: EditorPreset) => void
  onSaveUserPreset: (name: string) => void
  onDeleteUserPreset: (id: string) => void
  onExportPreset: (preset: EditorPreset) => void
  onImportPreset: () => void
  disabled?: boolean
}

const PRESET_CATS = [
  { key: 'all', label: '全部' },
  { key: 'cinema', label: '电影感' },
  { key: 'film', label: '胶片' },
  { key: 'portrait', label: '人像' },
  { key: 'moody', label: '暗调' },
  { key: 'mono', label: '黑白' },
  { key: 'cyber', label: '赛博' },
  { key: 'user', label: '我的' }
] as const

/**
 * Left Preset / Looks Browser with real-time GPU-rendered thumbnails generated from the current open photo.
 * Batches thumbnail rendering via requestAnimationFrame to guarantee zero main-stage stutter.
 */
export const PresetBrowser = memo(function PresetBrowser({
  source,
  previewSession,
  lutRegistry,
  userPresets,
  currentEffects,
  activePresetId,
  onApplyPreset,
  onSaveUserPreset,
  onDeleteUserPreset,
  onExportPreset,
  onImportPreset,
  disabled = false
}: PresetBrowserProps) {
  const language = useInterfaceLanguage()
  const [category, setCategory] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [savingName, setSavingName] = useState<string | null>(null)
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({})
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => loadFavoritePresetIds())
  const renderRunRef = useRef(0)

  const toggleFavorite = (id: string) => {
    setFavoriteIds(prev => {
      const next = prev.includes(id) ? prev.filter(x => x !== id) : [id, ...prev]
      saveFavoritePresetIds(next)
      return next
    })
  }

  const allPresets = useMemo(() => [...userPresets, ...BUILTIN_PRESETS], [userPresets])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allPresets.filter(p => {
      if (category !== 'all' && p.category !== category) return false
      if (q && !(p.builtIn ? tr(p.name) : p.name).toLowerCase().includes(q) && !p.name.toLowerCase().includes(q) && !(p.builtIn ? tr(p.description) : p.description).toLowerCase().includes(q)) return false
      return true
    })
  }, [allPresets, category, query, language])

  // Render live thumbnails from current opened photo in tiny rAF slices
  useEffect(() => {
    if (!source) {
      setThumbUrls({})
      return
    }
    const runId = ++renderRunRef.current
    const maxDim = 156
    const scale = Math.min(1, maxDim / Math.max(source.naturalWidth, source.naturalHeight))
    const tw = Math.max(1, Math.round(source.naturalWidth * scale))
    const th = Math.max(1, Math.round(source.naturalHeight * scale))

    const baseThumb = document.createElement('canvas')
    baseThumb.width = tw
    baseThumb.height = th
    const bctx = baseThumb.getContext('2d')
    if (!bctx) return
    bctx.imageSmoothingQuality = 'high'
    bctx.drawImage(source, 0, 0, tw, th)

    const outThumb = document.createElement('canvas')
    outThumb.width = tw
    outThumb.height = th

    let idx = 0
    let rafId = 0
    const list = allPresets

    const step = () => {
      if (renderRunRef.current !== runId) {
        baseThumb.width = baseThumb.height = 0
        outThumb.width = outThumb.height = 0
        return
      }
      const batchEnd = Math.min(list.length, idx + 2)
      const batch: Record<string, string> = {}
      for (; idx < batchEnd; idx++) {
        const preset = list[idx]
        try {
          previewSession.renderThumbnail(outThumb, baseThumb, preset.effects, lutRegistry)
          batch[preset.id] = outThumb.toDataURL('image/jpeg', 0.82)
        } catch {
          // Keep thumbnail resilient if any LUT is missing
        }
      }
      if (Object.keys(batch).length) {
        setThumbUrls(prev => ({ ...prev, ...batch }))
      }
      if (idx < list.length) {
        rafId = requestAnimationFrame(step)
      } else {
        baseThumb.width = baseThumb.height = 0
        outThumb.width = outThumb.height = 0
      }
    }

    rafId = requestAnimationFrame(step)
    return () => {
      renderRunRef.current += 1
      cancelAnimationFrame(rafId)
      baseThumb.width = baseThumb.height = 0
      outThumb.width = outThumb.height = 0
    }
  }, [source, allPresets, previewSession, lutRegistry])

  const isPortraitSource = Boolean(source && source.naturalHeight > source.naturalWidth * 1.08)

  return (
    <aside className={`iep-preset-panel ${isPortraitSource ? 'is-portrait-thumbs' : ''}`} aria-label={tr('外观预设')} data-preset-panel="true">
      <div className="iep-panel-head">
        <strong>{filtered.length} / {allPresets.length}</strong>
        <div className="iep-panel-head-ops">
          <button
            type="button"
            className="sk-btn iep-soft-btn"
            disabled={disabled || currentEffects.length === 0}
            title={tr('将当前效果链保存为我的预设')}
            data-save-preset-trigger="true"
            onClick={() => setSavingName(`${language === "en" ? "Look" : tr("我的外观")} ${userPresets.length + 1}`)}
          >
            <Plus size={13} />{tr('存预设')}
          </button>
          <button
            type="button"
            className="sk-btn sk-icon-only"
            disabled={disabled}
            title={tr('导入 .json 外观预设')}
            aria-label={tr('导入外观预设')}
            onClick={onImportPreset}
          >
            <Upload size={13} />
          </button>
        </div>
      </div>

      {savingName !== null && (
        <form
          className="iep-preset-save-form"
          onSubmit={e => {
            e.preventDefault()
            const trimmed = savingName.trim()
            if (trimmed) {
              onSaveUserPreset(trimmed)
              setSavingName(null)
              setCategory('user')
            }
          }}
        >
          <input
            type="text"
            value={savingName}
            maxLength={40}
            placeholder={tr('输入预设名称…')}
            autoFocus
            onChange={e => setSavingName(e.currentTarget.value)}
          />
          <button type="submit" className="ie-primary" disabled={!savingName.trim()}>{tr('保存')}</button>
          <button type="button" onClick={() => setSavingName(null)}>{tr('取消')}</button>
        </form>
      )}

      <div className="iep-preset-search">
        <Search size={13} />
        <input
          type="search"
          placeholder={tr('搜索外观预设…')}
          value={query}
          onChange={e => setQuery(e.currentTarget.value)}
          aria-label={tr('搜索外观预设')}
        />
      </div>

      <div className="prism-look-browser">
      <div className="iep-preset-cats" aria-orientation="vertical" role="tablist" aria-label={tr('预设分类')}>
        {PRESET_CATS.map(c => (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={category === c.key}
            className={`sk-btn iep-cat-chip ${category === c.key ? 'active' : ''}`}
            onClick={() => setCategory(c.key)}
          >
            <span>{tr(c.label)}</span><small>{c.key === "all" ? allPresets.length : allPresets.filter(item => item.category === c.key).length}</small>
          </button>
        ))}
      </div>

      <div key={category} className={`iep-preset-grid ${isPortraitSource ? 'is-portrait-thumbs' : ''}`}>
        {filtered.length === 0 ? (
          <p className="iep-preset-empty">{tr('当前分类暂无匹配预设')}</p>
        ) : (
          filtered.map(preset => {
            const active = activePresetId === preset.id
            const thumb = thumbUrls[preset.id]
            return (
              <div
                key={preset.id}
                className={`iep-preset-card ${active ? 'is-active' : ''}`}
                data-preset-id={preset.id}
              >
                <button
                  type="button"
                  className="iep-preset-apply"
                  disabled={disabled}
                  title={preset.builtIn ? tr(preset.description) : preset.description}
                  onClick={() => onApplyPreset(preset)}
                >
                  <div className="iep-preset-thumb">
                    {thumb ? (
                      <img src={thumb} alt={preset.builtIn ? tr(preset.name) : preset.name} draggable={false} />
                    ) : (
                      <span className="iep-preset-thumb-placeholder" />
                    )}
                  </div>
                  <span className="iep-preset-name">{preset.builtIn ? tr(preset.name) : preset.name}</span>
                </button>
                <div className="iep-preset-user-ops">
                  {preset.id !== 'preset-clean-reset' && (
                    <button
                      type="button"
                      className={favoriteIds.includes(preset.id) ? 'is-fav' : ''}
                      title={favoriteIds.includes(preset.id) ? tr('取消收藏（从查看器快捷预设移除）') : tr('收藏预设（同步至图片查看器快捷预设）')}
                      onClick={e => { e.stopPropagation(); toggleFavorite(preset.id) }}
                    >
                      <Star size={11} fill={favoriteIds.includes(preset.id) ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  {!preset.builtIn && (
                    <>
                      <button
                        type="button"
                        title={tr('导出此预设为 .json')}
                        onClick={() => onExportPreset(preset)}
                      >
                        <Download size={11} />
                      </button>
                      <button
                        type="button"
                        title={tr('删除此预设')}
                        onClick={() => onDeleteUserPreset(preset.id)}
                      >
                        <Trash2 size={11} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
      </div>
    </aside>
  )
})
