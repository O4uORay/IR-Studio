import { tr as ui } from '../../../utils/uiLanguage.ts'
import { createPortal } from 'react-dom'
import { createTransform, validCutEffect, effectPrefix as prefix, copyLanes, insertEffects, removeEffect, moveEffect, toggleEffect, resetEffect, updateEffect } from './InspectorOps'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronRight, Search, Move, Link2, Link2Off, ArrowDown, ArrowUp, ClipboardPaste, Copy, CopyPlus, Diamond, Eye, EyeOff, Plus, RotateCcw, Save, Scissors, Trash2, X } from 'lucide-react'
import { invoke } from '../../../bridge'
import {
  BUILTIN_PRESETS, createEffectNode, EFFECT_CATALOG, HSL_BANDS,
  validEffectNode, type AnyEffectNode, type EditorPreset
} from '../../../utils/imageEffects'
import { parseCubeLut } from '../../../utils/cubeLut'
import { effectKey, readEffect, storeEffect } from '../../../utils/effectClipboard'
import { EffectInspector } from '../editor/EffectInspector'
import { EffectVisualTileArt } from '../editor/EffectToolLibrary'
import { getValue, keyLabel } from './automation'
import { type Clip, type Keys, uid, type CutEffect, type TransformEffect } from './types'
import { Animated, Param, Section, reveal, useEditor } from './InspectorControls'

const labels: Record<string,string> = {
  tint:'色调', highlights:'高光', shadows:'阴影', midtones:'中间调', whites:'白场', blacks:'黑场', vibrance:'自然饱和度',
  x:'色轮 X',y:'色轮 Y',luma:'明度', lumaSat:'亮度 / 饱和度', satSat:'饱和度 / 饱和度',
  clarity:'清晰度', texture:'纹理', sharpenAmount:'锐化数量', sharpenRadius:'锐化半径', sharpenThreshold:'边缘阈值',
  radius:'半径',x1:'起点 X',x2:'终点 X',y1:'起点 Y',y2:'终点 Y',feather:'羽化',angle:'角度',
  vignetteAmount:'暗角强度',vignetteMidpoint:'暗角中点',vignetteRoundness:'圆度',vignetteFeather:'暗角羽化',distortion:'镜头畸变',
  diffusionAmount:'扩散强度',diffusionRadius:'扩散半径',glowAmount:'辉光强度',glowThreshold:'辉光阈值',glowRadius:'辉光半径',glowWarmth:'辉光暖度',
  falloff:'渐变衰减',colorX:'颜色 X',colorY:'颜色 Y',colorAmount:'颜色强度',vintage:'复古过渡',
  halationAmount:'光晕强度',halationRadius:'光晕半径',halationThreshold:'高光阈值',
  amount:'颗粒量',size:'颗粒大小',roughness:'粗糙纹理',redAmount:'红通道量',greenAmount:'绿通道量',blueAmount:'蓝通道量',
  redSize:'红颗粒尺寸',greenSize:'绿颗粒尺寸',blueSize:'蓝颗粒尺寸',highlightsWeight:'高光颗粒',midtonesWeight:'中间调颗粒',
  shadowsWeight:'阴影颗粒',sharpen:'边缘微锐化',...Object.fromEntries(HSL_BANDS.map(b => [b.key,b.label]))
}
function parameterName(path:string) {
  if (path === 'strength') return ui("效果强度")
  const parts = path.split('.').slice(1)
  if (parts[1] === 'levels') return ['RGB',ui("红"),ui("绿"),ui("蓝")][+parts[2]] + ' · ' + [ui("输入黑"),ui("中间调"),ui("输入白"),ui("输出黑"),ui("输出白")][+parts[3]]
  return parts.map(k => labels[k] ? ui(labels[k]) : (/^\d+$/.test(k) ? String(Number(k)+1) : keyLabel(k))).join(' · ')
}

/** The actual Prism widgets remain the single source of parameter ranges and editor behavior.
 * The animation picker traverses scalar leaves; preset names, curve topology and discrete switches stay static. */
