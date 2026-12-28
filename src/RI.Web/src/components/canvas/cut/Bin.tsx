import { tr as ui } from '../../../utils/uiLanguage.ts'
import {useState,type DragEvent} from 'react'
import {AudioLines,Film,Image,Search,CornerDownLeft,FolderInput,Unlink2,FileUp,FileDown,Plus} from 'lucide-react'
import {BrandMark06} from '../../../themes/BrandMark06'
import '../cut-assets.css'
import {invoke} from '../../../bridge'
import {formatTimecode} from '../../../utils/srtSubtitles'
import {type Kind,type Media} from './types'
import {kindNames} from './project'
const icons={audio:AudioLines,video:Film,image:Image}
type Props={media:Media[];pick:()=>void;library:()=>void;add:(kind:Kind|'caption',m?:Media)=>void;relink:(m:Media)=>void;srt:(save:boolean)=>void;notice:(s:string)=>void}
export const dragType='application/x-ir-cut'
export function openLibrary(notice:Props['notice']){
  void invoke('cutLibraryOpen').catch(e=>notice(e.message))
}
export function startAssetDrag(e:DragEvent,data:{kind?:string;id?:string}){
  e.dataTransfer.setData(dragType,JSON.stringify(data));e.dataTransfer.effectAllowed='copy'
}
export default function Bin({media,pick,library,add,relink,srt}:Props){
  const [query,search]=useState('')
  const visible=media.filter(m=>m.name.toLowerCase().includes(query.toLowerCase()))
  return <section className="cut-assets">
    <label className="cut-search"><Search/><input type="search" placeholder={ui("搜索项目素材")} value={query} onChange={e=>search(e.target.value)}/><span>{visible.length}</span></label>
    <div className="cut-items">
      {!media.length&&<button className="cut-empty" onClick={pick}><FolderInput size={28}/><b>{ui("导入素材")}</b><span>{ui("或拖入视频、图片、音频")}</span></button>}
      {visible.map(m=>{
        const I=icons[m.kind]
        return <button key={m.id} draggable={!m.missing} onDragStart={e=>startAssetDrag(e,{id:m.id})} data-cut-media={m.id}
          onClick={()=>m.missing?relink(m):add(m.kind,m)} title={(m.missing?ui("重新链接"):ui("在播放头插入"))+' · '+m.name}>
          {m.thumb?<img src={m.thumb}/>:<I/>}<span>{m.name}<small>{m.missing?ui("离线 · 点击重连"):ui(kindNames[m.kind])+'   '+(m.kind==='image'?m.width+' × '+m.height:formatTimecode(m.durationSec))}</small></span>
          {m.missing?<Unlink2/>:<CornerDownLeft/>}
        </button>
      })}
    </div>
    <div className="cut-new-title">
      <button title={ui("导入本地文件  Ctrl+I")} onClick={pick}><Plus/> {ui("导入")}</button>
      <button data-cut-library-open title={ui("打开独立 IR 素材库 · 多选后确认导入")} aria-label={ui("IR 素材库")} onClick={library}>
        <BrandMark06 size={20}/><span>{ui("素材库")}</span>
      </button><i/>
      <button title={ui("导入 SRT")} onClick={()=>srt(false)}><FileUp/> SRT</button>
      <button title={ui("导出 SRT")} onClick={()=>srt(true)}><FileDown/></button>
    </div>
  </section>
}

