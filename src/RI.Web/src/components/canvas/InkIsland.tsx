import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent as PE} from 'react'
import {GripVertical,ChevronDown,ChevronUp,Eraser,Check,Star,Pipette,Trash2,Undo2,Redo2,SlidersHorizontal,X} from 'lucide-react'
import {clamp} from '../../utils/bookArt'
import {type Pen,type Dock,hsv,toHex,hex} from '../../utils/brushEngine'
import {useInk,setInk,setTip,pickColor} from '../../utils/inkStore'
import {pens,Slider} from './InkSettings'
export type Tool=Pen|'erase'
const tools=[...pens,['erase','橡皮擦',Eraser]] as const
const palette=(
  '252326 47444A 6B6870 918E92 B9B7BB DDDCDA F9F4EA FFFFFF '+
  '982D3A DC5145 EC7561 E78094 C6487B F5A9C0 EBD0D6 EAD8CF '+
  'A5542F E08035 F6B946 FBE384 FFEEC5 C99D72 956749 613F30 '+
  '275C50 408D79 62BA9B 9DDFCB 65834D 98B675 BAD489 E3EAB0 '+
  '17375F 3463A3 618DDB 8CBDFA B1DFEA 4CA6B8 3B7180 8598BA '+
  '563F74 7555AC 9A7AC4 BDA2DD D6C9FB FCF474 B6F97E FFABC9'
).split(' ').map(s=>'#'+s)
const names:Record<string,string>={get '#F6B946'() { return ui("暖琥珀") },get '#252326'() { return ui("炭墨黑") },get '#DC5145'() { return ui("朱砂红") },get '#3463A3'() { return ui("靛青蓝") },get '#65834D'() { return ui("抹茶绿") },get '#FFABC9'() { return ui("樱雾粉") }}
function Palette({pen,sample}:{pen:Pen;sample:()=>void}){
  useUiLocale()

  const cfg=useInk(),color=cfg[pen].color
  const [custom,show]=useState(false)
  const [draft,setDraft]=useState(color)
  const [tone,change]=useState(hsv(color))
  const [h,s,v]=tone
  const star=cfg.stars.includes(color)
  const choose=(c:string)=>{setDraft(c);change(hsv(c));pickColor(pen,c)}
  const adjust=(a:number,b:number,c:number)=>{
    change([a,b,c])
    const color=toHex(a,b,c)
    setDraft(color);setTip(pen,{color})
  }
  const sv=(e:PE<HTMLDivElement>)=>{
    const r=e.currentTarget.getBoundingClientRect()
    adjust(h,clamp((e.clientX-r.x)/r.width),1-clamp((e.clientY-r.y)/r.height))
  }
  const swatches=(colors:string[],main=false)=><div className="ir-swatches">{colors.map(c=>
    <button key={c} style={{backgroundColor:c}} aria-pressed={c===color} title={names[c]??c} aria-label={main?names[c]??c:c} onClick={()=>choose(c)}>
      {c===color&&<Check size={13} strokeWidth={3}/>}
    </button>)}</div>
  return <>
    <div className="ir-ink-row"><strong>{custom?ui("自定义颜色"):ui("色板")}</strong>
      <button title={ui("从书页图片吸色")} onClick={sample}><Pipette size={15}/></button>
      <button title={star?ui("取消收藏"):ui("收藏颜色")} onClick={()=>setInk({stars:star?cfg.stars.filter(c=>c!==color):[color,...cfg.stars].slice(0,24)})}><Star size={15} fill={star?'currentColor':'none'}/></button>
      <button onClick={()=>show(!custom)}>{custom?ui("预设"):ui("自定义")}</button>
    </div>
    {custom?<><div className="ir-spectrum" style={{backgroundColor:'hsl('+h+' 100% 50%)'}}
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);sv(e)}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))sv(e)}}
      onLostPointerCapture={()=>pickColor(pen,color)}>
      <i style={{left:s*100+'%',top:(1-v)*100+'%'}}/></div>
      <input className="ir-hue" type="range" aria-label={ui("色相")} min="0" max="360" value={h} onChange={e=>adjust(+e.target.value,s,v)} onPointerUp={()=>pickColor(pen,color)}/>
      <label className="ir-hex"><i style={{background:color}}/>HEX<input aria-label="HEX" value={draft} maxLength={7}
        onChange={e=>{const value=e.target.value.toUpperCase();setDraft(value);const c=value.startsWith('#')?value:'#'+value;if(hex(c))choose(c)}}
        onBlur={()=>setDraft(color)}/></label>
    </>:swatches(palette,true)}
    <Slider label={ui("不透明度")} value={cfg[pen].opacity} min={1} set={opacity=>setTip(pen,{opacity})}/>
    {!!cfg.recent.length&&<><small>{ui("最近使用")}</small>{swatches(cfg.recent)}</>}
    {!!cfg.stars.length&&<><small>{ui("我的收藏")}</small>{swatches(cfg.stars)}</>}
  </>
}

