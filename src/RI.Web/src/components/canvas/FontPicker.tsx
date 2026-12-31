import {useEffect,useLayoutEffect,useMemo,useRef,useState,useId,type KeyboardEvent as KeyEvent} from 'react'
import {createPortal} from 'react-dom'
import {ChevronDown,Check,RefreshCw,Star,Search,TriangleAlert} from 'lucide-react'
import { tr as localLabel, useInterfaceLanguage} from '../../utils/uiLanguage'
import {fontStack,weightOf,primaryFamily,ensureFont,type FontStyle} from '../../utils/fontRender'
import {availableWeights,chooseWeight,findFamily,previewSample,visibleFamilies,weightLabel,weightPatch,type FontPatch,type FontTab} from '../../utils/fontCatalog'
import {useFontLibrary,refreshFamilies,syncChoices} from '../../utils/fontLibrary'
import '../../styles/font-picker.css'
export type {FontPatch} from '../../utils/fontCatalog'

type Props={
  context:'prism'|'cut'|'subtitle'|'widgets';style:FontStyle;sample:string;disabled?:boolean
  onPreview:(style:FontPatch|null)=>void;onChange:(style:FontPatch)=>void
}
const tabs:[FontTab,string,string][]=[['all','全部','All'],['favorites','收藏','Favorites'],['recent','最近','Recent'],['cjk','中文','Chinese'],['latin','西文','Latin']]
const rowHeight=46
type Mode='family'|'weight'

