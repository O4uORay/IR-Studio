import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useEffect, useState } from 'react'
import { AudioLines, FileImage, Film, Heart, Sparkles } from 'lucide-react'
import type { Asset } from '../../types'
import { formatBytes } from '../../utils/formatBytes'
import { useExternalFileDrag } from '../../hooks/useExternalFileDrag'

export function AssetCard({ asset, selected, onSelect, onDoubleClick, onFavorite, onContext, onExternalDragError = () => undefined }: { asset: Asset; selected: boolean; onSelect: () => void; onDoubleClick: () => void; onFavorite: () => void; onContext: (x: number, y: number) => void; onExternalDragError?: (message: string) => void }) {
  useUiLocale()

  const [thumbnailFailed, setThumbnailFailed] = useState(false)
  const externalDrag = useExternalFileDrag(asset.id, onExternalDragError)
  useEffect(() => setThumbnailFailed(false), [asset.path, asset.thumbUrl, asset.modifiedAt])
  const showThumbnail = Boolean(asset.thumbUrl) && !thumbnailFailed
  const fallback = asset.kind === 'video' ? <Film/> : asset.kind === 'audio' ? <AudioLines/> : <FileImage/>

  return <article className={`asset-card ${selected ? 'selected' : ''}`} {...externalDrag} onClick={onSelect} onDoubleClick={onDoubleClick} onContextMenu={(e) => { e.preventDefault(); onContext(e.clientX, e.clientY) }}>
    <div className="asset-media">
      {showThumbnail ? <img src={asset.thumbUrl} alt={asset.name} loading="lazy" draggable={false} onError={() => setThumbnailFailed(true)}/> : <div className="asset-placeholder">{fallback}</div>}
      <span className="type-pill">{asset.extension.replace('.', '').toUpperCase()}</span>
      {asset.hasAi && <span className="ai-pill"><Sparkles size={12}/> AI</span>}
      <button className={`heart ${asset.favorite ? 'on' : ''}`} title={asset.favorite ? ui("取消收藏") : ui("收藏")} onClick={(e) => { e.stopPropagation(); onFavorite() }}><Heart size={19} fill={asset.favorite ? 'currentColor' : 'none'}/></button>
    </div>
    <div className="asset-caption"><strong title={asset.name}>{asset.name}</strong><span>{asset.width && asset.height ? `${asset.width} × ${asset.height} · ` : ''}{formatBytes(asset.sizeBytes)}</span></div>
  </article>
}
