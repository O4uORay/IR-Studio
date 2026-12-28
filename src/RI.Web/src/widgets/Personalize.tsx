import {useEffect,useState} from 'react'
import {ImagePlus,Sticker,FolderOpen} from 'lucide-react'
import {tr as ui} from '../utils/uiLanguage'
import {toHdMediaUrl} from '../utils/colorAndMedia'
import {NotebookAssetPickerModal} from '../components/canvas/NotebookAssetPickerModal'
import FontPicker from '../components/canvas/FontPicker'
import type {Card} from './data'
import type {SheetLibrary} from './sheetHost'
import {palette,type Decor} from './skin'
import {widgetFont} from './mellow'
import {SkinPresets,artPut,artRead} from './SkinPresets'
import './personalize.css'

type Props={item:Card;patch:(p:Partial<Card>)=>void;dark:boolean;library:()=>SheetLibrary}
type Slot='image'|'sticker'
function useArt(id?:string){
  const [src,show]=useState('')
  useEffect(()=>{
    let live=true
    show('')
    if(id)void artRead(id).then(data=>{if(live)show(data)}).catch(()=>{})
    return ()=>{live=false}
  },[id])
  return src
}
export function ArtPreview({item}:{item:Card}){
  const d=item.decor??{}
  const photo=useArt(d.image),sticker=useArt(d.sticker)
  return <>
    {photo&&<i style={{backgroundImage:'url('+photo+')',backgroundPosition:(d.x??50)+'% '+(d.y??50)+'%',opacity:(d.wash??42)/100,
      transform:'scale('+(d.zoom??100)/100+')',filter:'blur('+(d.blur??0)+'px)'}}/>}
    {photo&&!!d.veil&&<i style={{background:d.veil>0?'white':'black',opacity:Math.abs(d.veil)/100}}/>}
    {sticker&&<img alt="" src={sticker} style={{width:d.size??48,height:d.size??48,left:(d.left??86)+'%',top:(d.top??82)+'%',
      transform:'translate(-50%,-50%) rotate('+(d.rotation??0)+'deg)',opacity:(d.alpha??86)/100,zIndex:d.front?2:0}}/>}
  </>
}
async function reduceImage(source:Blob,slot:Slot){
  if(source.size>24*1024*1024||source.type==='image/svg+xml')throw Error()
  const bmp=await createImageBitmap(source)
  try{
    const k=Math.min(1,(slot==='image'?880:320)/Math.max(bmp.width,bmp.height))
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(bmp.width*k));canvas.height=Math.max(1,Math.round(bmp.height*k))
    const ctx=canvas.getContext('2d')!
    ctx.imageSmoothingQuality='high';ctx.drawImage(bmp,0,0,canvas.width,canvas.height)
    return await artPut(canvas.toDataURL('image/png'))
  }finally{bmp.close()}
}
function LibraryPicker({library,close,pick}:{library:Props['library'];close:()=>void;pick:(blob:Promise<Blob>)=>void}){
  const [lib]=useState(library)
  return <NotebookAssetPickerModal single open {...lib} subfolders={lib.subfolders??[]} recentAssetPaths={new Set(lib.recentAssetPaths)}
    existingAssetIds={new Set()} onClose={close} onConfirm={refs=>{
      const asset=lib.imageAssets.find(a=>a.id===refs[0]?.assetId)
      const src=asset&&toHdMediaUrl(asset.thumbUrl,960,asset.id)
      if(!src)return
      close();pick(fetch(src).then(response=>{if(!response.ok)throw Error();return response.blob()}))
    }}/>
}
export function Personalize({item,patch,dark,library}:Props){
  const [picker,open]=useState<Slot>()
  const [error,warn]=useState(false),[busy,wait]=useState(false)
  const d=item.decor??{},c=palette(item,dark)
  const set=(p:Decor)=>patch({decor:{...d,...p}})
  async function importFile(slot:Slot,blob:Promise<Blob>){
    wait(true);warn(false)
    try{set({[slot]:await reduceImage(await blob,slot)})}catch{warn(true)}finally{wait(false)}
  }
  function knob(key:keyof Decor,title:string,min:number,max:number,start:number){
    return <label key={key}>{title} · {Number(d[key]??start)}
      <input type="range" data-art={key} min={min} max={max} value={Number(d[key]??start)} onChange={e=>set({[key]:Number(e.target.value)})}/></label>
  }
  const colors=[['paper',ui('背景色'),c.paper],['ink',ui('文字颜色'),c.ink],['accent',ui('强调色'),c.accent],['line',ui('边框'),c.accent]] as const
  return <>
    <details className="dw-custom"><summary>{ui('颜色与字体')}</summary>
      <div className="dw-personal">
        <div className="dw-row">{colors.map(([k,title,fallback])=><label key={k}>{title}
          <input type="color" value={d[k]??fallback} onChange={e=>set({[k]:e.target.value})}/></label>)}</div>
        {(d.ink&&d.ink!==c.ink||d.accent&&d.accent!==c.accent)&&<small>{ui('对比度偏低，已自动使用更清晰的文字颜色。')}</small>}
        <div className="ir-mini-pair">{knob('stroke',ui('边框粗细'),1,4,1)}{knob('lift',ui('阴影强度'),0,70,22)}</div>
        <FontPicker context="widgets" style={{fontFamily:widgetFont(item).split(',')[0],fontWeight:d.fontWeight??400}}
          sample={ui('我的一天')} onPreview={()=>{}} onChange={v=>set({fontFamily:v.fontFamily,fontWeight:v.fontWeight})}/>
        <label className="dw-check"><input type="checkbox" checked={!d.fontFamily} onChange={e=>set({fontFamily:e.target.checked?undefined:widgetFont(item).split(',')[0],fontWeight:undefined})}/>{ui('跟随 IR 界面字体')}</label>
        <button onClick={()=>set({fontFamily:undefined,fontWeight:undefined,paper:undefined,ink:undefined,accent:undefined,line:undefined})}>{ui('恢复默认配色与字体')}</button>
      </div>
    </details>
    {(['image','sticker'] as const).map(slot=><details key={slot} className="dw-custom" data-art-panel={slot}>
      <summary>{slot==='image'?ui('背景图片'):ui('透明贴纸')}</summary>
      <div className="dw-personal">
        <div className="dw-row">
          <label className="dw-file"><FolderOpen size={15}/>{ui('选择文件')}
            <input type="file" disabled={busy} accept={slot==='image'?'image/png,image/jpeg,image/webp':'image/png'}
              onChange={e=>{const f=e.target.files?.[0];if(f)void importFile(slot,Promise.resolve(f));e.target.value=''}}/></label>
          <button disabled={busy} onClick={()=>open(slot)}>{slot==='image'?<ImagePlus size={15}/>:<Sticker size={15}/>}{ui('从素材库选择')}</button>
          {d[slot]&&<button disabled={busy} onClick={()=>set({[slot]:undefined})}>{ui('移除')}</button>}
        </div>
        {error&&<small role="alert">{ui('图片读取失败，请选择小于 24 MB 的静态图片。')}</small>}
        {d[slot]&&<div className="ir-mini-pair">{slot==='image'?<>
          {knob('zoom',ui('缩放'),100,250,100)}{knob('wash',ui('图片不透明度'),0,100,42)}
          {knob('x',ui('水平位置'),0,100,50)}{knob('y',ui('垂直位置'),0,100,50)}
          {knob('blur',ui('模糊'),0,16,0)}{knob('veil',ui('明暗遮罩'),-70,70,0)}
        </>:<>
          {knob('size',ui('大小'),16,144,48)}{knob('alpha',ui('不透明度'),0,100,86)}
          {knob('left',ui('水平位置'),0,100,86)}{knob('top',ui('垂直位置'),0,100,82)}
          {knob('rotation',ui('旋转'),-180,180,0)}
          <label className="dw-check"><input type="checkbox" checked={!!d.front} onChange={e=>set({front:e.target.checked})}/>{ui('置于文字上方')}</label>
          {item.kind==='island'&&<label className="dw-check"><input type="checkbox" checked={!!d.compact} onChange={e=>set({compact:e.target.checked})}/>{ui('收起时也显示贴纸')}</label>}
        </>}</div>}
      </div>
    </details>)}
    {picker&&<LibraryPicker library={library} close={()=>open(undefined)} pick={source=>void importFile(picker,source)}/>}
    <SkinPresets item={item} patch={patch}/>
  </>
}
