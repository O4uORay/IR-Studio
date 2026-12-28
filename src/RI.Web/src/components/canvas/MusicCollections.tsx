import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useMemo, useState } from 'react'
import { ArrowLeft, Disc3, Pencil, Play } from 'lucide-react'
import type { Asset } from '../../types'
import type { AudioMetaEntry } from '../../utils/audioLibraryAggregation'
import { aggregateMusic, type Collection, type Track } from '../../utils/audioSmartAggregation'
import { computeCardTilt, formatCardTiltTransform } from '../../utils/cardTilt3d'
import type { CategoryAlbum } from '../../utils/categoryAlbums'
import { formatDuration } from '../../utils/colorAndMedia'
import { SongEditor } from './SongEditor'
import { createPortal } from 'react-dom'
import '../../styles/music-collections.css'

export function Sleeve({name,tracks}:{name:string;tracks:Track[]}) {
  const urls = [...new Set(tracks.flatMap(t => t.sources))]
  const [bad,setBad] = useState<string[]>([])
  const url = urls.find(src => !bad.includes(src))
  const hash = [...name].reduce((h,c) => (Math.imul(h,31)+c.charCodeAt(0)) >>> 0, 13)
  return <span className="ir-sleeve" style={{ backgroundColor:['#e7d4b7','#bbc6b8','#d9b9ab','#c0c8ce','#d6cfbc','#b8bdb4'][hash%6] }}>
    <small>IR　/　{String(hash%1000).padStart(3,'0')}</small><strong>{name}</strong>
    {url && <img loading="lazy" alt="" src={url} onError={()=>setBad(old=>[...old,url])}/>}
  </span>
}

export function MusicCollections({assets,meta,covers,groups,library,onSave,onPlay}:{
  assets:Asset[];meta:Record<string,AudioMetaEntry>;covers:Record<string,string>;groups:CategoryAlbum[]
  library:()=>readonly Asset[];onSave:Parameters<typeof SongEditor>[0]['onSave']
  onPlay:(queue:Asset[],track:Asset,expand:boolean)=>void
}) {
  useUiLocale()

  const [artist,setArtist]=useState(false)
  const [filter,setFilter]=useState(ui("全部"))
  const [selected,select]=useState('')
  const [editing,edit]=useState<Track>()
  const model=useMemo(()=>aggregateMusic(assets,meta,covers,groups),[assets,meta,covers,groups])
  const {albums,singles,artists,pending}=model
  const detail=selected==='pending' ? {name:ui("待整理"),tracks:pending} :
    [...albums,...singles,...artists].find(g=>g.id===selected)
  function wall(title:string,items:Collection[]) {
    if (!items.length) return null
    return <section><h3>{title} <small>{items.length}</small></h3>
      <div className="ir-records">{items.map(g=><button className={artist?'artist':'album'} key={g.id}
        onClick={()=>select(g.id)}
        onPointerMove={e=>{
          const {targetRx:x,targetRy:y,targetRz:z}=computeCardTilt(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect())
          e.currentTarget.style.transform=formatCardTiltTransform(x*.46,y*.46,z*.46)
        }} onPointerLeave={e=>e.currentTarget.style.transform=''}>
        <Sleeve name={g.name} tracks={g.tracks}/><b title={g.name}>{g.name}</b>
        <small>{g.manual?ui("自建 · "):artist?'':(g.tracks[0]?.artist ?? '')+' · '}{g.tracks.length} {ui("首")}</small>
      </button>)}</div>
    </section>
  }
  const tracks=detail?.tracks ?? []
  const play=(track:Track,expand=false)=>onPlay(tracks.map(t=>t.asset),track.asset,expand)
  return <div className="ir-music" key={selected}>
    {detail ? <>
      <button className="ir-return" onClick={()=>select('')}><ArrowLeft size={15}/>{ui("歌手与专辑　/")}　{detail.name}</button>
      <header><Sleeve name={detail.name} tracks={tracks}/><div><h2>{detail.name}</h2>
        <p>{tracks.length} {ui("首　·")}　{tracks.length && tracks.every(t=>t.durationSec) ? formatDuration(tracks.reduce((n,t)=>n+(t.durationSec??0),0)) : '—'}</p>
        <nav><button disabled={!tracks.length} onClick={()=>play(tracks[0])}><Play size={14}/>{ui("播放全部")}</button>
          <button disabled={!tracks.length} onClick={()=>play(tracks[0],true)}><Disc3 size={15}/>{ui("展开音乐台")}</button></nav>
      </div></header>
      {tracks.map((t,index)=><div className="ir-track" key={t.asset.id}>
        <small>{String(index+1).padStart(2,'0')}</small><Sleeve tracks={[t]} name={t.title}/>
        <button onClick={()=>play(t)}>{t.title}</button><span>{t.artist}</span>
        <small>{t.durationSec ? formatDuration(t.durationSec) : '—'}</small>
        <button aria-label={ui("编辑歌曲信息")} data-tip={ui("编辑歌曲信息")} onClick={()=>edit(t)}><Pencil size={14}/></button>
      </div>)}
      {!tracks.length && <p>{ui("暂无曲目")}</p>}
    </> : <>
      <div className="ir-music-head">
        <nav>{[ui("专辑"),ui("歌手")].map((label,i)=><button key={label} aria-pressed={artist===!!i}
          onClick={()=>setArtist(!!i)}>{label}</button>)}</nav>
        <small>{assets.length} {ui("首　·")}　{albums.length+singles.length} {ui("张专辑　·")}　{artists.length} {ui("位歌手")}</small>
        <button onClick={()=>select('pending')}>{ui("待整理 (")}{pending.length} {ui("首)")}</button>
      </div>
      {artist ? wall(ui("歌手"),artists) : <>
        <div className="ir-filters">{[ui("全部"),ui("完整专辑"),ui("单曲")].map(x=><button key={x} aria-pressed={filter===x} onClick={()=>setFilter(x)}>{x}</button>)}</div>
        {filter!=='单曲' && wall(ui("精选专辑"),albums)}
        {filter!=='完整专辑' && wall(ui("单曲 / Singles"),singles)}
      </>}
      {!assets.length && <p>{ui("在音频中右键选择「归入音乐」，即可在这里整理唱片。")}</p>}
    </>}
    {editing && createPortal(<div className="ir-edit-layer"><SongEditor info={editing} library={library}
      onSave={onSave} onClose={()=>edit(undefined)}/></div>,document.body)}
  </div>
}
