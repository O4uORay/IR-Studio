import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { AudioLines, Check, ChevronLeft, Film, ImageOff, Minus, X } from 'lucide-react'
import { useInterfaceLanguage } from '../../utils/uiLanguage.ts'
import { resolveUiLanguage, uiLanguages } from '../../utils/i18n/languages.ts'
import { formatBytes } from '../../utils/formatBytes'
import '../../styles/addAssets.css'

// Native views and offline previews share the same catalog and locale aliases.
export function addText(key: string, ...values: unknown[]) {
  const tag = typeof document === 'undefined' ? 'zh' : document.documentElement.lang
  const labels = uiLanguages[resolveUiLanguage(tag)].catalog()
  const text = labels && Object.hasOwn(labels,key) ? labels[key] : key
  let i = 0
  return values.length ? text.replace(/\{\}/g, () => String(values[i++])) : text
}

export function useAddText() {
  useInterfaceLanguage()
  return addText
}

export function AddAssetsHeader({title, onClose, onBack, detail}: {
  title: string; onClose: () => void; onBack?: () => void; detail?: ReactNode
}) {
  const t = useAddText()
  return <header className="ir-aa-header">
    {onBack && <button type="button" className="ir-aa-btn ghost" data-aa-back onClick={onBack}>
      <ChevronLeft size={15}/>{t('返回')}
    </button>}
    <h2>{title}</h2>
    {detail && <div className="ir-aa-header-detail">{detail}</div>}
    <button type="button" className="ir-aa-icon" data-aa-close onClick={onClose} aria-label={t('关闭')}>
      <X size={19}/>
    </button>
  </header>
}

export function AddCheck({checked}: {checked:boolean|'mixed'}) {
  return <span className="ir-aa-check" data-checked={checked} aria-hidden="true">
    {checked === 'mixed' ? <Minus size={14}/> : checked ? <Check size={14}/> : null}
  </span>
}

export type AddMedia = {
  name:string; kind:string; url?:string; parent?:string; bytes?:number
  coverUrl?:string; artist?:string; title?:string
  durationSec?:number; hasAlpha?:boolean; sameName?:boolean
}

function timeLabel(value?:number) {
  if (!value || !Number.isFinite(value) || value < 0) return ''
  const seconds = Math.floor(value)
  const minutes = Math.floor(seconds/60)
  const two = (n:number) => String(n).padStart(2,'0')
  return (minutes>=60 ? Math.floor(minutes/60)+':'+two(minutes%60) : two(minutes))+':'+two(seconds%60)
}

// Picker URLs are thumbnails. Only review URLs are authorized media streams.
export function AddMediaPreview({item, picker=false}: {item:AddMedia; picker?:boolean}) {
  const t = useAddText()
  const ref=useRef<HTMLSpanElement>(null)
  const [visible, show]=useState(false)
  const [failed, fail]=useState(false)
  const [seconds, measure]=useState<number>()
  const audio=item.kind==='audio'
  const stream=!picker && (item.kind==='video'||(audio&&!item.coverUrl&&item.durationSec==null))
  const image=picker?item.url:audio?item.coverUrl:item.kind==='image'?item.url:undefined
  const duration = timeLabel(item.durationSec ?? seconds)
  useEffect(()=>{
    const node = ref.current
    if (!stream || !item.url || !node) return
    if (typeof IntersectionObserver === 'undefined') { show(true); return }
    const observer=new IntersectionObserver(([entry])=>show(entry.isIntersecting))
    observer.observe(node)
    return ()=>observer.disconnect()
  },[stream, item.url])
  const onError = () => fail(true)
  const onLoadedMetadata = (e:SyntheticEvent<HTMLMediaElement>) => measure(e.currentTarget.duration)
  const fallback = item.kind==='audio' ? <AudioLines/> : item.kind==='video' ? <Film/> : <ImageOff/>
  const alpha = item.hasAlpha ?? (item.kind==='image' && /\.(png|webp|avif|gif)$/i.test(item.name))
  return <span ref={ref} className="ir-aa-thumb" data-alpha={alpha}>
    {(!image || failed) && <span className="ir-aa-thumb-fallback" data-picker-fallback>
      {fallback}{!audio && (failed || !item.url) && <small>{t('暂无预览')}</small>}
    </span>}
    {image && !failed && <img data-picker-cover={audio || undefined} src={image} loading="lazy" decoding="async"
      alt="" draggable={false} onError={onError}/>}
    {stream && visible && item.url && !failed && (item.kind==='video'
        ? <video src={item.url} muted playsInline preload="metadata" onError={onError} onLoadedMetadata={onLoadedMetadata}/>
        : <audio src={item.url} muted preload="metadata" onError={onError} onLoadedMetadata={onLoadedMetadata}/>)}
    {duration && <small className="ir-aa-duration">{duration}</small>}
  </span>
}

export function mediaTitle(item:AddMedia,badge?:string) {
  const song=[item.artist,item.title].filter(Boolean).join(' - ')
  return [item.name,song,item.parent,item.bytes!=null?formatBytes(item.bytes):'',badge].filter(Boolean).join('\n')
}

type CardProps = {
  item:AddMedia; checked:boolean|'mixed'; onToggle:(shift:boolean)=>void
  disabled?:boolean; badge?:string
}
export function AddMediaCard({item, checked, onToggle, disabled, badge}:CardProps) {
  const size = item.bytes != null && item.bytes >= 0 ? formatBytes(item.bytes) : ''
  const detail = [item.parent,size].filter(Boolean).join(' · ')
  const summary = mediaTitle(item,badge)
  return <div className="ir-aa-media" title={summary} data-entry-name={item.name} data-selected={checked}>
    <button type="button" data-aa-card
      className="ir-aa-media-choice" role="checkbox" disabled={disabled} aria-checked={checked}
      aria-label={summary} onClick={event=>onToggle(event.shiftKey)}>
      <span className="ir-aa-art">
        <AddMediaPreview key={item.url || item.name} item={item}/>
        <AddCheck checked={checked}/>
        <span className="ir-aa-meta"><strong>{item.name}</strong>{detail && <small>{detail}</small>}</span>
      </span>
      {(badge || item.sameName || size) && <span className="ir-aa-status">
        <small title={item.parent}>{item.sameName && item.parent ? item.parent.split(/[\\/]/).filter(Boolean).at(-1) : size}</small>
        {badge && <span>{badge}</span>}
      </span>}
    </button>
  </div>
}
