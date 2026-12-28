import {Personalize,ArtPreview} from './Personalize'
import type {SheetLibrary} from './sheetHost'
import {BrandMark06} from '../themes/BrandMark06'
import {widgetPalette,mistFill,type MellowGradientConfig} from './mellow'
import {Sparkles,Feather,Minus,Check,Flower2,Milk,Waves,Trees,Stars,Layers} from 'lucide-react'
import {tr as ui} from '../utils/uiLanguage'
import {defaults,type Card} from './data'
import {skins,palette} from './skin'

type Props={mellow:MellowGradientConfig;item:Card;patch:(p:Partial<Card>)=>void;dark:boolean}
export function SkinSettings({item,patch,dark,library,mellow}:Props&{library:()=>SheetLibrary}){
  const p=palette(item,dark)
  const labels={mellow:ui('纸笺'),minimal:ui('极简'),irMellow:ui('Mellow · 柔光'),sakura:ui('樱花'),milk:ui('奶油'),ocean:ui('潮汐'),forest:ui('林间'),starry:ui('星夜'),glass:ui('琉璃')}
  const island=item.kind==='island'
  const tone=island?item.island?.tone??'dark':item.tone??'auto'
  const knobs=[['textOpacity',ui('文字不透明度'),60,100],['radius',ui('圆角'),10,32],['scale',ui('字号比例'),90,115]] as const
  const switches=[['dense',ui('紧凑间距')],['border',ui('边框')],['shadow',ui('阴影')],['animate',ui('动效')]] as const
  return <>
    <div className="dw-skins">{skins.map(skin=>{
      const c=widgetPalette({...item,skin,decor:undefined},dark,mellow)
      const Icon={mellow:Feather,minimal:Minus,irMellow:Sparkles,sakura:Flower2,milk:Milk,ocean:Waves,forest:Trees,starry:Stars,glass:Layers}[skin]
      return <button key={skin} data-skin-choice={skin} aria-pressed={p.skin===skin}
        style={{background:mistFill(c.mist,c.paper,c.surface),color:c.accent,borderColor:p.skin===skin?c.accent:c.accent+'33'}}
        onClick={()=>patch({skin,radius:undefined,dense:undefined,shadow:undefined,
          opacity:skin==='glass'?80:item.skin==='glass'?95:item.opacity,
          decor:{...item.decor,paper:undefined,ink:undefined,accent:undefined,line:undefined}})}>
        <Icon size={17}/>{labels[skin]}{p.skin===skin&&<Check size={14}/>}</button>
    })}</div>
    <label>{ui('外观')}<select data-widget-tone value={tone} onChange={e=>{
      const tone=e.target.value as Card['tone']
      patch(island?{island:{...defaults,...item.island,tone:tone!}}:{tone})
    }}>
      <option value="light">{ui('浅色')}</option><option value="dark">{ui('深色')}</option><option value="auto">{ui('跟随 IR')}</option>
    </select></label>
    <details className="dw-custom"><summary>{ui('微调皮肤')}</summary>
      <div className="ir-mini-pair">{knobs.map(([key,title,min,max])=><label key={key}>{title} · {p[key]}{key==='radius'?' px':'%'}
        <input type="range" min={min} max={max} value={p[key]} onChange={e=>patch({[key]:Number(e.target.value)})}/></label>)}
        {switches.map(([key,title])=><label key={key} className="dw-check"><input type="checkbox" checked={p[key]} onChange={e=>patch({[key]:e.target.checked})}/>{title}</label>)}
      </div>
    </details>
    <Personalize item={item} patch={patch} dark={dark} library={library}/>
  </>
}

export function SkinPreview({item,dark,title,mellow}:Omit<Props,'patch'>&{title:string}){
  const c=widgetPalette(item,dark,mellow),p={...defaults,...item.island}
  const clock=p.hour12?(p.seconds?'2:36:08 PM':'2:36 PM'):p.seconds?'14:36:08':'14:36'
  const alpha=Math.round(item.opacity*2.55).toString(16).padStart(2,'0')
  return <div className="ir-mini-example">
    <div style={{background:c.mist?mistFill(c.mist,c.paper,c.surface):c.paper+alpha,color:c.ink,borderColor:c.border?c.accent+'66':'transparent',
      fontFamily:c.font,fontWeight:item.decor?.fontWeight,borderRadius:c.radius,boxShadow:c.shadow?'0 4px 10px #0002':'none',fontSize:13*c.scale/100,paddingBlock:c.dense?6:9}}>
      <ArtPreview item={item}/>
      <b style={{color:c.accent}}><BrandMark06 size={18} opticalSmall/></b>
      <span style={{opacity:c.textOpacity/100}}>{item.title||title}</span>
      {p.progress&&<small style={{color:c.accent}}>2/5</small>}<time>{clock}</time>
    </div>
    {item.kind==='island'&&<small>{ui('悬停预览，点击固定展开，拖动调整位置。')}</small>}
  </div>
}
