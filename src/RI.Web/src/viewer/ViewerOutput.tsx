import {useEffect,useRef,useState} from 'react'
import {Download,Link2,Unlink,Film,X} from 'lucide-react'
import {invoke} from '../bridge'
import {useInterfaceLanguage} from '../utils/uiLanguage'
import type {Asset} from '../types'

export type RenderFull=(png?:boolean)=>Promise<string|HTMLCanvasElement>
export async function exportBytes(source:HTMLCanvasElement,width:number,height:number,format:string,quality:number){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>16384||height>16384||width*height>64000000)
    throw Error('1–16384 px · 64 MP max')
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  try{
    const ctx=canvas.getContext('2d')!
    if(format==='jpg'){ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height)}
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(source,0,0,width,height)
    const mime='image/'+(format==='jpg'?'jpeg':format)
    const blob=await new Promise<Blob>((ok,fail)=>canvas.toBlob(b=>b&&b.type===mime?ok(b):fail(Error(mime)),mime,quality/100))
    if(blob.size>64*1024*1024)throw Error('64 MiB max')
    return await new Promise<string>((ok,fail)=>{
      const reader=new FileReader()
      reader.onerror=fail;reader.onload=()=>ok(String(reader.result).split(',')[1]);reader.readAsDataURL(blob)
    })
  }finally{canvas.width=canvas.height=0}
}
type Props={staticFrame:boolean;asset:Asset;renderFull:RenderFull;cut:boolean;edited:boolean;close:()=>void;onSaved:()=>void}
export function ViewerOutput({staticFrame,asset,renderFull,cut,edited,close,onSaved}:Props){
 const en=useInterfaceLanguage()==='en',t=(z:string,e:string)=>en?e:z
 const [include,apply]=useState(edited),[placement,place]=useState('append'),[alpha,keep]=useState(true)
 const [format,change]=useState('png'),[quality,qualitySet]=useState(92)
 const [size,set]=useState({width:0,height:0}),[locked,lock]=useState(true)
 const [busy,wait]=useState(false),[error,fail]=useState('')
 const source=useRef<HTMLCanvasElement|null>(null)
 const submitted=useRef(false)
 useEffect(()=>{
   function key(e:KeyboardEvent){
     if(e.key==='Escape'&&!e.isComposing&&!submitted.current){e.preventDefault();e.stopImmediatePropagation();close()}
   }
   window.addEventListener('keydown',key,true)
   return ()=>window.removeEventListener('keydown',key,true)
 },[close])
 useEffect(()=>{
  if(cut)return
  let live=true
  void renderFull(false).then(canvas=>{
    if(typeof canvas==='string')return
    if(!live){canvas.width=canvas.height=0;return}
    source.current=canvas;set({width:canvas.width,height:canvas.height})
  }).catch(e=>{if(live)fail(String(e))})
  return ()=>{live=false;if(source.current){source.current.width=source.current.height=0;source.current=null}}
 },[])
 function resize(width:boolean,value:number){
  const img=source.current
  if(!img)return
  const ratio=img.width/img.height
  set(width?{width:value,height:locked?Math.round(value/ratio):size.height}:{height:value,width:locked?Math.round(value*ratio):size.width})
 }
 async function save(){
  if(submitted.current)return
  submitted.current=true;wait(true);fail('')
  try{
   if(cut){
     let base64:string|undefined
     if(include||!alpha){
       if(alpha)base64=await renderFull() as string
       else{
         const img=await renderFull(false) as HTMLCanvasElement
         try{
           const ctx=img.getContext('2d')!
           ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#fff';ctx.fillRect(0,0,img.width,img.height)
           base64=await exportBytes(img,img.width,img.height,'png',100)
         }finally{img.width=img.height=0}
       }
     }
     await invoke('imageToCut',{path:asset.path,placement,base64})
   }else if(source.current){
     const bytes=await exportBytes(source.current,size.width,size.height,format,quality)
     if(!await invoke('viewerImageExport',{format,bytes,name:asset.name}))return
     onSaved()
   }else return
   close()
  }catch(e){fail(String(e))}finally{wait(false);submitted.current=false}
 }
 return <div className="iv-layer" data-output-layer>
  <section className="iv-panel iv-modal" role="dialog" aria-modal="true">
   <header>{cut?<Film size={18}/>:<Download size={18}/>}<strong>{cut?t('在 IR Cut 中使用','Use in IR Cut'):t('导出新图片','Export image')}</strong>
    <button disabled={busy} onClick={close}><X size={16}/></button></header>
   <div className="iv-scroll">
   {cut?<><h4>{t('放置方式','Placement')}</h4>
      <select data-cut-placement value={placement} onChange={e=>place(e.target.value)}>
        <option value="append">{t('添加到时间轴末尾','Append to timeline')}</option>
        <option value="cursor">{t('插到播放指针','Insert at playhead')}</option>
        <option value="overlay">{t('作为画中画叠加','Overlay at playhead')}</option>
        <option value="replace">{t('替换所选画面','Replace selected visual')}</option>
        <option value="new">{t('新建工程','New project')}</option>
      </select>
      {edited&&<label>{t('包含当前编辑','Include edits')}<input type="checkbox" checked={include} onChange={e=>{apply(e.target.checked);if(!e.target.checked)keep(true)}}/></label>}
      {(!edited||include)&&<label>{t('保留透明背景','Preserve transparency')}<input type="checkbox" checked={alpha} onChange={e=>keep(e.target.checked)}/></label>}
      {placement==='replace'&&<p>{t('仅替换当前选中的画面片段，原文件保持不变。','Only the selected visual is replaced. Original files are preserved.')}</p>}
   </>:<>
    {staticFrame&&<p>{t('仅保存静态画面。要保留动画，请使用 IR Cut。','Only a still image will be saved. Use IR Cut for motion.')}</p>}
    <h4>{t('格式','Format')}</h4>
    <div className="iv-switch">{['png','jpg','webp'].map(v=><button key={v} aria-pressed={format===v} onClick={()=>change(v)}>{v.toUpperCase()}</button>)}</div>
    {format!=='png'&&<label>{t('质量','Quality')}<input type="range" value={quality} min={10} max={100} onChange={e=>qualitySet(+e.target.value)}/>{quality}</label>}
    <h4>{t('尺寸（像素）','Size (pixels)')}</h4>
    <div className="iv-save">
      <input type="number" min={1} max={16384} value={size.width||''} onChange={e=>resize(true,+e.target.value)}/>
      <button aria-pressed={locked} onClick={()=>lock(!locked)} title={t('锁定比例','Keep aspect ratio')}>{locked?<Link2 size={15}/>:<Unlink size={15}/>}</button>
      <input type="number" min={1} max={16384} value={size.height||''} onChange={e=>resize(false,+e.target.value)}/>
    </div>
    <p>{format==='jpg'?t('JPEG 会以白色填充透明区域。','JPEG fills transparent areas with white.'):t('保留透明通道。画布背景不参与导出。','Keeps transparency. Canvas background is excluded.')}</p>
   </>}
   {error&&<p role="alert">{error}</p>}
   <button className="iv-primary" disabled={busy||!cut&&(!size.width||!size.height)} onClick={save}>{busy?'…':cut?t('发送到 Cut','Send to Cut'):t('另存为','Save as')}</button>
   </div>
  </section>
 </div>
}
