import {useState} from 'react'
import {Grid2X2,Grid3X3,PanelsLeftRight,Rows2,Plus,Trash2} from 'lucide-react'
import {sanitizeCreativeLayers,type CreativeLayer} from '../utils/creativeLayers'
import {blankExtent} from './marks'
import {band,caption,arrange,grow,spaceCollage,type Arrangement} from './boardModel'
import {Range} from './BoardControls'
import {prepareCreative} from '../utils/creativeResources'
import {invoke} from '../bridge'
import type {BoardDoc} from './boardModel'

const storage='ir.prism.layouts.v1'
type Layout={id:string;name:string;layers:CreativeLayer[]}
function readLayouts():Layout[]|null{
 try{
   const data=JSON.parse(localStorage.getItem(storage)??'[]')
   if(!Array.isArray(data))return null
   return data.filter(x=>typeof x?.name==='string'&&typeof x.id==='string'&&Array.isArray(x.layers))
 }catch{return null}
}
export function BoardTemplates({w,h,doc,commit,t,batch,fail}:{w:number;h:number;doc:BoardDoc;commit:(ls:CreativeLayer[],focus?:boolean,group?:string)=>void;
  t:(z:string,e:string)=>string;batch:(paths:string[],mode?:Arrangement,gap?:number,radius?:number)=>void;fail:(s:string)=>void}){
 const [name,label]=useState(''),[saved,save]=useState(readLayouts)
 const [ask,confirm]=useState('')
 const images=doc.layers.filter(l=>l.kind==='image').length
 const frame=doc.layers.find(l=>l.kind==='base')?.frame??blankExtent
 const [initialGap,space]=useState(3),[initialRadius,round]=useState(12)
 const gap=frame.gap===undefined?initialGap:Math.round(frame.gap*100)
 const radius=frame.round===undefined?initialRadius:Math.round(frame.round*100)
 const spacing=(g:number,r:number,group:string)=>{
    if(frame.gap===undefined){space(g);round(r);return}
    commit(spaceCollage(doc.layers,g/100,r/100),false,group)
 }
 const baseW=Math.round(w/(1+frame.left+frame.right)),baseH=Math.round(h/(1+frame.top+frame.bottom))
 const write=(items:Layout[])=>{
  try{
   const text=JSON.stringify(items)
   if(text.length>1250000||items.length>24)throw Error()
   localStorage.setItem(storage,text);save(items);label('');confirm('')
  }catch{fail(t('模板空间不足，未写入','Template storage full. Changes were not saved.'))}
 }
 const template=(side:'top'|'bottom'|'left'|'right')=>{
   if(frame[side]>=4){fail(t('此边已达扩展上限','Padding limit reached'));return}
   commit(band(doc.layers,side,w,h,t('在这里输入文字','Your caption')),true)
 }
 async function apply(item:Layout){
  try{
   const layers=sanitizeCreativeLayers(item.layers)
   if(!layers||layers[0]?.kind!=='base'||layers.length>32)throw Error()
   const release=await prepareCreative(layers)
   commit(layers)
   window.setTimeout(release,1000)
  }catch{fail(t('模板资源不可用，已保留当前画面','Missing template assets. Current canvas preserved.'))}
 }
 async function collage(mode:Arrangement){
   if(images){
     try{commit(arrange(doc.layers,[],mode,baseW,baseH,gap/100,radius/100))}
     catch{fail(t('请减少图片数量，每边最多 5 格','Use fewer images. Up to 5 cells per side.'))}
   }else{
     const paths=await invoke<string[]>('creativePickImages').catch(()=>[])
     if(paths?.length)batch(paths,mode,gap/100,radius/100)
   }
 }
 return <>
  <section className="cb-group"><h4>{t('梗图排版','Meme layouts')}</h4>
   <div className="cb-layout-grid">
    {(['top','bottom','left','right'] as const).map((s,i)=>
      <button key={s} data-band={s} onClick={()=>template(s)}><i data-band-at={s}/>
        {[t('上方加字','Above'),t('下方加字','Below'),t('左侧加字','Left'),t('右侧加字','Right')][i]}</button>)}
   </div>
   <button className="cb-wide" data-meme-pair onClick={()=>commit([...doc.layers,
     caption(t('我以为','EXPECTATION'),.5,.13),caption(t('实际上','REALITY'),.5,.87)],true)}>{t('经典上下双标题','Classic top & bottom')}</button>
   <div className="cb-row"><span>{t('扩展底色','Margin')}</span><input type="color" value={frame.color}
    onChange={e=>commit(doc.layers.map(l=>l.kind==='base'?{...l,frame:{...frame,transparent:false,color:e.target.value}}:l),false,'frame-color')}/></div>
   {(['top','bottom','left','right'] as const).map((s,i)=>
    <Range key={s} name={[t('上','Top'),t('下','Bottom'),t('左','Left'),t('右','Right')][i]+' %'} value={Math.round(frame[s]*100)}
      min={Math.min(0,Math.round(frame[s]*100))} max={Math.max(120,Math.round(frame[s]*100))} onChange={n=>commit(grow(doc.layers,{...frame,[s]:n/100},w,h),false,'frame-'+s)}/>)}
  </section>
  <section className="cb-group">
    <h4>{t('拼图','Collage')}</h4>
    <small>{images?t('按图层顺序排列原图和叠加图片。','Arrange the base and image layers in stack order.'):t('选择布局后添加图片。','Choose a layout, then add images.')}</small>
    <div className="cb-options">{(['row','column','quad','nine','grid'] as const).map((m,i)=>{
      const Icon=[PanelsLeftRight,Rows2,Grid2X2,Grid3X3,Grid2X2][i]
      return <button data-collage={m} key={m} onClick={()=>void collage(m)}><Icon size={14}/>{[t('横排','Row'),t('竖排','Stack'),t('四格','2 × 2'),t('九宫格','3 × 3'),t('自动','Auto')][i]}</button>
    })}</div>
    <Range name={t('间距','Gap')} min={0} max={30} value={gap} onChange={n=>spacing(n,radius,'layout-gap')}/>
    <Range name={t('圆角','Rounding')} min={0} max={100} value={radius} onChange={n=>spacing(gap,n,'layout-radius')}/>
  </section>
  <section className="cb-group">
    <h4>{t('我的模板','My templates')}</h4>
    <small>{t('保留本地图片图层和文字，套用到其他原图。','Reuse text and local overlays on another original.')}</small>
    <div className="cb-row"><input type="text" placeholder={t('模板名称','Name')} value={name} maxLength={45} onChange={e=>label(e.target.value)}/>
      <button data-save-layout disabled={!name.trim()||!saved} onClick={()=>write([...(saved??[]),{id:crypto.randomUUID(),name:name.trim(),layers:doc.layers}])}><Plus size={14}/>{t('保存','Save')}</button></div>
    {saved===null&&<small>{t('无法读取，原模板已保留','Cannot load. Originals preserved.')}</small>}
    {saved?.map(item=><div key={item.id} className="cb-row">
      <button onClick={()=>void apply(item)}>{item.name}</button>
      <button title={t('删除','Delete')} onClick={()=>ask===item.id?write(saved.filter(l=>l.id!==item.id)):confirm(item.id)}>{ask===item.id?t('确认删除','Confirm'): <Trash2 size={13}/>}</button>
    </div>)}
  </section>
 </>
}