function parameterPaths(node: AnyEffectNode) {
  const paths = ['strength']
  function visit(value:unknown, path:string) {
    if (/\.(?:curves|quality|seed|lutSize)$/.test(path)) return
    if (typeof value === 'number') paths.push(path)
    else if (value && typeof value === 'object') {
      for (const [k,v] of Object.entries(value)) visit(v,path + '.' + k)
    }
  }
  visit(node.params,'params')
  return paths
}


type Chain = {name:string; id:string; effects:CutEffect[]; keys?:Keys}
const presetKey = 'ir.cut.animated-presets.v1'
function loadSaved():Chain[] {
  try {
    const data = JSON.parse(localStorage.getItem(presetKey) ?? '[]')
    return Array.isArray(data) ? data.filter(p => typeof p?.name === 'string' && Array.isArray(p.effects) && p.effects.every(validCutEffect)) : []
  } catch { return [] }
}
// A plain node stays interoperable with the photo editor. Animation metadata lives only in this WebView.
let animatedCopy: {snapshot:string; keys:Keys} | undefined
// A Cut-only transform never pollutes Prism's still-image clipboard.
let transformCopy:TransformEffect|undefined
const copiedEffect=()=>transformCopy??readEffect()

function EffectsAnimation({node}:{node:AnyEffectNode}) {
  const { raw } = useEditor()
  const [path,setPath] = useState('strength')
  const all = parameterPaths(node)
  const animated = all.filter(p => raw.keys[prefix(node.id) + p]?.length)
  const listed = [...new Set([all.includes(path) ? path : 'strength',...animated])]
  return <div className="ci-animate-fx">
    <div className="ci-select-fx">
      <span>{ui("动画参数")}</span>
      <select value={listed[0]} aria-label={ui("选择效果动画参数")} onChange={e => setPath(e.target.value)}>
        {all.map(p => <option key={p} value={p}>{parameterName(p)}{animated.includes(p) ? ' ◆' : ''}</option>)}
      </select>
    </div>
    {listed.map(p => {
      const key = prefix(node.id) + p
      return <Animated key={key} path={key} label={parameterName(p)}>
        <output>{+Number(getValue({ ...raw, effects:[node] }, key)).toFixed(3)}</output>
      </Animated>
    })}
  </div>
}

