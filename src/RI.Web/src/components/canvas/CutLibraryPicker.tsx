import { useEditorTheme } from './useEditorTheme'
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDownUp, AudioLines, Check, Clock3, ChevronRight, Disc3, Eye, EyeOff, Film, Folder, FolderOpen, Smartphone, ListFilter, FolderHeart, Heart, Image as Pic, Images, Maximize2, Minus, Search, X } from 'lucide-react'
import { getAudioMetadataBatch, invoke, onLibraryIndexChanged, onPrismPayload, prismReady, prismSetTitle, startWindowDrag } from '../../bridge'
import type { Asset, Snapshot } from '../../types'
import { buildPicker, filteredAssets, musicGroups, togglePick, type PickerNode, type PickerConfig, type PickerOrder, type PickerScope } from '../../utils/cutLibrary'
import { formatDuration, toRawMediaUrl } from '../../utils/colorAndMedia'
import { tr as localLabel, useInterfaceLanguage } from '../../utils/uiLanguage'
import { AdaptiveCardImage } from './AdaptiveCardImage'
import './cut-assets.css'

import { loadLocalAudioMetaOverrides } from '../../utils/audioMetadataEdit'
import { mergeTrackMetadata, type AudioMetaEntry } from '../../utils/audioLibraryAggregation'

type SourceData=ReturnType<typeof buildPicker>
const rootScopes:PickerScope[]=['all','image','video','audio','music','phone','recent','favorite']
const sourceUrl=(a:Asset)=>toRawMediaUrl(a.thumbUrl)??'https://ir-media.local/asset?path='+encodeURIComponent(a.path)
const badge={image:Pic,audio:AudioLines,video:Film}
function Thumb({asset:a,width,height}:{asset:Asset;width:number;height:number}){
  const I=badge[a.kind as keyof typeof badge]??Pic
  const icon=<I size={28} strokeWidth={1.35}/>
  return a.thumbUrl?<AdaptiveCardImage asset={a} baseUrl={a.thumbUrl} cardWidth={width} cardHeight={height} fallback={icon}/>:icon
}
function Preview({item,failed}:{item:Asset;failed:string}){
  const [err,setErr]=useState(false)
  const props={src:sourceUrl(item),onError:()=>setErr(true)}
  if(err)return <p role="alert">{failed}</p>
  if(item.kind==='audio')return <audio {...props} autoPlay controls/>
  if(item.kind==='video')return <video {...props} autoPlay controls/>
  return <img {...props} alt={item.name}/>
}
/** The picker shares the host's library, thumbnail quality logic and live metadata.
 * Selection is local to this visit. Only ordered IDs leave on confirmation. */
