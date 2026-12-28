import {useEffect,useState,type ReactNode,type RefObject} from 'react'
import {ChevronLeft,ChevronRight,Film,FolderOpen,Images,Camera,Copy,Info,Library,Maximize2,Pause,Play,RotateCw,X,ZoomIn,ZoomOut,RefreshCw,ExternalLink} from 'lucide-react'
import {invoke} from '../bridge'
import {formatBytes} from '../utils/formatBytes'
import {tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import type {AssetDetail} from '../types'

export function FolderStrip({items,index,jump}:{items:AssetDetail[];index:number;jump:(path:string)=>void}){
 const [start,set]=useState(Math.max(0,index-5))
 const [node,attach]=useState<HTMLDivElement|null>(null)
 useEffect(()=>{if(node)node.scrollLeft=Math.max(0,index*66-node.clientWidth/2+33)},[node,index])
 const end=Math.min(items.length,start+Math.ceil(innerWidth/66)+5)
 return <div className="iv-strip" ref={attach} onScroll={e=>set(Math.max(0,Math.floor(e.currentTarget.scrollLeft/66)-2))}
   onWheel={e=>{if(node)node.scrollLeft+=e.deltaY}}>
   <div style={{width:items.length*66,paddingLeft:start*66}}>
    {items.slice(start,end).map((asset,i)=><button type="button" key={asset.path} title={asset.name}
      aria-pressed={i+start===index} onClick={()=>jump(asset.path)}>
      <img alt={asset.name} src={asset.thumbUrl} draggable={false}/>
    </button>)}
   </div>
 </div>
}
type ToolsProps={children:ReactNode;fileInfo:boolean;asset:AssetDetail;busy:boolean
  next:boolean;prev:boolean;navigate:(delta:number)=>void;actual:()=>void;items:AssetDetail[];index:number;jump:(path:string)=>void;image:RefObject<HTMLImageElement|null>;scale:number;pixelWidth?:number;pixelHeight?:number;
  fit:()=>void;zoom:(factor:number)=>void;turn?:()=>void;visible:boolean;hover:(value:boolean)=>void;disabled:boolean}
export function ImageDock({children,asset,fileInfo,busy,navigate,prev,next,actual,items,index,jump,image,scale,pixelWidth,pixelHeight,fit,zoom,turn,visible,hover,disabled}:ToolsProps){
 const en=useInterfaceLanguage()==='en'
 const t=(zh:string,e:string)=>en?e:zh
 const [pct,update]=useState(100)
 const [size,measureSize]=useState('')
 const [strip,show]=useState(()=>sessionStorage.getItem('ir.viewer.strip')==='1')
 const [playing,start]=useState(()=>sessionStorage.getItem('ir.viewer.show')==='1')
 useEffect(()=>{
  if(busy||!playing||disabled||items.length<2)return
  const timer=window.setTimeout(()=>jump(items[(index+1)%items.length].path),4500)
  return ()=>clearTimeout(timer)
 },[playing,index,items,jump,disabled,busy])
 useEffect(()=>{
  const img=image.current
  if(!img)return
  const measure=()=>{
    if(!img.naturalWidth)return
    const width=pixelWidth||img.naturalWidth
    measureSize(width+' × '+(pixelHeight||img.naturalHeight))
    update(Math.round(img.clientWidth*scale*100/width))
  }
  const ro=new ResizeObserver(measure)
  ro.observe(img);img.addEventListener('load',measure);measure()
  return ()=>{ro.disconnect();img.removeEventListener('load',measure)}
 },[image,scale,pixelWidth,pixelHeight])
 const browsing=items.length>1&&<>
     <button data-strip-toggle aria-pressed={strip} title={t('缩略图','Thumbnails')} onClick={()=>{sessionStorage.setItem('ir.viewer.strip',strip?'0':'1');show(!strip)}}><Images size={16}/></button>
     <button data-slideshow aria-pressed={playing} title={t('幻灯片','Slideshow')} disabled={disabled} onClick={()=>{sessionStorage.setItem('ir.viewer.show',playing?'0':'1');start(!playing)}}>{playing?<Pause size={15}/>:<Play size={15}/>}</button>
   </>
 const controls=<div className="iv-controls">
    {(items.length>1||prev||next)&&<>
      <button data-picture-nav disabled={!prev} title={t('上一张','Previous image')} onClick={()=>navigate(-1)}><ChevronLeft size={16}/></button>
      <button data-picture-nav disabled={!next} title={t('下一张','Next image')} onClick={()=>navigate(1)}><ChevronRight size={16}/></button><i/>
    </>}
    <button onClick={()=>zoom(.8)} title={t('缩小','Zoom out')}><ZoomOut size={16}/></button>
    <button onClick={actual} title={ui("1:1 原尺寸 / 适应")} className="iv-percent">{pct}%</button>
    <button onClick={()=>zoom(1.25)} title={t('放大','Zoom in')}><ZoomIn size={16}/></button>
    <button onClick={fit} title={t('适应窗口','Fit window')}><Maximize2 size={15}/></button>
    {turn&&<><i/><button onClick={turn} title={t('顺时针旋转','Rotate right')}><RotateCw size={16}/></button></>}
   </div>
 return <div className="iv-dock" data-hide={!visible&&!playing} onMouseEnter={()=>hover(true)} onMouseLeave={()=>hover(false)}>
   {strip&&!busy&&items.length>1&&<FolderStrip items={items} index={index} jump={jump}/>}
   <div className="iv-picture-row">
     <div className="iv-picture-meta">
       {fileInfo&&<><span>{size}</span><span>{asset.extension?.replace('.','').toUpperCase()}</span><span>{formatBytes(asset.sizeBytes)}</span></>}
       {index>=0&&items.length>1&&<span>{index+1} / {items.length}</span>}
     </div>
     {browsing&&<div className="iv-browse">{browsing}</div>}
     {controls}
     {children}
   </div>
 </div>
}
type InfoProps={children?:ReactNode;asset:AssetDetail;external:boolean;close:()=>void;notify:(message:string)=>void;refresh:()=>void;sendCut:()=>void}
export function FileDetails({asset,external,close,notify,refresh,sendCut,children}:InfoProps){
 const [info,set]=useState<Record<string,string>>({})
 const en=useInterfaceLanguage()==='en'
 const t=(zh:string,e:string)=>en?e:zh
 useEffect(()=>{let active=true
  void invoke<Record<string,string>>('viewerMetadata',{path:asset.path}).then(r=>{if(active)set(r)}).catch(()=>{})
  return ()=>{active=false}
 },[asset.path])
 const command=(method:string,args:Record<string,unknown>={},ok='')=>{
   void invoke(method,args).then(()=>{if(ok)notify(ok)}).catch(e=>notify(String(e)))
 }
 const local=(action:string)=>command('viewerFileAction',{path:asset.path,action})
 const titles:Record<string,string>={dimensions:t('尺寸','Dimensions'),modified:t('修改时间','Modified'),camera:t('相机','Camera'),exposure:t('曝光','Exposure'),shot:t('拍摄时间','Captured'),profile:t('颜色配置','Color profile'),dpi:'DPI',orientation:t('方向','Orientation')}
 return <section className="iv-panel iv-info" data-viewer-info>
  <header><Info size={17}/><strong>{t('文件与操作','File & actions')}</strong><button title={ui('关闭')} onClick={close}><X size={16}/></button></header>
  <div className="iv-scroll">
   <h3>{asset.name}</h3><small>{asset.extension.toUpperCase().slice(1)}　{formatBytes(asset.sizeBytes)}</small>
   <dl>{Object.entries(info).map(([k,v])=><div key={k}><dt>{titles[k]??k}</dt><dd>{v}</dd></div>)}</dl>
   <p data-selectable>{asset.path}</p>
   {children}
   {external&&<button data-collect onClick={()=>command('collectViewed',{path:asset.path},t('已收录到素材库','In library'))}><Library size={16}/>{t('引用到 IR 素材库','Add to IR by reference')}</button>}
   <button onClick={()=>command('copyText',{text:asset.path},t('路径已复制','Path copied'))}><Copy size={16}/>{t('复制路径','Copy path')}</button>
   <button onClick={()=>local('reveal')}><FolderOpen size={16}/>{ui('打开位置')}</button>
   <button onClick={()=>local('openWith')}><ExternalLink size={16}/>{ui('用其他软件打开...')}</button>
   {external&&<button onClick={()=>{refresh();close()}}><RefreshCw size={16}/>{t('刷新当前文件夹','Refresh folder')}</button>}
   <button data-send-cut onClick={sendCut}><Film size={16}/>{t('在 IR Cut 中使用','Use in IR Cut')}</button>
   {asset.kind==='image'&&<button onClick={()=>{close();window.dispatchEvent(new CustomEvent('ir-viewer-export'))}}><Camera size={16}/>{t('调整尺寸与导出','Resize & export')}</button>}
  </div>
 </section>
}
