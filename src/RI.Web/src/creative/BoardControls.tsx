import {ChevronDown,ChevronUp,Copy,Eye,EyeOff,LockKeyhole,LockKeyholeOpen,PenTool,Trash2,Type,ImagePlus,Brush,FlipHorizontal2,FlipVertical2} from 'lucide-react'
import FontPicker from '../components/canvas/FontPicker'
import {BLEND_MODE_OPTIONS,type CreativeLayer as Layer,type TextLayerStyle} from '../utils/creativeLayers'
import {tr as ui} from '../utils/uiLanguage'
import {emptyMask,type LayerMask} from '../utils/penPath'
import type {ShapeMask} from './shapeMask'
import {arrows,color6,type MarkStyle} from './marks'
import {captionStyles,patchText,layerTitle} from './boardModel'

type Label=(zh:string,en:string)=>string
type Change=(patch:Partial<Layer>,group?:string)=>void
const swatches=['#F04B4D','#FF9849','#FFE600','#7CDB64','#00BFB0','#5090FF','#AC7CF4','#FFFFFF','#131924']
export function Colors({color,change}:{color:string;change:(v:string)=>void}){
 return <div className="cb-colors">
  {swatches.map(c=><button key={c} aria-label={c} onClick={()=>change(c)} style={{background:c}} aria-pressed={color.toUpperCase()===c}/>)}
  <input type="color" aria-label={ui('自定义颜色')} value={color6(color)?color:'#000000'} onChange={e=>change(e.target.value)}/>
 </div>
}
export function Range({name,value,min,max,step=1,onChange}:{name:string;value:number;min:number;max:number;step?:number;onChange:(v:number)=>void}){
 return <label className="cb-range"><span>{name}</span>
  <input type="range" min={min} max={max} step={step} value={value} onChange={e=>onChange(+e.target.value)}/>
  <output>{Number(value.toFixed(2))}</output></label>
}
export function MarkControls({t,style,update,kind}:{t:Label;style:MarkStyle;kind:string;update:(s:Partial<MarkStyle>)=>void}){
 const toggle=(field:'shadow'|'dashed'|'filled',name:string)=><label className="cb-check"><input type="checkbox" checked={style[field]} onChange={e=>update({[field]:e.target.checked})}/>{name}</label>
 const pixels=kind==='blur'||kind==='mosaic'
 const special=pixels||kind==='spot'
 return <>
  {!special&&<Colors color={style.color} change={color=>update({color})}/>}
  {kind==='arrow'&&<div className="cb-options">{arrows.map((arrow,i)=><button key={arrow} data-arrow={arrow} aria-pressed={arrow===style.arrow} onClick={()=>update({arrow})}>{[
    t('渐粗','Taper'),t('普通','Solid'),t('双向','Double'),t('虚线','Dash'),t('折线','Elbow'),t('曲线','Curve')][i]}</button>)}</div>}
  {!special&&kind!=='number'&&<Range name={t('线宽','Width')} min={1} max={kind==='highlight'?90:36} value={style.width} onChange={width=>update({width})}/>}
  {['arrow','number'].includes(kind)&&<Range name={t('大小','Size')} min={6} max={92} value={style.head} onChange={head=>update({head})}/>}
  {kind==='number'&&<Range name={t('序号','Number')} min={1} max={100} value={style.number} onChange={number=>update({number})}/>}
  {kind==='arrow'&&style.arrow==='curve'&&<Range name={t('弯曲','Bend')} min={-1} max={1} step={.01} value={style.bend} onChange={bend=>update({bend})}/>}
  {!special&&!['number','lens'].includes(kind)&&<Range name={t('描边','Outline')} min={0} max={12} value={style.outline} onChange={outline=>update({outline})}/>}
  {(kind==='rect'||kind==='spot')&&<Range name={t('圆角','Radius')} min={0} max={100} value={style.radius} onChange={radius=>update({radius})}/>}
  {(pixels||kind==='lens')&&<Range name={kind==='lens'?t('倍率','Zoom'):t('强度','Strength')} min={1} max={kind==='lens'?8:20} step={.1} value={style.power} onChange={power=>update({power})}/>}
  {pixels&&<small>{t('可编辑工程保留原图。需要遮挡隐私时，请用实心色块，确认导出图后再分享。','Projects retain the original. For private content, use solid fills and verify the exported copy.')}</small>}
  <div className="cb-row">
   {['rect','ellipse','spot'].includes(kind)&&toggle('filled',kind==='spot'?t('方形','Square'):t('填充','Fill'))}
   {['line','ellipse','rect'].includes(kind)&&toggle('dashed',t('虚线','Dash'))}
   {!special&&!['number','lens'].includes(kind)&&toggle('shadow',t('阴影','Shadow'))}
  </div>
 </>
}
function TextControls({layer,change,t}:{layer:Layer;change:Change;t:Label}){
 const style=layer.text!
 const patch=(v:Partial<TextLayerStyle>)=>change(patchText(layer,v),'text-'+Object.keys(v)[0])
 return <>
  <textarea autoFocus data-board-text rows={3} maxLength={1800} value={style.content} onChange={e=>patch({content:e.target.value})}/>
  <div className="cb-options cb-text-presets">{captionStyles.map(([z,e,p],i)=><button key={i} data-caption-style={i} onClick={()=>patch(p)}>{t(z,e)}</button>)}</div>
  <FontPicker context="prism" sample={style.content} style={style} onPreview={()=>{}} onChange={patch}/>
  <Colors color={style.color} change={color=>patch({color})}/>
  <Range name={t('字号','Size')} value={style.fontSize} min={9} max={200} onChange={fontSize=>patch({fontSize})}/>
  <div className="cb-row">
   <button aria-pressed={style.bold} onClick={()=>patch({bold:!style.bold,fontWeight:style.bold?400:800})}><b>B</b></button>
   <button aria-pressed={style.italic} onClick={()=>patch({italic:!style.italic})}><em>I</em></button>
   <button aria-pressed={!!style.underline} onClick={()=>patch({underline:!style.underline})}><u>U</u></button>
   <button aria-pressed={!!style.strike} onClick={()=>patch({strike:!style.strike})}><s>S</s></button>
   <button aria-pressed={!!style.vertical} onClick={()=>patch({vertical:!style.vertical})}>{t('竖排','Vertical')}</button>
  </div>
  <div className="cb-options">{(['left','center','right'] as const).map((align,i)=><button key={align}
   aria-pressed={style.align===align} onClick={()=>patch({align})}>{[t('左对齐','Left'),t('居中','Center'),t('右对齐','Right')][i]}</button>)}</div>
  <Range name={t('字距','Tracking')} min={-4} max={38} value={style.letterSpacing} onChange={letterSpacing=>patch({letterSpacing})}/>
  <Range name={t('行高','Leading')} min={.9} max={2.5} step={.05} value={style.lineHeight} onChange={lineHeight=>patch({lineHeight})}/>
  <Range name={t('描边','Outline')} min={0} max={20} step={.5} value={style.strokeWidth} onChange={strokeWidth=>patch({strokeWidth})}/>
  <div className="cb-row">
   <label>{t('边色','Stroke')} <input type="color" value={style.strokeColor} onChange={e=>patch({strokeColor:e.target.value})}/></label>
   <label className="cb-check"><input type="checkbox" checked={!!style.wrap} onChange={e=>patch({wrap:e.target.checked})}/>{t('自动换行','Wrap')}</label>
  </div>
  <Range name={t('阴影','Shadow')} min={0} max={40} value={style.shadowBlur} onChange={shadowBlur=>patch({shadowBlur,shadowOffsetY:shadowBlur?3:0})}/>
  <div className="cb-row">
   <label className="cb-check"><input type="checkbox" checked={style.bgEnabled} onChange={e=>patch({bgEnabled:e.target.checked})}/>{t('文字底色','Background')}</label>
   <input type="color" value={color6(style.bgColor)?style.bgColor:'#222433'} onChange={e=>patch({bgColor:e.target.value,bgEnabled:true})}/>
  </div>
 </>
}
export function MaskControls({layer,change,t,pen}:{layer:Layer;change:Change;t:Label;pen:(brush:boolean)=>void}){
 const mask=layer.mask
 const shape=mask?.shape
 const apply=(next:LayerMask|undefined,group?:string)=>change({mask:next},group)
 const adjust=(patch:Partial<ShapeMask>)=>{if(mask&&shape)apply({...mask,shape:{...shape,...patch}},'mask-'+Object.keys(patch)[0])}
 function pick(kind:ShapeMask['kind']){
  const {strokes,...base}=mask??emptyMask()
  apply({...base,enabled:true,path:[],shape:{x:layer.x??.5,y:layer.y??.5,width:.68,height:.68,rotation:0,radius:.22,...shape,kind,cell:false}})
 }
 return <section className="cb-group">
   <h4>{t('遮罩','Mask')}{mask&&<button onClick={()=>apply(undefined)}>{t('移除','Remove')}</button>}</h4>
   <div className="cb-options">{(['rect','roundRect','ellipse','linear','mirror'] as const).map((kind,i)=>
     <button data-mask={kind} key={kind} aria-pressed={shape?.kind===kind} onClick={()=>pick(kind)}>
      {[t('矩形','Box'),t('圆角','Round'),t('椭圆','Oval'),t('线性','Linear'),t('镜面','Mirror')][i]}</button>)}</div>
   <div className="cb-row"><button onClick={()=>pen(false)}><PenTool size={14}/>{t('钢笔选区','Path')}</button>
     <button onClick={()=>pen(true)}><Brush size={14}/>{t('画笔遮罩','Brush')}</button></div>
   {shape&&(['x','y','width','height','rotation','radius'] as const).map((key,n)=>
     key==='radius'&&shape.kind!=='roundRect'?null:
     <Range key={key} name={['X','Y',t('宽度','Width'),t('高度','Height'),t('旋转','Angle'),t('圆角','Radius')][n]}
      min={[0,0,.02,.02,-180,0][n]} max={[1,1,2,2,180,1][n]} step={n===4?1:.01} value={shape[key]} onChange={v=>adjust({[key]:v})}/>)}
   {mask&&<>
    <Range name={t('羽化','Feather')} min={0} max={240} value={mask.feather} onChange={feather=>apply({...mask,feather},'feather')}/>
    <Range name={t('不透明度','Opacity')} min={0} max={100} value={mask.opacity} onChange={opacity=>apply({...mask,opacity},'maskOpacity')}/>
    <div className="cb-row">{(['enabled','invert'] as const).map((k,i)=><label key={k} className="cb-check">
      <input type="checkbox" checked={mask[k]} onChange={e=>apply({...mask,[k]:e.target.checked})}/>{i?t('反转','Invert'):t('启用','Enable')}</label>)}</div>
   </>}
 </section>
}
export function LayerControls({layer,t,change,pen,replace}:{layer:Layer;t:Label;change:Change;pen:(brush:boolean)=>void;replace:()=>void}){
 const fixed=layer.kind==='base'||layer.kind==='adjustment'||layer.kind==='solid'
 return <>
  <section className="cb-group">
   {layer.kind==='text'&&layer.text?<TextControls layer={layer} change={change} t={t}/>:layer.mark?
     <MarkControls kind={layer.mark.type} style={layer.mark} update={p=>change({mark:{...layer.mark!,...p}},'mark-'+Object.keys(p)[0])} t={t}/>
    :layer.kind==='image'?<button onClick={replace}><ImagePlus size={14}/>{t('替换图片','Replace image')}</button>:null}
   <Range name={t('不透明度','Opacity')} min={0} max={100} value={layer.opacity} onChange={opacity=>change({opacity},'opacity')}/>
   <select value={layer.blendMode} onChange={e=>change({blendMode:e.target.value as Layer['blendMode']})}>
    {BLEND_MODE_OPTIONS.map(b=><option value={b.value} key={b.value}>{ui(b.label)}</option>)}
   </select>
   {!fixed&&<>
    <Range name={t('缩放','Scale')} value={layer.scale??1} min={.05} max={6} step={.01} onChange={scale=>change({scale},'scale')}/>
    <Range name={t('旋转','Angle')} value={layer.rotation??0} min={-180} max={180} onChange={rotation=>change({rotation},'rotation')}/>
    {layer.kind==='image'&&<>
     <Range name={t('宽度','Width')} value={Math.abs(layer.stretchX??1)} min={.05} max={3} step={.01} onChange={n=>change({stretchX:Math.sign(layer.stretchX??1)*n},'width')}/>
     <Range name={t('高度','Height')} value={Math.abs(layer.stretchY??1)} min={.05} max={3} step={.01} onChange={n=>change({stretchY:Math.sign(layer.stretchY??1)*n},'height')}/>
     <div className="cb-row">
      <button title={t('水平翻转','Flip horizontally')} onClick={()=>change({stretchX:-(layer.stretchX??1)})}><FlipHorizontal2 size={15}/></button>
      <button title={t('垂直翻转','Flip vertically')} onClick={()=>change({stretchY:-(layer.stretchY??1)})}><FlipVertical2 size={15}/></button>
     </div>
    </>}
    <div className="cb-row">
     {(['x','y'] as const).map(key=><label key={key}>{key.toUpperCase()} % <input type="number" min={-100} max={200}
       value={Math.round((layer[key]??.5)*1000)/10} onChange={e=>change({[key]:Number(e.target.value)/100},key)}/></label>)}
    </div>
    <div className="cb-row"><button onClick={()=>change({x:.5,y:.5})}>{t('居中','Center')}</button>
     <button onClick={()=>change({x:.5,y:.5,rotation:0,scale:1,stretchX:1,stretchY:1})}>{t('重置变换','Reset transform')}</button></div>
   </>}
  </section>
  <MaskControls layer={layer} change={change} t={t} pen={pen}/>
 </>
}
type LayersProps={items:Layer[];id:string;ids:string[];en:boolean;t:Label;choose:(id:string,e:React.MouseEvent)=>void;toggle:(l:Layer,key:'visible'|'locked')=>void;move:(by:number,from?:number,to?:number)=>void;duplicate:()=>void;remove:()=>void}
export function BoardLayers({items,ids,en,t,choose,toggle,move,duplicate,remove}:LayersProps){
 const indices=items.map((l,i)=>ids.includes(l.id)?i:-1).filter(i=>i>=0)
 const locked=!indices.length||indices.some(i=>items[i].locked)
 const base=indices.some(i=>items[i].kind==='base')
 return <div className="cb-layer-block">
  <div className="cb-row cb-layer-actions">
    <button title={ui('上移')} disabled={locked||indices.at(-1)===items.length-1} onClick={()=>move(1)}><ChevronUp size={16}/></button>
    <button title={ui('下移')} disabled={locked||indices[0]===0} onClick={()=>move(-1)}><ChevronDown size={16}/></button>
    <button title={t('复制图层','Duplicate')} disabled={!indices.length} onClick={duplicate}><Copy size={14}/></button>
    <button title={ui('删除')} disabled={locked||base} onClick={remove}><Trash2 size={14}/></button>
  </div>
  {[...items].reverse().map(layer=><div key={layer.id} className="cb-layer" data-current={ids.includes(layer.id)} data-kind={layer.kind}
    draggable={!layer.locked} data-layer-id={layer.id}
    onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-ir-board-layer',layer.id)}}
    onDragOver={e=>{if(e.dataTransfer.types.includes('application/x-ir-board-layer')){e.preventDefault();e.currentTarget.dataset.drop='true'}}}
    onDragLeave={e=>{delete e.currentTarget.dataset.drop}}
    onDragEnd={e=>{delete e.currentTarget.dataset.drop}}
    onDrop={e=>{
      delete e.currentTarget.dataset.drop
      const from=items.findIndex(l=>l.id===e.dataTransfer.getData('application/x-ir-board-layer'))
      if(from<0)return
      e.preventDefault();e.stopPropagation()
      move(0,from,items.indexOf(layer))
    }}>
   <button title={t('切换显示','Toggle visibility')} onClick={()=>toggle(layer,'visible')}>{layer.visible?<Eye size={14}/>:<EyeOff size={14}/>}</button>
   <button onClick={e=>choose(layer.id,e)}>{layer.kind==='text'&&<Type size={13}/>}<span>{layerTitle(layer,en)}</span></button>
   <button title={t('切换锁定','Toggle lock')} onClick={()=>toggle(layer,'locked')}>{layer.locked?<LockKeyhole size={13}/>:<LockKeyholeOpen size={13}/>}</button>
  </div>)}
 </div>
}