export default function FontPicker(props:Props){
 const {style,sample,disabled,context}=props
 const en=useInterfaceLanguage()==='en'
 const msg=(zh:string,english:string)=>en?english:localLabel(zh)
 const {families,loaded,busy,prefs,error}=useFontLibrary()
 const input=useRef<HTMLInputElement>(null),panel=useRef<HTMLDivElement>(null),list=useRef<HTMLDivElement>(null)
 const host=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),weightTrigger=useRef<HTMLButtonElement>(null)
 const [mode,show]=useState<Mode>()
 const [tab,filter]=useState<FontTab>('all')
 const [term,search]=useState('')
 const [active,focus]=useState(-1)
 const [scroll,scrollTo]=useState(0)
 const [pos,place]=useState({left:0,top:0,width:376,height:448})
 const [axis,slide]=useState<number>()
 const [drag,sliding]=useState(false)
 const [loadError,warn]=useState(false)
 const [theme,tone]=useState('dark')
 const id=useId()
 const live=useRef(props);live.current=props
 const flight=useRef(0),frame=useRef(0),previewed=useRef(false)
 const current=useMemo(()=>findFamily(families,style.fontFamily),[families,style.fontFamily])
 const label=current?(en?current.family:current.name):primaryFamily(style.fontFamily)
 const missing=loaded&&!current
 const weight=weightOf(style)
 const weights=current?availableWeights(current):[]
 const variable=current?.variable
 const rows=useMemo(()=>visibleFamilies(families,tab,term,prefs),[families,tab,term,prefs])
 const length=mode==='weight'?weights.length:rows.length
 const familyPatch=(i:number)=>weightPatch(rows[i].family,chooseWeight(rows[i],weight))
 const patchAt=(i:number)=>mode==='weight'?weightPatch(style.fontFamily,weights[i]):familyPatch(i)
 function cancelPreview(){
   flight.current++;cancelAnimationFrame(frame.current)
   if(previewed.current){live.current.onPreview(null);previewed.current=false}
 }
 function preview(patch:FontPatch){
   const turn=++flight.current;cancelAnimationFrame(frame.current)
   frame.current=requestAnimationFrame(async()=>{
     try{
       await ensureFont(patch)
       if(turn!==flight.current||live.current.disabled)return
       previewed.current=true
       live.current.onPreview(patch)
     }catch{if(turn===flight.current)warn(true)}
   })
 }
 function close(restore=false){
   cancelPreview();show(undefined);sliding(false)
   if(restore)(mode==='weight'?weightTrigger:trigger).current?.focus({preventScroll:true})
 }
 function choose(patch:FontPatch){
   if(disabled)return
   cancelPreview()
   if(patch.fontFamily!==style.fontFamily||patch.fontWeight!==weight)live.current.onChange(patch)
   void syncChoices('used',primaryFamily(patch.fontFamily))
   close(true)
 }
 function reset(){
   cancelPreview();focus(-1);scrollTo(0)
   if(list.current)list.current.scrollTop=0
 }
 function open(which:Mode){
   if(disabled)return
   if(mode===which){close(true);return}
   const el=host.current
   tone(el?.closest('[data-prism-theme]')?.getAttribute('data-prism-theme')??
     el?.closest('[data-theme]')?.getAttribute('data-theme')??document.documentElement.dataset.theme??'dark')
   reset();filter('all');search('');slide(undefined);sliding(false);warn(false)
   show(which);void syncChoices()
 }
 useLayoutEffect(()=>{
   if(!mode)return
   const button=(mode==='weight'?weightTrigger:trigger).current
   if(!button)return
   const reposition=()=>{
     const rect=button.getBoundingClientRect(),w=window.innerWidth,h=window.innerHeight
     const width=Math.min(mode==='family'?376:290,w-18)
     const desired=mode==='family'?Math.min(448,110+Math.max(2,rows.length)*rowHeight):weights.length*34+(variable?96:48)
     const below=h-rect.bottom-14,above=rect.top-14
     const down=below>=Math.min(desired,315)||below>=above
     const height=Math.min(h-20,desired,Math.max(195,down?below:above))
     const left=Math.max(9,Math.min(w-width-9,rect.left>w/2?rect.right-width:rect.left))
     const top=Math.max(9,Math.min(h-height-9,down?rect.bottom+5:rect.top-height-5))
     place({left,width,top,height})
   }
   reposition()
   const outside=(e:PointerEvent)=>{
     if(!host.current?.contains(e.target as Node)&&!panel.current?.contains(e.target as Node))close()
   }
   const blur=()=>close()
   const escape=(e:KeyboardEvent)=>{
     if(e.key==='Escape'&&!e.isComposing){
       e.preventDefault();e.stopImmediatePropagation();close(true)
     }
   }
   const onScroll=(e:Event)=>{if(!panel.current?.contains(e.target as Node))reposition()}
   document.addEventListener('pointerdown',outside,true)
   window.addEventListener('resize',reposition)
   window.addEventListener('scroll',onScroll,true)
   window.addEventListener('keydown',escape,true)
   window.addEventListener('blur',blur)
   return ()=>{
     document.removeEventListener('pointerdown',outside,true)
     window.removeEventListener('resize',reposition)
     window.removeEventListener('scroll',onScroll,true)
     window.removeEventListener('keydown',escape,true)
     window.removeEventListener('blur',blur)
   }
 },[mode,weights.length,!!variable,rows.length])
 useLayoutEffect(()=>{
   if(mode)(mode==='family'?input.current:panel.current)?.focus({preventScroll:true})
 },[mode])
 useLayoutEffect(()=>()=>cancelPreview(),[])
 useEffect(()=>{if(disabled&&mode)close()},[disabled,mode])
 function step(index:number){
   if(!length)return
   const i=Math.max(0,Math.min(index,length-1));focus(i);preview(patchAt(i))
   const el=list.current;if(!el)return
   const height=mode==='weight'?34:rowHeight
   const top=i*height
   if(top<el.scrollTop)el.scrollTop=top
   else if(top+height>el.scrollTop+el.clientHeight)el.scrollTop=top+height-el.clientHeight
   scrollTo(el.scrollTop)
 }
 function keys(e:KeyEvent<HTMLDivElement>){
   e.stopPropagation()
   if(e.nativeEvent.isComposing)return
   if(e.key==='Tab'){close(true);return}
   if((e.target as HTMLElement).matches('input[type=range]')){
     if(e.key==='Enter'){e.preventDefault();choose(weightPatch(style.fontFamily,axis??weight))}
     return
   }
   const up=e.key==='ArrowUp'
   if(up||e.key==='ArrowDown'){
     e.preventDefault()
     step(active<0?(up?length-1:0):active+(up?-1:1))
   }else if(e.key==='Enter'&&!(e.target as HTMLElement).closest('button')){
     e.preventDefault()
     if(length)choose(patchAt(Math.max(0,Math.min(active,length-1))))
   }
 }
 const start=Math.max(0,Math.floor(scroll/rowHeight)-3)
 const end=Math.min(rows.length,start+Math.ceil(pos.height/rowHeight)+6)
 const portal=host.current?.closest('dialog[open]')??document.body
 const liveValue=axis??weight
 const cssName=fontStack(style.fontFamily)
 const status=loadError?msg('字体加载失败，请刷新','Could not load font. Refresh the list.'):error==='catalog'?msg('系统字体读取失败，可刷新重试','Windows fonts unavailable. Retry refresh.'):error==='preferences'?msg('收藏或最近使用未能同步','Could not sync font preferences'):null
 const selected=!current||(!variable&&!weights.includes(weight))
 return <div className="font-picker" data-font-picker={context} ref={host}>
   <div className="fp-field">
     <span>{msg('字体','Font')}</span>
     <button ref={trigger} type="button" data-font-trigger aria-haspopup="dialog" disabled={disabled} aria-expanded={mode==='family'}
       className="fp-trigger" title={missing?msg('缺少字体，原名称已保留 · ','Missing font, preserved · ')+style.fontFamily:style.fontFamily} onClick={()=>open('family')}>
       {missing&&<TriangleAlert className="fp-alert" size={13}/>}<b>{label}</b><ChevronDown size={13}/>
     </button>
   </div>
   <div className="fp-field">
     <span>{msg('字重','Weight')}</span>
     <button ref={weightTrigger} type="button" data-weight-trigger aria-haspopup="dialog" disabled={disabled||!current} aria-expanded={mode==='weight'}
       title={selected?msg('当前字重由系统匹配，点击选择可用字重','System-matched weight. Choose an available weight.'):String(weight)}
       className="fp-trigger" onClick={()=>open('weight')}>
       <b>{weightLabel(weight,en)} {weight}{variable?' · '+msg('可变','Variable'):selected&&current?' · '+msg('匹配','Matched'):''}</b><ChevronDown size={13}/>
     </button>
   </div>
   {missing&&<div className="fp-missing" data-font-missing>{msg('缺少该字体，暂用替代字形。原字体名已保留。','Missing font. Fallback in use. Original name kept.')}</div>}
   {mode&&createPortal(<div ref={panel} className="fp-pop" data-font-popup={mode} data-font-theme={theme}
      role="dialog" aria-label={mode==='family'?msg('选择字体','Choose font'):msg('选择字重','Choose weight')}
      tabIndex={-1} style={pos} onKeyDown={keys} onKeyUp={e=>e.stopPropagation()}
      onPointerDown={e=>e.stopPropagation()} onMouseDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}
      onDoubleClick={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()} onContextMenu={e=>e.stopPropagation()}>
     {mode==='family'?<>
       <div className="fp-searchline"><label><Search size={14}/><input data-font-query type="search" ref={input}
         value={term} placeholder={msg('搜索字体 · 中文名或英文名','Search localized or English names')}
         aria-label={msg('搜索字体','Search fonts')} role="combobox" aria-expanded aria-autocomplete="list" aria-controls={id}
         aria-activedescendant={active>=0?id+'-'+active:undefined}
         onChange={e=>{reset();search(e.currentTarget.value)}}/></label>
         <button type="button" title={msg('重新读取 Windows 字体','Refresh Windows fonts')} data-font-refresh disabled={busy} onClick={()=>{warn(false);reset();void refreshFamilies()}}><RefreshCw size={15}/></button>
       </div>
       <div className="fp-tabs">{tabs.map(([key,zh,english])=><button type="button" key={key}
         aria-pressed={tab===key} data-font-tab={key} onClick={()=>{filter(key);reset();input.current?.focus()}}>{en?english:localLabel(zh)}</button>)}
         <i/>{busy?'…':rows.length}
       </div>
       <div className="fp-options" role="listbox" id={id} ref={list} onScroll={e=>scrollTo(e.currentTarget.scrollTop)}
         onMouseLeave={()=>{focus(-1);cancelPreview()}}>
         <div style={{height:rows.length*rowHeight,position:'relative'}}>
           {rows.slice(start,end).map((f,k)=>{
             const i=start+k,isCurrent=f.family===current?.family
             const display=en?f.family:f.name
             const other=en?f.name:f.family
             const starred=prefs.favorites.includes(f.family)
             const info=[f.bundled?msg('内置','IR'):null,f.variable?'VF':null,other!==display?other:null].filter(Boolean).join(' · ')
             return <div className="fp-option" style={{top:i*rowHeight}} key={f.family} data-active={i===active} data-current={isCurrent}>
               <button type="button" title={starred?msg('取消收藏','Unstar'):msg('收藏字体','Add favorite')} data-font-fav={f.family}
                 className="fp-star" aria-pressed={starred} onMouseEnter={cancelPreview}
                 onClick={()=>{if(tab==='favorites')reset();else{focus(-1);cancelPreview()}void syncChoices(starred?'unstar':'star',f.family);input.current?.focus()}}>
                 <Star size={14} fill={starred?'currentColor':'none'}/>
               </button>
               <button type="button" id={id+'-'+i} role="option" aria-selected={isCurrent} data-font-row={f.family} tabIndex={-1}
                 title={display+' · '+f.family} className="fp-family" onMouseEnter={()=>{focus(i);preview(familyPatch(i))}}
                 onClick={()=>choose(familyPatch(i))}>
                 <span className="fp-label"><b>{display}</b>{info&&<small>{info}</small>}</span>
                 <span aria-hidden style={{fontFamily:fontStack(f.family),fontWeight:chooseWeight(f,weight)}} className="fp-sample">{previewSample(f,sample)}</span>
                 {isCurrent?<Check size={14}/>:<i/>}
               </button>
             </div>
           })}
         </div>
         {!rows.length&&<p>{busy?msg('正在读取字体…','Loading…'):term?msg('没有匹配的字体','No matching fonts'):tab==='favorites'?msg('点字体旁的星号加入收藏','Use the star to add a favorite'):msg('暂无记录','No fonts yet')}</p>}
       </div>
       <footer>{status??msg('悬停预览　↑ ↓ 选择　Enter 应用　Esc 取消','Hover to preview   ↑ ↓ Select   Enter Apply   Esc Cancel')}</footer>
     </>:<>
       <div className="fp-weight-head"><b>{label}</b><i/>{variable&&<small>{variable.join(' – ')}</small>}</div>
       {variable&&<div className="fp-axis"><input data-font-variable type="range" aria-label={msg('可变字重','Variable weight')} min={variable[0]} max={variable[1]} step={1}
         value={liveValue} onPointerDown={e=>{sliding(true);e.currentTarget.setPointerCapture(e.pointerId)}}
         onChange={e=>{const value=+e.currentTarget.value;slide(value);preview(weightPatch(style.fontFamily,value))}}
         onPointerUp={e=>{if(drag)choose(weightPatch(style.fontFamily,+e.currentTarget.value))}}
         onPointerCancel={()=>{sliding(false);slide(undefined);cancelPreview()}}
         onKeyUp={e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))choose(weightPatch(style.fontFamily,+e.currentTarget.value))}}/>
         <output>{liveValue}</output></div>}
       <div ref={list} role="listbox" className="fp-options fp-weights" onMouseLeave={()=>{focus(-1);if(!drag)cancelPreview()}}>
         {weights.map((n,i)=><button key={n} type="button" role="option" aria-selected={n===weight} data-font-weight={n}
           data-active={i===active} onMouseEnter={()=>{focus(i);preview(weightPatch(style.fontFamily,n))}} onClick={()=>choose(weightPatch(style.fontFamily,n))}>
           <span>{n}</span><b>{weightLabel(n,en)}</b><span className="fp-sample" style={{fontFamily:cssName,fontWeight:n}}>{current?previewSample(current,sample):'Aa'}</span>
           {n===weight?<Check size={14}/>:<i/>}
         </button>)}
       </div>
     </>}
   </div>,portal)}
 </div>
}
