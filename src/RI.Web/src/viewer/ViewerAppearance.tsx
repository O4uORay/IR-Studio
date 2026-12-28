import {useEffect,useMemo,useState,type CSSProperties} from 'react'
import {Check,RotateCcw,X,Sun,Moon,Monitor,Palette,PanelTop,PanelsTopLeft} from 'lucide-react'
import {useInterfaceLanguage} from '../utils/uiLanguage'
import {mellowStill} from '../themes/MellowGradientBackdrop'
import {readCachedMellowConfig,MELLOW_CONFIG_STORAGE_KEY} from '../themes/geminiSkins'
import {backgrounds,canvasPaint,cleanLook,defaultLook,lookKey,readLook,toneOf,type Look} from './look'
import {contrast} from '../widgets/skin'

const presetsKey=lookKey+'.saved'
function saved(){
 try{
  const v=JSON.parse(localStorage.getItem(presetsKey)||'[]')
  return (Array.isArray(v)?v:[]).slice(0,24).filter(i=>typeof i?.name==='string').map(i=>({name:i.name as string,look:cleanLook(i.look)}))
 }catch{return []}
}
export function useViewerLook(){
 const [look,set]=useState(readLook)
 const [signal,update]=useState(0)
 const [warning,warn]=useState(false)
 useEffect(()=>{
  const notify=()=>update(v=>v+1)
  const reload=(e:StorageEvent)=>{
    if(e.key===lookKey||e.key===null)set(readLook())
    if(e.key===MELLOW_CONFIG_STORAGE_KEY||e.key===null)notify()
  }
  const system=matchMedia('(prefers-color-scheme:dark)')
  const mo=new MutationObserver(notify)
  mo.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-skin']})
  system.addEventListener('change',notify)
  window.addEventListener('storage',reload)
  return ()=>{mo.disconnect();system.removeEventListener('change',notify);window.removeEventListener('storage',reload)}
 },[])
 const dark=toneOf(look.mode,document.documentElement.dataset.theme==='dark',matchMedia('(prefers-color-scheme:dark)').matches)
 function patch(change:Partial<Look>){
  const value=cleanLook({...look,...change})
  set(value)
  try{localStorage.setItem(lookKey,JSON.stringify(value));warn(false)}catch{warn(true)}
 }
 const mist=useMemo(()=>{
  if(look.skin!=='mellow'&&look.background!=='mellow')return 'none'
  const config=readCachedMellowConfig()
  return 'url('+mellowStill(dark?'dark':'light',config)+') center/100% 100%'
 },[dark,signal,look.skin,look.background])
 const bar=look.skin==='custom'?look.bar:dark?'#151619':'#fafaff'
 const text=look.skin==='custom'?look.ink:dark?'#f2f4ff':'#1B233D'
 const ink=contrast(text,bar)>=4.5?text:contrast(bar,'#ffffff')>=4.5?'#ffffff':'#151722'
 const accent=look.skin==='custom'?look.accent:dark?'#84e6c7':'#5457c8'
 const style={
  '--iv-mist':dark||mist==='none'?mist:'linear-gradient(#ffffffad,#ffffffad),'+mist,'--iv-canvas':canvasPaint(look,dark),'--iv-ink':ink,'--iv-accent':contrast(accent,bar)<2.7?ink:accent,
  '--iv-solid':bar,'--iv-radius':look.radius+'px','--iv-blur':look.blur+'px',
  '--iv-glass':bar+Math.round(look.opacity*2.55).toString(16).padStart(2,'0'),
  '--iv-font':look.followFont?'var(--font-ui)':'"Segoe UI",sans-serif',
  colorScheme:dark?'dark':'light'
 } as CSSProperties
 const cycle=()=>patch({background:backgrounds[(backgrounds.indexOf(look.background)+1)%backgrounds.length]})
 return {look,patch,style,dark,cycle,warning}
}
type Handle=ReturnType<typeof useViewerLook>
export function ViewerAppearance({state,close}:{state:Handle;close:()=>void}){
 const {look:p,patch}=state
 const en=useInterfaceLanguage()==='en'
 const t=(zh:string,e:string)=>en?e:zh
 const labels=en?['Theme','White','Neutral','Charcoal','Black','Grid','Mellow','Custom']:['跟随','纯白','中性灰','深灰','纯黑','棋盘格','柔光','自定义']
 const [presets,list]=useState(saved)
 const [name,rename]=useState('')
 const [error,fail]=useState(false)
 const store=(next:typeof presets)=>{
  try{if(next.length>24)throw Error();localStorage.setItem(presetsKey,JSON.stringify(next));list(next);rename('');fail(false)}
  catch{fail(true)}
 }
 return <section className="iv-panel iv-appearance" aria-label={t('查看器外观','Appearance')} data-look-editor>
   <header><Palette size={17}/><strong>{t('查看器外观','Appearance')}</strong>
    <button title={t('恢复默认','Reset')} onClick={()=>patch(defaultLook)}><RotateCcw size={15}/></button>
    <button aria-label={t('关闭','Close')} onClick={close}><X size={16}/></button>
   </header>
   <div className="iv-scroll">
    <h4>{t('工具栏','Toolbar')}</h4>
    <div className="iv-switch">
     {(['floating','fixed'] as const).map((v,i)=><button key={v} data-layout-choice={v} aria-pressed={p.layout===v} onClick={()=>patch({layout:v})}>
       {i?<PanelTop size={15}/>:<PanelsTopLeft size={15}/>}{i?t('固定','Fixed'):t('贴边覆盖','Overlay')}
     </button>)}
    </div>
    <h4>{t('明暗模式','Mode')}</h4>
    <div className="iv-switch">
      {(['ir','system','light','dark'] as const).map((v,i)=>{
       const Icon=[Palette,Monitor,Sun,Moon][i]
       return <button key={v} data-tone-choice={v} aria-pressed={p.mode===v} onClick={()=>patch({mode:v})}><Icon size={13}/>{(en?['IR','System','Light','Dark']:['随 IR','系统','浅色','深色'])[i]}</button>
      })}
    </div>
    <h4>{t('画布背景','Canvas')}<kbd>B</kbd></h4>
    <div className="iv-swatches">{backgrounds.map((v,i)=><button key={v} data-mat={v} aria-pressed={p.background===v} onClick={()=>patch({background:v})}>
      <i style={{background:canvasPaint({...p,background:v},state.dark)}}>{p.background===v&&<Check size={14}/>}</i>{labels[i]}
    </button>)}</div>
    {p.background==='custom'&&<label>{t('自定画布色','Canvas color')}<input type="color" value={p.canvas} onChange={e=>patch({canvas:e.target.value})}/></label>}
    <h4>{t('界面材质','Surface')}</h4>
    <div className="iv-switch">{(['mellow','plain','custom'] as const).map((v,i)=>
      <button key={v} aria-pressed={p.skin===v} onClick={()=>patch({skin:v})}>{(en?['Mellow','Solid','Custom']:['柔光','纯色','自定义'])[i]}</button>)}</div>
    {p.skin==='custom'&&(['bar','ink','accent'] as const).map((k,i)=><label key={k}>{(en?['Toolbar','Icons & text','Accent']:['工具栏','图标与文字','强调色'])[i]}<input type="color" value={p[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}
    {(['opacity','blur','radius'] as const).map((k,i)=><label key={k}>{(en?['Opacity','Blur','Radius']:['不透明度','模糊','圆角'])[i]}
      <input type="range" min={[55,0,0][i]} max={[100,32,28][i]} value={p[k]} onChange={e=>patch({[k]:+e.target.value})}/><output>{p[k]}</output></label>)}
    {(['autoHide','followFont','fileInfo'] as const).map((k,i)=><label key={k}>{(en?['Auto-hide overlay controls','Use IR font','Show file details']:['自动隐藏贴边工具栏','跟随 IR 字体','显示文件信息'])[i]}
      <input type="checkbox" checked={p[k]} onChange={e=>patch({[k]:e.target.checked})}/></label>)}
    <h4>{t('外观预设','Saved looks')}</h4>
    {presets.map((r,i)=><div className="iv-save" key={r.name}><button onClick={()=>patch(r.look)}>{r.name}</button>
      <button aria-label={t('移除','Remove')} onClick={()=>store(presets.filter((_,n)=>n!==i))}><X size={14}/></button></div>)}
    <div className="iv-save"><input value={name} maxLength={36} placeholder={t('预设名称','Name')} onChange={e=>rename(e.target.value)}/>
      <button disabled={!name.trim()} onClick={()=>store([...presets.filter(r=>r.name!==name.trim()),{name:name.trim(),look:p}])}>{t('保存','Save')}</button></div>
    {(error||state.warning)&&<small role="alert">{t('偏好无法保存，请检查本地空间','Preferences could not be saved.')}</small>}
   </div>
 </section>
}