function ExtraTransform({node}:{node:TransformEffect}){
  const {api}=useEditor()
  const root=prefix(node.id)+'params.'
  const [linked,setLinked]=useState(node.params.scaleX===node.params.scaleY)
  return <Section label={ui(node.name)} actions={<button className="ci-link" aria-pressed={linked} title={ui("等比缩放")}
    onClick={()=>setLinked(!linked)}>{linked?<Link2 size={12}/>:<Link2Off size={12}/>}{ui("等比")}</button>}>
    <Param path={root+'x'} label={ui("位移 X")} min={-api.seq.width*4} max={api.seq.width*4} unit="px" slider={false}/>
    <Param path={root+'y'} label={ui("位移 Y")} min={-api.seq.height*4} max={api.seq.height*4} unit="px" slider={false}/>
    <Param path={root+'scaleX'} label={ui("缩放 X")} max={1000} unit="%" also={linked?root+'scaleY':undefined} slider={false}/>
    <Param path={root+'scaleY'} label={ui("缩放 Y")} max={1000} unit="%" also={linked?root+'scaleX':undefined} slider={false}/>
    <Param path={root+'rotation'} label={ui("旋转")} min={-36000} max={36000} unit="°" slider={false}/>
    <Param path={root+'opacity'} label={ui("不透明度")} unit="%"/>
    <details><summary>{ui("锚点")}</summary>
      <Param path={root+'anchorX'} label={ui("锚点 X")} min={-100} max={200} unit="%"/>
      <Param path={root+'anchorY'} label={ui("锚点 Y")} min={-100} max={200} unit="%"/>
    </details>
    <Param path={prefix(node.id)+'strength'} label={ui("效果强度")} unit="%"/>
  </Section>
}
type Spot={x:number;y:number}
function EffectMenu({spot,add,close,canPaste,paste}:{spot:Spot;add:(node:CutEffect)=>void;close:()=>void;canPaste:boolean;paste:()=>void}){
  const [prism,showPrism]=useState(false),[query,search]=useState('')
  const root=useRef<HTMLDivElement>(null)
  const term=query.trim().toLowerCase()
  useEffect(()=>{
    const dismiss=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))close()}
    const key=(e:globalThis.KeyboardEvent)=>{if(e.key==='Escape'){close();e.stopImmediatePropagation()}}
    window.addEventListener('pointerdown',dismiss,true)
    window.addEventListener('keydown',key,true)
    return ()=>{window.removeEventListener('pointerdown',dismiss,true);window.removeEventListener('keydown',key,true)}
  },[])
  const x=Math.min(Math.max(spot.x,5),innerWidth-212),y=Math.min(Math.max(spot.y-8,6),innerHeight-154)
  const results=EFFECT_CATALOG.filter(f=>('prism '+ui(f.name)+' '+ui(f.shortName)+' '+f.name+' '+f.shortName+' '+f.type).toLowerCase().includes(term))
  const showTransform='变换 transform'.includes(term)
  const choices=results.map(f=><button key={f.type} role="menuitem" data-ci-add={f.type} title={ui(f.description)}
    onClick={()=>add(createEffectNode(f.type) as AnyEffectNode)}>
    <span className="ci-mini"><EffectVisualTileArt type={f.type}/></span>{ui(f.name)}
  </button>)
  return createPortal(<div className="ci-context" role="menu" aria-label={ui("添加效果")} ref={root}
    style={{left:x,top:y}} onContextMenu={e=>e.preventDefault()}>
    <div className="ci-fx-search"><Search size={13}/>
      <input placeholder={ui("搜索效果")} aria-label={ui("搜索效果")} autoFocus value={query}
        onChange={e=>search(e.target.value)} onKeyDown={e=>{
          if(e.key==='Enter'&&!e.nativeEvent.isComposing){
            if(showTransform&&term)add(createTransform())
            else if(term&&results.length)add(createEffectNode(results[0].type) as AnyEffectNode)
            else showPrism(true)
          }
        }}/>
    </div>
    {showTransform&&<button role="menuitem" data-ci-add="transform" onMouseEnter={()=>showPrism(false)}
      onClick={()=>add(createTransform())}><Move size={14}/>{ui("变换")}</button>}
    {!term?<><button data-ci-prism aria-haspopup="menu" aria-expanded={prism} onMouseEnter={()=>showPrism(true)}
      onFocus={()=>showPrism(true)} onClick={()=>showPrism(true)}><span className="ci-fx-glyph">ƒx</span>Prism<i/><ChevronRight size={13}/></button>
      {prism&&<div role="menu" className="ci-prism-flyout" style={{top:Math.min(44,innerHeight-y-368),left:x+436>innerWidth?-210:201}}>{choices}</div>}
      <hr/>
      <button role="menuitem" disabled={!canPaste} onMouseEnter={()=>showPrism(false)} onClick={()=>{close();paste()}}>
        <ClipboardPaste size={14}/>{ui("粘贴效果")}<i/><small>Ctrl+V</small>
      </button></>:<div className="ci-results" style={{maxHeight:innerHeight-y-78}}>
        {choices.length?choices:!showTransform&&<small>{ui("没有匹配的效果")}</small>}
      </div>}
  </div>,document.querySelector('.ir-cut')??document.body)
}
export default function InspectorEffects() {
  const ctx = useEditor()
  const { raw, shown, replace, api, local } = ctx
  const latest = useRef(ctx)
  latest.current = ctx
  const [active,setActive] = useState('')
  const [menu,setMenu] = useState<Spot>()
  const [user,setUser] = useState<EditorPreset[]>([])
  const [saved,setSaved] = useState<Chain[]>(loadSaved)
  const [saveName,setSaveName] = useState<string>()
  const [pasteReady,setPasteReady] = useState(() => !!copiedEffect())
  const [drag,setDrag] = useState<string>()
  const fx = shown.effects.find(n => n.id === active) ?? shown.effects.at(-1)
  const chain = raw.effects
  const chosen = chain.find(n => n.id === fx?.id)
  const idx = chain.findIndex(n => n.id === fx?.id)
  const snapshot = useRef<Clip | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let mounted = true
    void invoke<EditorPreset[]>('imageEditorLoadPresets').then(data => {
      if (mounted && Array.isArray(data)) setUser(data.filter(p => Array.isArray(p?.effects) && p.effects.every(validEffectNode)))
    }).catch(() => {})
    function refresh(e:StorageEvent) {
      if(e.key==='ir.prism.effect.v1')transformCopy=undefined
      setPasteReady(!!copiedEffect())
    }
    window.addEventListener('storage',refresh)
    return () => { mounted = false; window.removeEventListener('storage',refresh) }
  }, [])
  function open(x?:number,y?:number){
    if(api.seq.tracks[raw.track].locked)return api.notice(ui("轨道已锁定"))
    const rect=panel.current?.getBoundingClientRect()
    setMenu({x:x??(rect?.left??0)+10,y:y??(rect?.top??0)+40})
  }
  useEffect(()=>{
    const request=(e:Event)=>{
      const {id,x,y}=(e as CustomEvent<{id:string;x?:number;y?:number}>).detail
      if(id===raw.id)open(x,y)
    }
    window.addEventListener('cut-fx-menu',request)
    return ()=>window.removeEventListener('cut-fx-menu',request)
  },[raw.id,api.seq.tracks[raw.track].locked])
  function focus() {
    panel.current?.focus({ preventScroll:true })
  }
  function insert(nodes:CutEffect[], lanes:Keys = {}, clear = false) {
    try {
      const next = insertEffects(raw,nodes,api.seq.fps,chosen?.id,lanes,clear)
      if (nodes.some(n => Object.values(copyLanes(lanes,n.id)).some(a => (a.at(-1)?.t ?? 0) > raw.duration))) {
        api.notice(ui("已按片段长度等比压缩效果动画"))
      }
      replace(next)
      setActive(next.effects[clear ? 0 : idx + 1]?.id ?? '')
      setMenu(undefined)
      focus()
    } catch (err) { api.notice((err as Error).message) }
  }
  function remove(id:string) {
    const next = removeEffect(raw,id)
    replace(next)
    setActive(next.effects[Math.max(0,idx-1)]?.id ?? '')
    focus()
  }
  function toggle(id:string) {
    replace(toggleEffect(raw,id))
  }
  function reset(id:string) {
    replace(resetEffect(raw,id))
    api.notice(ui("已重置效果及其动画，可撤销"))
  }
  function move(id:string, to:number) {
    replace(moveEffect(raw,id,to))
    setActive(id)
  }
  function transfer(cut:boolean, staticOnly = false) {
    if (!chosen || !fx) return
    const source = staticOnly ? fx : chosen
    try {
      if(source.type==='transform')transformCopy=structuredClone(source)
      else{
        if (!storeEffect(source,localStorage)) throw Error()
        transformCopy=undefined
      }
      animatedCopy = { snapshot:JSON.stringify(source),keys:staticOnly ? {} : copyLanes(raw.keys,chosen.id) }
      setPasteReady(true)
      if (cut) remove(chosen.id)
      api.notice(staticOnly ? ui("已复制当前效果参数") : cut ? ui("已剪切效果及动画") : ui("已复制效果及动画"))
    } catch { api.notice(ui("无法写入效果剪贴板，原效果已保留")) }
  }
  function paste() {
    const node = copiedEffect()
    if (!node) return api.notice(ui("效果剪贴板为空"))
    insert([node], animatedCopy?.snapshot === JSON.stringify(node) ? animatedCopy.keys : {})
  }
  function shortcut(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable=true]') || e.nativeEvent.isComposing || api.seq.tracks[raw.track].locked) return
    const action = effectKey(e.key, e.ctrlKey || e.metaKey,e.shiftKey,e.altKey)
    if (!action) return
    e.stopPropagation()
    e.preventDefault()
    if (action === 'paste') paste()
    else if (chosen) {
      if (action === 'duplicate') insert([chosen],raw.keys)
      else if (action === 'delete') remove(chosen.id)
      else transfer(action === 'cut')
    }
  }
  async function lut(id:string) {
    try {
      const result = await invoke<{lutId:string;name:string;text:string}|null>('imageEditorPickLut')
      if (!result || !panel.current) return
      const parsed = parseCubeLut(result.text, result.name)
      const { api:current, raw:clip, replace:update } = latest.current
      if (current.seq.tracks[clip.track].locked || !clip.effects.some(n => n.id === id)) return
      current.registerLut(result.lutId,parsed)
      update(updateEffect(clip,id,{lutId:result.lutId,lutName:result.name,lutKind:parsed.kind,lutSize:parsed.size},latest.current.local))
    } catch (err) { api.notice((err as Error).message) }
  }
  function params(id:string, patch:Record<string,unknown>, discrete = false) {
    try {
      const next = updateEffect(raw,id,patch,local)
      if (!discrete) snapshot.current ??= raw
      replace(next, discrete ? undefined : id + '.' + Object.keys(patch).join('-'))
    } catch (err) { api.notice((err as Error).message) }
  }
  function save(next:Chain[]) {
    try { localStorage.setItem(presetKey,JSON.stringify(next)); setSaved(next); setSaveName(undefined) }
    catch { api.notice(ui("未能保存预设，请检查本地存储空间")) }
  }
  function store() {
    const name = saveName?.trim()
    if (!name || !chain.length) return
    const keys = Object.fromEntries(Object.entries(raw.keys).filter(([p]) => p.startsWith('effects.')))
    save([{ name,id:uid(),effects:chain,keys },...saved])
  }
  return <div className="ci-effects ir-prism-editor" tabIndex={-1} ref={panel} onKeyDown={shortcut}
    onContextMenu={e=>{
      if((e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]'))return
      e.preventDefault();e.stopPropagation();open(e.clientX,e.clientY)
    }}>
    {menu&&<EffectMenu spot={menu} canPaste={pasteReady} paste={paste} add={n=>insert([n])} close={()=>setMenu(undefined)}/>}
    <div className="ci-actions">
      <button type="button" className="ci-add" aria-label={ui("添加效果")} aria-expanded={!!menu}
        onClick={()=>open()}><Plus size={13}/>{ui("添加效果")}</button>
      <select aria-label={ui("应用 Prism 预设")} title={ui("应用预设，替换当前效果链")} value="" onChange={e => {
        const preset:Chain|undefined = [...saved,...user,...BUILTIN_PRESETS].find(p => p.id === e.target.value)
        if (preset) insert(preset.effects,preset.keys,true)
      }}>
        <option value="">{ui("预设")}</option>
        {!!saved.length && <optgroup label={ui("剪辑预设")}>{saved.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        {!!user.length && <optgroup label={ui("Prism · 我的")}>{user.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        <optgroup label={ui("Prism · 内置")}>{BUILTIN_PRESETS.map(p => <option key={p.id} value={p.id}>{ui(p.name)}</option>)}</optgroup>
      </select>
      <button type="button" className="ci-icon" title={ui("管理动画预设")} aria-label={ui("管理动画预设")} aria-expanded={saveName !== undefined}
        onClick={() => setSaveName(saveName === undefined ? raw.name : undefined)}><Save size={14}/></button>
      <button type="button" className="ci-icon" aria-label={ui("粘贴效果")} title={ui("粘贴效果 Ctrl+V")} disabled={!pasteReady} onClick={paste}><ClipboardPaste size={14}/></button>
    </div>
    {saveName !== undefined && <div className="ci-body">
      <div className="ci-pair"><input className="ci-input" aria-label={ui("动画预设名称")} value={saveName} maxLength={64}
        placeholder={ui("预设名称")} onChange={e => setSaveName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) store() }}/>
        <button type="button" className="ci-add" disabled={!chain.length || !saveName.trim()} onClick={store}>{ui("保存")}</button>
      </div>
      {saved.map(p => <div className="ci-pair" key={p.id}><span>{p.name}</span>
        <button type="button" className="ci-icon" aria-label={ui("删除预设 ") + p.name} onClick={() => save(saved.filter(q => q.id !== p.id))}><X size={13}/></button></div>)}
    </div>}
    {!chain.length&&<div className="ci-fx-empty">
      <button aria-label={ui("快速添加变换")} className="ci-add" onClick={()=>insert([createTransform()])}><Move size={13}/>{ui("变换")}</button>
      <small>{ui("在面板内右键添加效果")}</small>
    </div>}
    {fx && chosen && <>
      <ol className="ci-chain" aria-label={ui("效果链")}>
        {chain.map((n,i) => {
          const count = Object.keys(copyLanes(raw.keys,n.id)).length
          return <li key={n.id} data-active={n.id === fx.id} data-drag={n.id === drag} draggable={!api.seq.tracks[raw.track].locked}
            onDragStart={e => { e.dataTransfer.setData('application/x-ir-cut-effect',n.id); setDrag(n.id) }}
            onDragEnd={() => setDrag(undefined)} onDragOver={e => { if (drag) e.preventDefault() }}
            onDrop={e => { if (drag) {e.preventDefault(); e.stopPropagation(); move(drag,i); setDrag(undefined)} }}>
            <button type="button" aria-label={(n.enabled?ui("禁用"):ui("启用")) + ' ' + ui(n.name)} className="ci-icon" title={n.enabled?ui("禁用效果"):ui("启用效果")}
              onClick={() => toggle(n.id)}>{n.enabled?<Eye size={13}/>:<EyeOff size={13}/>}</button>
            <button type="button" className="ci-node" aria-pressed={n.id === fx.id} onClick={() => setActive(n.id)}>
              <span>{n.type==='transform'?<Move size={14}/>:<EffectVisualTileArt type={n.type}/>}</span>{ui(n.name)}
            </button>
            {!!count && <button type="button" className="ci-link" title={ui("显示动画属性")} onClick={() => reveal(raw.id)}><Diamond size={10} fill="currentColor"/>{count}</button>}
            <button type="button" className="ci-icon" title={ui("删除效果")} aria-label={ui("删除") + ' ' + ui(n.name)} onClick={() => remove(n.id)}><Trash2 size={13}/></button>
          </li>
        })}
      </ol>
      <div className="ci-tools">
        <button type="button" className="ci-icon" title={ui("重置效果及动画")} aria-label={ui("重置效果及动画")} onClick={() => reset(fx.id)}><RotateCcw size={13}/></button>
        <button type="button" className="ci-icon" title={ui("上移效果")} aria-label={ui("上移效果")} disabled={idx === 0} onClick={() => move(fx.id,idx-1)}><ArrowUp size={14}/></button>
        <button type="button" className="ci-icon" title={ui("下移效果")} aria-label={ui("下移效果")} disabled={idx === chain.length-1} onClick={() => move(fx.id,idx+1)}><ArrowDown size={14}/></button>
        <i/>
        <button type="button" className="ci-icon" title={ui("剪切效果及动画 Ctrl+X")} aria-label={ui("剪切效果及动画")} onClick={() => transfer(true)}><Scissors size={13}/></button>
        <button type="button" className="ci-icon" title={ui("复制效果及动画 Ctrl+C")} aria-label={ui("复制效果及动画")} onClick={() => transfer(false)}><Copy size={13}/></button>
        <button type="button" className="ci-icon" title={ui("创建副本 Ctrl+D")} aria-label={ui("创建效果副本")} onClick={() => insert([chosen],raw.keys)}><CopyPlus size={14}/></button>
        <button type="button" className="ci-count" title={ui("仅复制当前画面参数")} onClick={() => transfer(false,true)}>{ui("仅复制参数")}</button>
      </div>
      {fx.type==='transform'?<ExtraTransform node={fx} key={fx.id}/>:<>
      <EffectsAnimation node={fx} key={fx.id}/>
      <EffectInspector key={'node' + fx.id} selectedEffect={fx} lutRegistry={api.registry}
        onDraftLegacyGrade={() => {}} onReplaceLegacyGrade={() => {}}
        onDraftStrength={(id,v) => { snapshot.current ??= raw; ctx.change({ [prefix(id)+'strength']:v },id + '.strength') }}
        onDraftParams={params} onReplaceParams={(id,p) => params(id,p,true)}
        onToggleEffect={toggle} onResetEffect={reset} onPickLut={lut}
        onCommit={() => { snapshot.current = null }}
        onCancel={() => { if (snapshot.current?.id === raw.id) replace(snapshot.current); snapshot.current = null }}
        disabled={api.seq.tracks[raw.track].locked}/>
      </>}
    </>}
  </div>
}