// Limit sampling to the local image hit on the page. Never capture the desktop.
async function readPixel(img:HTMLImageElement,x:number,y:number){
  const url=new URL(img.currentSrc||img.src)
  if(url.origin!=='https://ir-media.local')throw Error()
  const box=img.getBoundingClientRect(),card=img.closest<HTMLElement>('.journal-sticker')
  const angle=Number(card?.dataset.angle??0)*Math.PI/180
  const dx=x-box.left-box.width/2,dy=y-box.top-box.height/2
  const scale=Math.min(img.clientWidth/img.naturalWidth,img.clientHeight/img.naturalHeight)
  const u=.5+(dx*Math.cos(angle)+dy*Math.sin(angle))/(scale*img.naturalWidth)
  const v=.5+(dy*Math.cos(angle)-dx*Math.sin(angle))/(scale*img.naturalHeight)
  if(!(u>=0&&v>=0&&u<1&&v<1))throw Error()
  const source=new Image()
  source.crossOrigin='anonymous';source.src=url.href
  await source.decode()
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1
  const ctx=canvas.getContext('2d')!
  ctx.drawImage(source,Math.floor(u*source.naturalWidth),Math.floor(v*source.naturalHeight),1,1,0,0,1,1)
  const pixel=ctx.getImageData(0,0,1,1).data
  if(!pixel[3])throw Error()
  return '#'+Array.from(pixel.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
}

type Props={tool:Tool;choose:(t:Tool)=>void;pressure:boolean;page:number;undo:boolean;redo:boolean;revise:(action:'undo'|'redo'|[])=>void}
export function InkIsland({tool,choose,pressure,page,undo,redo,revise}:Props){
  useUiLocale()

  const cfg=useInk(),mini=cfg.folded,key=mini?'mini':'open',pos=cfg[key]
  const pen=tool==='erase'?'pen':tool,t=cfg[pen]
  const [panel,set]=useState(''),[tip,message]=useState('')
  const bar=useRef<HTMLDivElement>(null),pop=useRef<HTMLDivElement>(null)
  const [moving,drag]=useState<Dock>()
  const origin=useRef<{id:number;x:number;y:number;pos:Dock}|undefined>(undefined)
  const Icon=tools.find(([id])=>id===tool)![2]
  const toggle=(p:string)=>{
    if(tool==='erase'&&(p==='tip'||p==='color'))choose('pen')
    message('');set(panel===p?'':p)
  }
  const fold=()=>{set('');message('');setInk({folded:!mini})}
  useLayoutEffect(()=>{
    const el=bar.current!,leaf=el.parentElement!
    function place(){
      const w=leaf.clientWidth,h=leaf.clientHeight
      const [x,y]=moving??pos
      const left=10+Math.max(0,w-el.offsetWidth-20)*x,top=10+Math.max(0,h-el.offsetHeight-20)*y
      el.style.left=left+'px';el.style.top=top+'px'
      const p=pop.current
      if(p){
        p.style.left=clamp(left+(el.offsetWidth-p.offsetWidth)/2,8,Math.max(8,w-p.offsetWidth-8))+'px'
        const below=top+el.offsetHeight+7,above=top-7
        const down=h-below>=above
        p.style.maxHeight=Math.max(72,(down?h-below:above)-8)+'px'
        p.style.top=(down?below:above-p.offsetHeight)+'px'
      }
    }
    const observer=new ResizeObserver(place)
    observer.observe(leaf);observer.observe(el);if(pop.current)observer.observe(pop.current)
    place()
    return ()=>observer.disconnect()
  },[moving,pos,panel,mini])
  useEffect(()=>{
    const leaf=bar.current!.parentElement!
    let live=true
    const outside=(e:PointerEvent)=>{
      if((e.target as Element).closest('.ink-bar'))return
      if(panel==='pick'&&leaf.contains(e.target as Node)){
        e.preventDefault();e.stopImmediatePropagation()
        leaf.classList.add('ir-picking')
        const img=document.elementsFromPoint(e.clientX,e.clientY).find(el=>el instanceof HTMLImageElement&&leaf.contains(el)) as HTMLImageElement|undefined
        leaf.classList.remove('ir-picking')
        if(img)void readPixel(img,e.clientX,e.clientY).then(c=>{if(live){pickColor(pen,c);message('');set('')}}).catch(()=>{if(live)message(ui("无法取色，请换一处"))})
        else message(ui("请点击图片内的颜色"))
        return
      }
      message('');set('')
    }
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&panel){set('');message('');e.stopImmediatePropagation();e.preventDefault()}}
    document.addEventListener('pointerdown',outside,true)
    window.addEventListener('keydown',escape,true)
    return ()=>{live=false;document.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',escape,true)}
  },[panel,pen])
  const start=(e:PE<HTMLDivElement>)=>{
    e.stopPropagation()
    if(e.button!==0||origin.current||(e.target as Element).closest('button,input'))return
    e.preventDefault();set('');message('')
    origin.current={id:e.pointerId,x:e.clientX,y:e.clientY,pos}
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move=(e:PE<HTMLDivElement>)=>{
    const a=origin.current,el=e.currentTarget,leaf=el.parentElement!
    if(!a||a.id!==e.pointerId)return
    const axis=(v:number,delta:number,space:number)=>clamp(v+delta/Math.max(1,space-20))
    drag([axis(a.pos[0],e.clientX-a.x,leaf.clientWidth-el.offsetWidth),axis(a.pos[1],e.clientY-a.y,leaf.clientHeight-el.offsetHeight)])
  }
  const release=()=>{
    if(moving){
      const el=bar.current!,leaf=el.parentElement!
      const snap=(x:number,w:number)=>x*w<18?0:(1-x)*w<18?1:x
      setInk({[key]:[snap(moving[0],leaf.clientWidth-el.offsetWidth),snap(moving[1],leaf.clientHeight-el.offsetHeight)]})
    }
    origin.current=undefined;drag(undefined)
  }
  return <>
    <div ref={bar} className={'ink-bar ir-island'+(moving?' moving':'')} data-folded={mini} data-panel={panel}
      onPointerDown={start} onPointerMove={move} onLostPointerCapture={release}
      onDoubleClick={e=>{if(!(e.target as Element).closest('button'))setInk({[key]:mini?[1,1]:[.5,0]})}}>
      <span className="ir-grip" title={ui("拖动工具栏 · 双击复位")}><GripVertical size={16}/></span>
      {mini?<button title={ui("展开画笔工具栏")} onClick={fold}><Icon size={16}/><i className="ir-dot" style={{background:t.color}}/>{tool==='erase'?ui("橡皮"):t.size}</button>:
        <>
          {tools.map(([id,name,Symbol])=><button key={id} title={ui(name)} aria-label={ui(name)} aria-pressed={id===tool} onClick={()=>{choose(id);set('');message('')}}><Symbol size={16}/></button>)}
          <em/>
          <button title={ui("颜色")} aria-label={ui("颜色")} aria-pressed={panel==='color'} onClick={()=>toggle('color')}><i className="ir-dot" style={{background:t.color}}/></button>
          <button title={ui("笔尖与平滑")} aria-label={ui("笔尖与平滑")} aria-pressed={panel==='tip'} onClick={()=>toggle('tip')}><SlidersHorizontal size={15}/>{t.size}</button>
          <em/>
          <button title={ui("撤销")} disabled={!undo} onClick={()=>revise('undo')}><Undo2 size={15}/></button>
          <button title={ui("重做")} disabled={!redo} onClick={()=>revise('redo')}><Redo2 size={15}/></button>
          <button title={ui("清空当前页笔迹")} onClick={()=>toggle('clear')}><Trash2 size={14}/></button>
          <small title={ui("数位板驱动需启用 Windows Ink")} className={pressure?'ink-ready':''}>{pressure?ui("压感笔已接入"):ui("第 ")+page+ui(" 页")}</small>
        </>}
      <button title={mini?ui("展开画笔"):ui("折叠画笔")} onClick={fold}>{mini?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</button>
    </div>
    {panel&&<div ref={pop} className="ink-bar ir-pop" onPointerDown={e=>e.stopPropagation()}>
      {panel==='color'?<Palette pen={pen} sample={()=>{message(ui("点击书页图片取色"));set('pick')}}/>:panel==='tip'?<>
        <div className="ir-ink-row"><strong>{ui("笔尖与平滑")}</strong><span style={{background:t.color,opacity:t.opacity/100,height:Math.min(22,t.size)}}/></div>
        <Slider label={ui("笔尖大小")} min={1} max={64} unit="" value={t.size} set={size=>setTip(pen,{size})}/>
        <div className="ir-sizes">{[1,3,6,10,16,32].map((n,i)=><button key={n} aria-label={[ui("极细"),ui("细"),ui("中"),ui("粗"),ui("特粗"),ui("宽幅")][i]} aria-pressed={n===t.size} onClick={()=>setTip(pen,{size:n})}>{n}</button>)}</div>
        <Slider label={ui("笔迹平滑")} value={t.smooth} set={smooth=>setTip(pen,{smooth})}/>
        <Slider label={ui("不透明度")} value={t.opacity} min={1} set={opacity=>setTip(pen,{opacity})}/>
      </>:panel==='pick'?<div className="ir-ink-row">{tip}<button title={ui("取消取色")} onClick={()=>set('')}><X size={15}/></button></div>:
      <div className="ir-ink-row">{ui("清空第")} {page} {ui("页笔迹？")}<button onClick={()=>set('')}>{ui("取消")}</button><button onClick={()=>{revise([]);set('')}}>{ui("确认清空")}</button></div>}
    </div>}
  </>
}
