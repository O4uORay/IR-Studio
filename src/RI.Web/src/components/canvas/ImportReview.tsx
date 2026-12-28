import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Image,Music,Film,X} from 'lucide-react'
import {tr as ui} from '../../utils/uiLanguage'
import {countSelected} from '../../utils/importSelection'
import {dropStorage} from '../../utils/dropPreferences'

export type Preview={
  id:string; name:string; counts:Record<string,number>; folder:boolean; total:number; skipped:number; errors:number
  matches:number[];eligible:number[];editor:string;recursive:boolean; offset:number; page:{index:number;kind:string;url:string;name:string}[]
}
function MediaPreview({item}:{item:Preview['page'][number]}) {
  const [duration,setDuration]=useState('')
  const ref=useRef<HTMLElement>(null)
  const [visible,show]=useState(false)
  useEffect(()=>{
    if(!ref.current||item.kind==='image')return
    const observer=new IntersectionObserver(([entry])=>show(entry.isIntersecting))
    observer.observe(ref.current)
    return ()=>observer.disconnect()
  },[item])
  const media={src:visible?item.url:undefined,preload:'metadata',muted:true,onLoadedMetadata:(e:React.SyntheticEvent<HTMLMediaElement>)=>{
    const d=e.currentTarget.duration
    if(Number.isFinite(d))setDuration(Math.floor(d/60)+':'+String(Math.floor(d%60)).padStart(2,'0'))
  }}
  return <figure ref={ref} title={item.name}>
    {item.kind==='image'?<img src={item.url} loading="lazy" alt={item.name}/>:item.kind==='video'?
      <><Film size={21}/><video {...media}/></>:<><Music size={23}/><audio {...media}/></>}
    {duration&&<small>{duration}</small>}<figcaption>{item.name}</figcaption>
  </figure>
}

type Props={
  preview:Preview;filter:string;paging:boolean;destination:{name:string};decision:boolean
  applyDrop:(preview:Preview,mode:string,remember:boolean)=>void
  page:(filter:string,offset?:number,recursive?:boolean)=>void
  discard:()=>void
  confirm:(excluded:Set<number>)=>void
}

export function ImportReview({preview,filter,paging,destination,decision,applyDrop,page,discard,confirm}:Props){
  const [excluded,exclude]=useState<Set<number>>(new Set())
  const [remember,rememberChoice]=useState(false)
  const anchor=useRef<number|undefined>(undefined)
  const sum=preview.eligible.length
  const selected=countSelected(preview.eligible,excluded)
  function toggle(ids:number[],mode:'yes'|'no'|'invert'){
    exclude(old=>{
      const next=new Set(old)
      for(const id of ids)if(mode==='yes'||mode==='invert'&&old.has(id))next.delete(id);else next.add(id)
      return next
    })
  }
  if(decision)return createPortal(<div className="ir-import-back">
    <section className="ir-import-review ir-drop-ask" role="dialog" aria-modal="true">
      <header><strong>{ui('如何处理拖入的素材？')}</strong><span/><button onClick={discard}><X size={16}/></button></header>
      <div className="ir-drop-summary"><MediaPreview item={preview.page[0]}/><span>{preview.page[0].name} · {ui('共 {} 项',sum)}</span></div>
      <div className="ir-drop-options">
        <button onClick={()=>void applyDrop(preview,'gallery',remember)}><Image size={20}/><b>{ui('导入画廊')}</b>
          <small>{dropStorage()==='link'?ui('仅引用原文件'):ui('复制到拖入素材')}</small></button>
        <button onClick={()=>void applyDrop(preview,'edit',remember)}><Film size={20}/><b>{ui('直接编辑')}</b><small>IR {preview.editor}</small></button>
      </div>
      <label><input type="checkbox" checked={remember} onChange={e=>rememberChoice(e.target.checked)}/> {ui('此后默认使用此方式')}</label>
      <small>{ui('可在偏好设置中更改，按住 Shift 拖入可临时询问。')}</small>
    </section>
  </div>,document.body)
  return createPortal(<div className="ir-import-back" onClick={e=>{if(e.target===e.currentTarget)discard()}}>
    <section className="ir-import-review" role="dialog" aria-modal="true" aria-label={ui('预览素材')}>
      <header><strong>{ui('预览素材')}</strong><span title={preview.name}>{preview.name}</span>
        <button aria-label={ui('关闭')} onClick={discard}><X size={16}/></button></header>
      <nav>{[['all',ui('全部')],['image',ui('图片')],['video',ui('视频')],['audio',ui('音频')]].map(([key,name])=>
        <button key={key} aria-pressed={filter===key} onClick={()=>void page(key)}>{name} {key==='all'?sum:preview.counts[key]}</button>)}
        {preview.folder&&<label><input type="checkbox" checked={preview.recursive}
          onChange={e=>void page('all',0,e.target.checked)}/>{ui('包含子文件夹')}</label>}</nav>
      <div className="ir-select-row">
        <button onClick={()=>toggle(preview.matches,'yes')}>{ui('全选')}</button>
        <button onClick={()=>toggle(preview.matches,'invert')}>{ui('反选')}</button>
        <button onClick={()=>toggle(preview.matches,'no')}>{ui('清空选择')}</button>
        <span>{ui('已选择 {} / {} 项',selected,sum)}</span>
      </div>
      <div className="ir-import-grid" key={filter+preview.offset}>
        {preview.page.map(item=><button key={item.index} className="ir-import-tile" role="checkbox"
          aria-checked={!excluded.has(item.index)} aria-label={item.name} onClick={e=>{
            const a=preview.matches.indexOf(anchor.current??-1),b=preview.matches.indexOf(item.index)
            if(e.shiftKey&&a>=0)toggle(preview.matches.slice(Math.min(a,b),Math.max(a,b)+1),'yes')
            else toggle([item.index],'invert')
            anchor.current=item.index
          }}><MediaPreview item={item}/><i>{!excluded.has(item.index)?'✓':''}</i></button>)}
        {!preview.total&&<p><Image size={26}/>{ui('没有可预览的素材')}</p>}
      </div>
      <footer>
        <span>{ui('跳过 {} · 无法读取 {}',preview.skipped,preview.errors)}</span>
        {preview.total>36&&<><button disabled={!preview.offset} onClick={()=>void page(filter,preview.offset-36)}>‹</button>
          {preview.offset/36+1} / {Math.ceil(preview.total/36)}
          <button disabled={preview.offset+36>=preview.total} onClick={()=>void page(filter,preview.offset+36)}>›</button></>}
        <button onClick={discard}>{ui('取消')}</button>
        <button className="ir-import-yes" disabled={!selected||paging} onClick={()=>confirm(excluded)}>
          {ui('添加所选到 {} ({})',destination.name||ui('素材库'),selected)}</button>
      </footer>
    </section>
  </div>,document.body)

}
