import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useState} from 'react'
import type {Book} from '../../utils/notebookBookshelfModel'
import '../../styles/art.css'

const units={px:0,mm:25.4,cm:2.54,in:1}
type Unit=keyof typeof units
const formats:Record<string,[number,number,Unit]>={'正方形':[2048,2048,'px'],'1080p':[1920,1080,'px'],'2560 × 1440':[2560,1440,'px'],'4K':[3840,2160,'px'],A4:[210,297,'mm'],A5:[148,210,'mm']}
const scale=(unit:Unit,ppi:number)=>unit==='px'?1:ppi/units[unit]
const round=(n:number)=>Math.round(n*10000)/10000
export function ArtSize({book,change}:{book:Book;change:(b:Book)=>void}){
  useUiLocale()

 const [data,set]=useState({x:1400,y:1000,unit:'px' as Unit,ppi:300,preset:ui("自定义"),paper:'#ffffff',lock:false})
 const {x,y,unit,ppi,preset,paper,lock}=data
 const page=book.sketchPages![0]
 const update=(patch:Partial<typeof data>)=>{
   const v={...data,preset:ui("自定义"),...patch}
   if(patch.unit&&!patch.preset){
     const factor=scale(unit,ppi)/scale(v.unit,Math.max(1,ppi))
     v.x=round(x*factor);v.y=round(y*factor)
   }else if(lock&&x&&y&&!patch.preset){
     if(patch.x!=null)v.y=round(y*v.x/x)
     else if(patch.y!=null)v.x=round(x*v.y/y)
   }
   const px=scale(v.unit,v.ppi)
   change({...book,sketchPages:[{...page,width:Math.round(v.x*px),height:Math.round(v.y*px),paper:v.paper,ppi:v.ppi}]})
   set(v)
 }
 const {width:w,height:h}=page
 const valid=w>=16&&h>=16&&Math.max(w,h)<=8192&&w*h<=12582912&&ppi>=36&&ppi<=1200
 return <section className="art-size">
   <div><select aria-label={ui("纸张预设")} value={preset} onChange={e=>{const preset=e.target.value;const [x,y,unit]=formats[preset]||[data.x,data.y,data.unit];update({x,y,unit,preset})}}>
    {[ui("自定义"),...Object.keys(formats)].map(k=><option key={k}>{k}</option>)}</select>
    <select aria-label={ui("尺寸单位")} value={unit} onChange={e=>update({unit:e.target.value as Unit})}>{Object.keys(units).map(k=><option key={k}>{k}</option>)}</select>
    <button type="button" onClick={()=>update({x:y,y:x,preset:ui("自定义")})}>{ui("横竖交换")}</button></div>
   <div>{(['x','y','ppi'] as const).map((k,i)=><label key={k}>{[ui("宽度"),ui("高度"),'PPI'][i]}<input type="number" step="any" min={i===2?36:0.001} max={i===2?1200:1e6} required value={data[k]||''} onChange={e=>update({[k]:Number(e.target.value)})}/></label>)}</div>
   <div><button type="button" aria-pressed={lock} onClick={()=>set({...data,lock:!lock})}>{lock?ui("已锁比例"):ui("锁定比例")}</button>
   <button type="button" onClick={()=>update({paper:'#ffffff',preset})}>{ui("白纸")}</button><button type="button" onClick={()=>update({paper:'transparent',preset})}>{ui("透明")}</button>
   <input type="color" aria-label={ui("自选纸色")} value={paper==='transparent'?'#ffffff':paper} onChange={e=>update({paper:e.target.value,preset})}/></div>
   <div><i style={{backgroundColor:paper,width:54*w/Math.max(1,w,h),height:54*h/Math.max(1,w,h)}}/><span>{w} × {h} px · {paper==='transparent'?ui("透明"):paper}<br/>{ui("单层约")} {(w*h/262144).toFixed(1)} MiB</span></div>
   {!valid&&<small role="alert">{ui("边长 16–8192 px，总计不超过 12.58 百万像素，PPI 36–1200")}</small>}
   <input className="art-guard" required readOnly={valid} tabIndex={-1} value={valid?'ok':''} onChange={()=>{}}/>
 </section>
}
