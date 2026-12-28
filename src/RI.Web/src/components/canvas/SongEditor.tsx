import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { pickCoverImage } from '../../bridge'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import type { Asset } from '../../types'
import { UNKNOWN_ALBUM_LABEL, UNKNOWN_ARTIST_LABEL, type NormalizedAudioTrack } from '../../utils/audioLibraryAggregation'
import { sanitizeAudioMetadataPatch, type AudioMetadataPatch } from '../../utils/audioMetadataEdit'

export function SongEditor({info, library, onSave, onClose}: {
  info: NormalizedAudioTrack
  library: () => readonly Asset[]
  onSave: (id:number, patch:AudioMetadataPatch) => Promise<boolean | void> | void
  onClose: () => void
}) {
  useUiLocale()

  const [metaDraft,setMetaDraft] = useState<AudioMetadataPatch>({
    title:info.title, artist:info.artist === UNKNOWN_ARTIST_LABEL ? '' : info.artist,
    album:info.album === UNKNOWN_ALBUM_LABEL ? '' : info.album
  })
  const [savingMeta,setSavingMeta] = useState(false)
  const [browse,setBrowse] = useState(false)
  const [query,setQuery] = useState('')
  const [limit,setLimit] = useState(36)
  const [error,setError] = useState('')
  const candidates = useMemo(() => browse ? library() : [], [browse, library])
  const images = useMemo(() => candidates.filter(a =>
    /\.(jpe?g|png|webp)$/i.test(a.path) && a.name.toLowerCase().includes(query.toLowerCase())), [candidates,query])
  const metadataBackdrop = useBackdropDismissal(() => { if (!savingMeta) onClose() })
  function select(coverPath:string|null) {
    setMetaDraft(old => ({...old,coverPath}))
    setError('')
    setBrowse(false)
  }
  async function handleSaveMetaEdit() {
    if (savingMeta) return
    setSavingMeta(true)
    try {
      if (await onSave(info.asset.id,sanitizeAudioMetadataPatch(metaDraft)) !== false) onClose()
      else setError(ui("保存失败，请检查歌曲与封面文件"))
    } finally { setSavingMeta(false) }
  }
  return (
        <div
          className="cs-vms-translation-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={ui("编辑歌曲信息")}
          {...metadataBackdrop}
        >
          <form
            className="cs-vms-translation-modal cs-vms-meta-modal"
            data-vms-meta-modal="true"
            onClick={e => e.stopPropagation()}
            onKeyDown={e => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.stopPropagation()
                onClose()
              }
            }}
            onSubmit={e => {
              e.preventDefault()
              void handleSaveMetaEdit()
            }}
          >
            <div className="cs-vms-translation-head">
              <div>
                <strong>{ui("编辑歌曲信息")}</strong>
                <span>{ui("保存后刷新本地歌词，联网匹配需单独确认。")}</span>
              </div>
              <button
                type="button"
                className="cs-vms-icon-btn"
                aria-label={ui("关闭歌曲信息编辑")}
                onClick={() => onClose()}
              >
                <X size={15} />
              </button>
            </div>

            <div className="cs-vms-meta-form-fields">
              <label className="cs-vms-meta-field">
                <span>{ui("歌名")}</span>
                <input
                  autoFocus
                  maxLength={200}
                  data-vms-meta-title="true"
                  aria-label={ui("歌曲名称")}
                  placeholder={ui("输入歌名")}
                  value={metaDraft.title}
                  onChange={e => {
                    const value = e.currentTarget.value
                    setMetaDraft(prev => ({ ...prev, title: value }))
                  }}
                />
              </label>
              <label className="cs-vms-meta-field">
                <span>{ui("歌手")}</span>
                <input
                  maxLength={200}
                  data-vms-meta-artist="true"
                  aria-label={ui("歌手名称")}
                  placeholder={ui("输入歌手（如：坂本龙一）")}
                  value={metaDraft.artist}
                  onChange={e => {
                    const value = e.currentTarget.value
                    setMetaDraft(prev => ({ ...prev, artist: value }))
                  }}
                />
              </label>
              <label className="cs-vms-meta-field">
                <span>{ui("专辑")}</span>
                <input
                  maxLength={200}
                  data-vms-meta-album="true"
                  aria-label={ui("专辑名称")}
                  placeholder={ui("输入专辑名称")}
                  value={metaDraft.album}
                  onChange={e => {
                    const value = e.currentTarget.value
                    setMetaDraft(prev => ({ ...prev, album: value }))
                  }}
                />
              </label>
            </div>

            <div className="ir-cover-actions">
              <span>{ui("更换封面")}</span>
              <button type="button" onClick={async () => {
                try {
                  const file = await pickCoverImage()
                  if (file) select(file.path)
                } catch { setError(ui("无法打开本地选图窗口")) }
              }}>{ui("本地文件")}</button>
              <button type="button" onClick={() => setBrowse(v => !v)}>{ui("IR 图库选图")}</button>
              <button type="button" onClick={() => select(null)}>{ui("恢复默认封面")}</button>
            </div>
            {browse && <>
              <input aria-label={ui("搜索图库")} placeholder={ui("搜索图库图片")} value={query}
                onChange={e => { setQuery(e.target.value); setLimit(36) }} />
              <div className="ir-cover-grid">
                {images.slice(0,limit).map(img => <button key={img.id} type="button" title={img.name}
                  onClick={() => select(img.path)}><img loading="lazy" src={img.thumbUrl} alt={img.name}/></button>)}
                {images.length > limit && <button type="button" onClick={() => setLimit(n => n + 36)}>{ui("更多")}</button>}
                {!images.length && <span>{ui("无可用图片")}</span>}
              </div>
            </>}
            {error || metaDraft.coverPath !== undefined ?
              <small role="status">{error || (metaDraft.coverPath?.split(/[\\/]/).pop() ?? ui("将恢复默认封面"))}</small> : null}
            <div className="cs-vms-translation-footer">
              <span className="cs-vms-translation-hint">{ui("所有视图同步更新")}</span>
              <div className="cs-vms-translation-footer-right">
                <button
                  type="button"
                  className="cs-vms-pill-btn"
                  disabled={savingMeta}
                  onClick={() => onClose()}
                >
                  {ui("取消")}
                </button>
                <button
                  type="submit"
                  className="cs-vms-pill-btn primary"
                  data-vms-meta-save="true"
                  disabled={savingMeta}
                >
                  {savingMeta ? ui("保存中...") : ui("保存并匹配歌词")}
                </button>
              </div>
            </div>
          </form>
        </div>
  )
}