export default function CutLibraryPicker(){
  useEditorTheme(window.__IR_EDITOR_OWNER__ ?? 'cut')
  const english=useInterfaceLanguage()==='en'
  const t=(zh:string,en:string)=>english?en:localLabel(zh)
  const [source,setSource]=useState<SourceData>()
  const [scope,change]=useState<PickerScope>('all')
  const [type,setType]=useState<'all'|'image'|'video'|'audio'>('all')
  const [expanded,expand]=useState(new Set<PickerScope>(['music']))
  const [collection,chooseCollection]=useState('')
  const [musicMeta,setMeta]=useState<Record<string,AudioMetaEntry>>(loadLocalAudioMetaOverrides)
  const [query,search]=useState('')
  const [order,sort]=useState<PickerOrder>('default')
  const [size,scale]=useState(168)
  const [selected,setSelected]=useState(new Set<number>())
  const [preview,setPreview]=useState<number>()
  const [err,fail]=useState(''),[busy,lock]=useState(false)
  const [viewport,measure]=useState({width:0,height:0,top:0})
  const rail=useRef<HTMLDivElement>(null),anchor=useRef<number|undefined>(undefined)
  const prior=useRef<{before:Set<number>;id:number}|null>(null)
  const close=()=>{if(!busy)void invoke('windowClose')}
  useEffect(()=>{
    let live=true,serial=0
    async function load(){
      const num=++serial
      try{
        const [snap,settings]=await Promise.all([invoke<Snapshot>('getSnapshot'),invoke<PickerConfig>('getUiSettings')])
        if(!live||num!==serial)return
        const incoming=buildPicker(snap,settings)
        change(current=>{
          if(rootScopes.includes(current)?!incoming.hidden.has(current):current==='smart'?!incoming.hidden.has('music'):incoming.nodes.some(node=>node.key===current))return current
          return rootScopes.find(key=>!incoming.hidden.has(key))??incoming.nodes.find(n=>!n.parent)?.key??'all'
        })
        prior.current=null
        setSource(incoming);fail('')
        setSelected(ids=>new Set([...ids].filter(id=>incoming.byId.has(id))))
        setPreview(id=>id!==undefined&&incoming.byId.has(id)?id:undefined)
      }catch(e){if(live&&serial===num){setSource(undefined);fail((e as Error).message)}}
    }
    // A picker window may outlive changes in the gallery. Hide obsolete
    // results and cancel any outstanding read before fetching fresh settings.
    let timer=0,presented=false
    const refresh=()=>{
      ++serial
      setSource(undefined);setPreview(undefined)
      clearTimeout(timer);timer=window.setTimeout(load,60)
    }
    const off=onLibraryIndexChanged(refresh), payload=onPrismPayload(()=>{
      if(presented)refresh()
      presented=true
    })
    queueMicrotask(()=>{if(live){void prismSetTitle(t('IR 素材库 · 选择素材','IR Library · Select media')).catch(()=>{});void prismReady().catch(()=>{});void load()}})
    return ()=>{live=false;clearTimeout(timer);off();payload()}
  },[])
  const term=useDeferredValue(query)
  const smart=scope==='smart'
  // Only the music detail requests track tags, keeping library startup independent of audio I/O.
  useEffect(()=>{
    if(!source||!smart)return
    const members=source.groups.get('music')??[]
    const local=loadLocalAudioMetaOverrides()
    let active=true
    async function read(){
      const metadata:Record<string,AudioMetaEntry>={}
      for(let i=0;active&&i<members.length;i+=160){
        const batch=await getAudioMetadataBatch(members.slice(i,i+160).map(a=>a.id))
        Object.assign(metadata,batch)
      }
      if(active)setMeta(mergeTrackMetadata(local,metadata,local))
    }
    void read().catch(()=>{if(active)setMeta(local)})
    return ()=>{active=false}
  },[source,smart])
  const music=useMemo(()=>source&&smart?musicGroups(source,musicMeta):undefined,[source,smart,musicMeta])
  const collectionRows=useMemo(()=>{
    if(!music||!collection)return undefined
    if(collection==='pending')return music.pending.map(t=>t.asset)
    return [...music.artists,...music.albums,...music.singles].find(g=>g.id===collection)?.tracks.map(t=>t.asset)
  },[music,collection])
  const list=useMemo(()=>filteredAssets(collectionRows??source?.groups.get(scope)??[],term,order,type),[source,term,order,scope,type,collectionRows])
  useLayoutEffect(()=>{
    const el=rail.current!
    const read=()=>measure({width:el.clientWidth,height:el.clientHeight,top:el.scrollTop})
    const obs=new ResizeObserver(read);obs.observe(el);read()
    return ()=>obs.disconnect()
  },[])
  useLayoutEffect(()=>{const el=rail.current!;el.scrollTop=0;anchor.current=undefined;measure(s=>({...s,top:0}))},[scope,term,order,type,collection])
  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if(e.isComposing)return
      if(e.key==='Escape'){e.preventDefault();if(preview!==undefined)setPreview(undefined);else close()}
      if(preview!==undefined&&['ArrowLeft','ArrowRight'].includes(e.key)&&!(e.target as HTMLElement)?.matches('audio,video')){
        e.preventDefault()
        const next=list.findIndex(a=>a.id===preview)+(e.key==='ArrowLeft'?-1:1)
        if(list[next])setPreview(list[next].id)
      }
    }
    window.addEventListener('keydown',onKey)
    return ()=>window.removeEventListener('keydown',onKey)
  },[busy,preview,list])
  async function confirm(){
    if(!selected.size||busy||!source)return
    lock(true)
    try{await invoke('cutLibraryConfirm',{ids:[...selected]})}
    catch(e){fail((e as Error).message);lock(false)}
  }
  const cols=Math.max(1,Math.floor((viewport.width-4)/(size+12)))
  const cw=Math.max(1,Math.floor((viewport.width-28-(cols-1)*12)/cols)),ch=Math.round(cw*.86),rh=ch+39
  const begin=Math.max(0,Math.floor(viewport.top/rh)-1)*cols
  const end=Math.min(list.length,Math.ceil((viewport.top+viewport.height+2*rh)/rh)*cols)
  const current=preview!==undefined?source?.byId.get(preview):undefined
  const tree=useMemo(()=>{
    const lookup=new Map<PickerScope,PickerNode>(),children=new Map<PickerScope,PickerNode[]>()
    const albums:PickerNode[]=[],folders:PickerNode[]=[],custom:PickerNode[]=[]
    for(const n of source?.nodes??[]){
      lookup.set(n.key,n)
      if(n.parent){
        const list=children.get(n.parent)??[]
        list.push(n)
        children.set(n.parent,list)
      }else (n.section==='folder'?folders:n.section==='custom'?custom:albums).push(n)
    }
    return {lookup,children,albums,folders,custom}
  },[source])
  const names:Partial<Record<PickerScope,string>>={
    all:t('全部素材','All media'),image:t('图像','Images'),video:t('视频','Videos'),audio:t('音频','Audio'),
    music:t('音乐','Music'),smart:t('歌手与专辑','Artists & albums'),phone:'Phone',favorite:t('收藏夹','Favorites'),recent:t('最近浏览','Recent')
  }
  const icons:Partial<Record<PickerScope,typeof Pic>>={all:Images,image:Pic,video:Film,audio:AudioLines,music:Disc3,smart:Disc3,phone:Smartphone,favorite:Heart,recent:Clock3}
  function go(key:PickerScope){
    change(key);setType('all');chooseCollection('');search('')
  }
  function toggle(key:PickerScope){
    expand(prev=>{
      const next=new Set(prev)
      if(next.has(key))next.delete(key);else next.add(key)
      return next
    })
  }
  function nav(key:PickerScope,depth=0):ReactNode{
    if(source?.hidden.has(key))return null
    const node=tree.lookup.get(key),label=node?.name??names[key]??''
    const open=expanded.has(key),children=tree.children.get(key)
    const has=key==='music'||!!children?.length
    const I=icons[key]??(node?.section==='custom'?ListFilter:node?.section==='folder'?(open?FolderOpen:Folder):FolderHeart)
    const tip=node?.muted?t('已从汇总隐藏，点击可浏览','Excluded from summaries. Select to browse.'):''
    return <div key={key}>
      <div className="irp-row" style={{paddingLeft:Math.min(depth,5)*10}}>
        {has?<button className="irp-toggle" data-expand={key} aria-expanded={open}
          aria-label={(open?t('收起','Collapse '):t('展开','Expand '))+label} onClick={()=>toggle(key)}><ChevronRight size={13}/></button>:<i/>}
        <button title={tip?label+' · '+tip:label} data-scope={key} aria-pressed={scope===key} onClick={()=>go(key)}>
          {node?.muted?<EyeOff size={14}/>:<I size={15}/>}<span>{label}</span><small>{source?.groups.get(key)?.length??0}</small>
        </button>
      </div>
      {open&&key==='music'&&nav('smart',depth+1)}
      {open&&children?.map(child=>nav(child.key,depth+1))}
    </div>
  }
  const trail:PickerScope[]=[]
  for(let k:PickerScope|undefined=scope;k&&!trail.includes(k);k=k==='smart'?'music':tree.lookup.get(k)?.parent)trail.unshift(k)
  function itemTitle(a:Asset){
    const where=a.phoneAlbumKey?tree.lookup.get(`phone:${a.phoneAlbumKey}`)?.name??'Phone':a.path
    return a.name+' · '+where
  }
  return <div className="ir-pick" data-cut-picker="true">
    <header onMouseDown={e=>{if(e.button===0&&!(e.target as HTMLElement).closest('button'))void startWindowDrag()}}
      onDoubleClick={e=>{if(!(e.target as HTMLElement).closest('button'))void invoke('windowMaximize')}}>
      <Images size={18}/><strong>{t('IR 素材库','IR Library')}</strong><span>{t('选择素材','Select media')}</span>
      <button aria-label={t('最小化','Minimize')} onClick={()=>void invoke('windowMinimize')}><Minus/></button>
      <button aria-label={t('最大化','Maximize')} onClick={()=>void invoke('windowMaximize')}><Maximize2/></button>
      <button aria-label={t('关闭','Close')} onClick={close}><X/></button>
    </header>
    <div className="irp-center">
      <aside>
        <h4>{t('资源库','Library')}</h4>
        {rootScopes.map(key=>nav(key))}
        {tree.custom.map(n=>nav(n.key))}
        {!!tree.albums.length&&<><h4>{t('分类相册','Albums')}</h4>{tree.albums.map(n=>nav(n.key))}</>}
        {!!tree.folders.length&&<><h4>{t('素材文件夹','Folders')}</h4>{tree.folders.map(n=>nav(n.key))}</>}
      </aside>
      <section>
        <nav>
          <label><Search size={15}/><input type="search" aria-label={t('搜索素材','Search media')} placeholder={t('搜索文件名、歌手或专辑','Search file, artist or album')} value={query} onChange={e=>search(e.target.value)}/><small>{list.length}</small></label>
          {!['image','video','audio','smart','music'].includes(scope)&&<select value={type} aria-label={t('类型','Type')} onChange={e=>setType(e.target.value as typeof type)}>
            <option value="all">{t('全部类型','All types')}</option><option value="image">{t('图像','Images')}</option><option value="video">{t('视频','Video')}</option><option value="audio">{t('音频','Audio')}</option>
          </select>}
          <ArrowDownUp size={14}/><select value={order} aria-label={t('排序','Sort')} onChange={e=>sort(e.target.value as PickerOrder)}>
            <option value="default">{t('默认顺序','Default')}</option><option value="new">{t('最新修改','Newest')}</option><option value="old">{t('最早修改','Oldest')}</option>
            <option value="name">{t('文件名','Name')}</option><option value="size">{t('文件大小','Size')}</option>
          </select>
          <input type="range" aria-label={t('卡片大小','Card size')} min={112} max={288} step={8} value={size} onChange={e=>scale(+e.target.value)}/>
        </nav>
        <div className="irp-breadcrumb">
          <div>{trail.map((key,i)=><span key={key}>
            {i>0&&<ChevronRight size={12}/>}
            <button onClick={()=>go(key)} aria-current={key===scope?'location':undefined} title={tree.lookup.get(key)?.name??names[key]}>
              {tree.lookup.get(key)?.name??names[key]}
            </button>
          </span>)}</div>
          {music&&<select aria-label={t('歌手与专辑','Artists & albums')} value={collectionRows?collection:''} onChange={e=>chooseCollection(e.target.value)}>
            <option value="">{t('全部音乐','All music')}</option>
            {([['artists',t('歌手','Artists')],['albums',t('专辑','Albums')],['singles',t('单曲','Singles')]] as const).map(([kind,label])=>
              !!music[kind].length&&<optgroup key={kind} label={label}>{music[kind].map(g=>
                <option key={g.id} value={g.id}>{g.name}{kind!=='artists'&&g.tracks[0]?' · '+g.tracks[0].artist:''} ({g.tracks.length})</option>
              )}</optgroup>)}
            {!!music.pending.length&&<option value="pending">{t('待整理','Unsorted')} ({music.pending.length})</option>}
          </select>}
        </div>
        <div ref={rail} className="irp-scroll" onScroll={e=>measure({...viewport,top:e.currentTarget.scrollTop})}>
          {err&&<p role="alert">{err}</p>}
          {!err&&!list.length&&<p>{source?t('未找到匹配的素材','No matching media'):t('正在读取素材库…','Reading library…')}</p>}
          <div className="irp-wall" style={{height:Math.ceil(list.length/cols)*rh}}>
            {list.slice(begin,end).map((a,j)=>{
              const i=begin+j,on=selected.has(a.id)
              return <button className="irp-item" key={a.id} data-picker-id={a.id} title={itemTitle(a)} aria-pressed={on}
                style={{width:cw,height:rh-10,left:(i%cols)*(cw+12),top:Math.floor(i/cols)*rh}}
                onClick={e=>{
                  if(e.detail===2&&prior.current?.id===a.id){setSelected(prior.current.before);setPreview(a.id);return}
                  prior.current={before:selected,id:a.id}
                  setSelected(togglePick(selected,list,i,anchor.current,e.shiftKey))
                  if(!e.shiftKey)anchor.current=a.id
                }} onKeyDown={e=>{if(e.key===' '&&!e.repeat){e.preventDefault();setPreview(a.id)}}}>
                  <span className="irp-art" style={{height:ch}}>
                    <Thumb asset={a} width={cw} height={ch}/>
                    <b>{on&&<Check size={14}/>}</b>
                    {a.kind!=='image'&&<small>{a.kind==='video'?<Film size={12}/>:<AudioLines size={12}/>}{a.durationSec?formatDuration(a.durationSec):''}</small>}
                    <span className="irp-eye" title={t('预览','Preview')} onClick={e=>{e.stopPropagation();setPreview(a.id)}}><Eye size={14}/></span>
                  </span>
                  <span className="irp-name">{a.name}</span>
              </button>
            })}
          </div>
        </div>
      </section>
    </div>
    <footer>
      <strong>{t('已选择','Selected')} {selected.size}</strong>
      <div className="irp-picked">{[...selected].slice(-12).map(id=>{
        const a=source?.byId.get(id);if(!a)return null
        return <button key={id} title={t('移除 ','Remove ')+itemTitle(a)} onClick={()=>{const next=new Set(selected);next.delete(id);setSelected(next)}}><Thumb asset={a} width={38} height={38}/><i><X size={14}/></i></button>
      })}</div>
      <button disabled={!selected.size||busy} onClick={()=>setSelected(new Set())}>{t('清空选择','Clear')}</button>
      <button onClick={close} disabled={busy}>{t('取消','Cancel')}</button>
      <button className="irp-primary" data-confirm-cut-library disabled={!selected.size||busy||!source} onClick={confirm}>{busy?t('导入中…','Importing…'):t('确认导入','Import selection')}</button>
    </footer>
    {current&&<div className="irp-preview" role="dialog" aria-modal="true" aria-label={current.name} onClick={e=>{if(e.currentTarget===e.target)setPreview(undefined)}}>
      <button className="irp-close" onClick={()=>setPreview(undefined)} aria-label={t('关闭预览','Close preview')}><X/></button>
      <Preview key={current.id} item={current} failed={t('当前格式无法预览','Cannot preview this format')}/>
      <div><span>{current.name}</span><button aria-pressed={selected.has(current.id)} onClick={()=>{
        const next=new Set(selected);if(next.has(current.id))next.delete(current.id);else next.add(current.id);setSelected(next)
      }}>{selected.has(current.id)?t('取消选择','Deselect'):t('选择','Select')}</button></div>
    </div>}
  </div>
}

