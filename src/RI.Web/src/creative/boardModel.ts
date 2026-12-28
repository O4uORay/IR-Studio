import {newLayerId,createBaseLayer,createTextLayer,type CreativeLayer as Layer,type TextLayerStyle} from '../utils/creativeLayers.ts'
import {imageByKey} from '../utils/creativeImages.ts'
import {emptyMask} from '../utils/penPath.ts'
import {blankExtent,clamp,type Extent,type MarkKind} from './marks.ts'

export const modes=['select','arrow','rect','ellipse','line','ink','highlight','text','number','mosaic','blur','lens','spot','picker','erase'] as const
export type Tool=typeof modes[number]
export type BoardDoc={layers:Layer[];adjust?:Pick<import('../utils/prismHandoff').PrismHandoffDraft,'angle'|'flipX'|'flipY'|'colorBasic'|'normalizedCrop'>;person?:import('../utils/personMatte').PersonMatte}
export const labels:Record<Tool,[string,string]>={
 select:['选择与移动','Select & move'],arrow:['箭头','Arrow'],rect:['矩形','Rectangle'],ellipse:['圆与椭圆','Ellipse'],line:['直线','Line'],
 ink:['画笔','Pen'],highlight:['荧光笔','Highlight'],text:['文字','Text'],number:['编号','Number'],mosaic:['马赛克','Mosaic'],
 blur:['局部模糊','Blur'],lens:['放大镜','Magnifier'],spot:['聚光灯','Spotlight'],picker:['取色器','Eyedropper'],erase:['擦除标注','Erase annotation']
}
export const layerTitle=(l:Layer,en:boolean)=>l.kind==='base'?(en?'Original':'原图'):l.kind==='mark'?labels[l.mark!.type][Number(en)]:
 l.kind==='text'?l.text?.content.split('\n')[0]||l.name:l.name
export const newDrawing=(kind:MarkKind)=>newLayerId(kind)
export function drawingLayers(layers?:Layer[]){
 return layers?.some(l=>l.kind==='base')?layers:[createBaseLayer(),...layers??[]]
}
export const captionStyles=[
 ['经典梗图','Meme',{bold:true,fontWeight:900,color:'#FFFFFF',fontSize:72,strokeColor:'#101015',strokeWidth:4.5,shadowBlur:0,shadowOffsetY:0,bgEnabled:false,letterSpacing:0}],
 ['白底黑字','Ink',{bold:true,fontWeight:700,color:'#15151A',fontSize:52,strokeWidth:0,shadowBlur:0,shadowOffsetY:0,bgEnabled:false,letterSpacing:1}],
 ['电影字幕','Cinema',{bold:false,fontWeight:500,color:'#FFFFFF',fontSize:38,strokeColor:'#101015',strokeWidth:1.8,shadowBlur:7,shadowOffsetY:2,bgEnabled:false,letterSpacing:1}],
 ['黄色吐槽','Punchline',{bold:true,fontWeight:900,color:'#FFE557',fontSize:62,strokeColor:'#311A14',strokeWidth:4,shadowBlur:0,shadowOffsetY:0,bgEnabled:false,letterSpacing:2}],
 ['对话气泡','Bubble',{bold:false,fontWeight:500,color:'#19231d',fontSize:40,bgColor:'#C2F7AA',bgEnabled:true,bgPadding:18,bgRadius:21,strokeWidth:0,shadowBlur:0,shadowOffsetY:0}],
 ['红色警告','Alert',{bold:true,fontWeight:900,color:'#F13B4D',fontSize:70,strokeColor:'#FFFFFF',strokeWidth:3,shadowBlur:0,shadowOffsetY:0,bgEnabled:false}],
 ['手写','Handwritten',{fontFamily:'KaiTi',fontWeight:400,color:'#1C2027',fontSize:52,strokeWidth:0,bgEnabled:false,shadowBlur:0,shadowOffsetY:0}],
 ['半透明标签','Label',{bold:false,fontWeight:500,color:'#FFFFFF',fontSize:36,bgEnabled:true,bgColor:'rgba(19,22,27,.68)',bgRadius:15,bgPadding:12,strokeWidth:0,shadowBlur:0,shadowOffsetY:0}]
] as const
export function caption(content:string,x=.5,y=.86,style=0){
 const line=createTextLayer(content.slice(0,48),content)
 return {...line,x,y,text:{...line.text!,fontFamily:'Source Han Sans VF',...captionStyles[style][2],wrap:true}} as Layer
}
export function patchText(l:Layer,fields:Partial<TextLayerStyle>):Layer{
 if(!l.text)return l
 const text={...l.text,...fields}
 return {...l,text,name:text.content.trim().slice(0,48)||l.name}
}
export function setFrame(layers:Layer[],frame:Extent|undefined){
 return layers.map(l=>l.kind==='base'?{...l,frame}:l)
}
// Grow around the original without flattening it. Existing layers stay in the same pixel positions.
export function grow(layers:Layer[],next:Extent,w:number,h:number){
 const old=layers.find(l=>l.kind==='base')?.frame??blankExtent
 const oldX=1+old.left+old.right,oldY=1+old.top+old.bottom
 const nextX=1+next.left+next.right,nextY=1+next.top+next.bottom
 const sx=oldX/nextX,sy=oldY/nextY
 const px=(x:number)=>(x*oldX+next.left-old.left)/nextX,py=(y:number)=>(y*oldY+next.top-old.top)/nextY
 const xy=<T extends {x:number;y:number}>(p:T)=>({...p,x:px(p.x),y:py(p.y)})
 return layers.map(l=>{
   if(l.kind==='base')return {...l,frame:next}
   let scale=l.scale??1
   if(l.kind==='text')scale*=sx
   if(l.kind==='image'&&l.imageKey){
     const image=imageByKey(l.imageKey)
     if(image)scale*=Math.min(w/image.naturalWidth,h/image.naturalHeight)/Math.min(w/sx/image.naturalWidth,h/sy/image.naturalHeight)
   }
   const mark=l.mark&&{...l.mark,points:l.mark.points.map(p=>({x:p.x*sx,y:p.y*sy})),
      width:clamp(l.mark.width*sx,.25,160),head:clamp(l.mark.head*sx,1,200)}
   const mask=l.mask&&{...l.mask,
    shape:l.mask.shape&&{...xy(l.mask.shape),width:l.mask.shape.width*sx,height:l.mask.shape.height*sy},
    path:l.mask.path.map(c=>({...c,points:c.points.map(p=>({...xy(p),a:p.a&&xy(p.a),b:p.b&&xy(p.b)}))})),
    strokes:l.mask.strokes?.map(s=>({...s,points:s.points.map(xy)}))}
   return {...l,x:px(l.x??.5),y:py(l.y??.5),scale:clamp(scale,.05,8),mark,mask}
 })
}
export function band(layers:Layer[],side:'top'|'bottom'|'left'|'right',w:number,h:number,content:string){
 const frame={...(layers.find(l=>l.kind==='base')?.frame??blankExtent)}
 const vertical=side==='left'||side==='right'
 const old=frame[side]
 const amount=vertical?.32:clamp(w/h*.16,.12,.7)
 frame[side]=Math.min(4,old+amount)
 const next=grow(layers,frame,w,h)
 const span=(frame[side]-old)/(vertical?1+frame.left+frame.right:1+frame.top+frame.bottom)
 const pos=side==='top'||side==='left'?span/2:1-span/2
 const line=caption(content,vertical?pos:.5,vertical?.5:pos,1)
 if(vertical)line.text={...line.text!,vertical:true}
 return [...next,line]
}
export type Arrangement='row'|'column'|'grid'|'quad'|'nine'
export function arrange(layers:Layer[],incoming:Layer[],mode:Arrangement,w:number,h:number,gap:number,round:number){
 const base=layers.find(l=>l.kind==='base')??createBaseLayer()
 const images=[...layers.filter(l=>l.kind==='image'),...incoming]
 const total=images.length+1
 if(total<2||total>16)throw Error('2–16')
 const cols=mode==='row'?total:mode==='column'?1:mode==='quad'?2:mode==='nine'?3:Math.ceil(Math.sqrt(total))
 const rows=Math.ceil(total/cols)
 if(cols>5||rows>5)throw Error('5 × 5')
 const frame={...blankExtent,right:cols-1,bottom:rows-1,gap,round,color:base.frame?.color||'#FFFFFF'}
 const result:Layer[]=[{...base,frame}]
 for(let n=1;n<total;n++){
   const layer=images[n-1]
   const image=layer.imageKey?imageByKey(layer.imageKey):undefined
   if(!image)throw Error('Missing image')
   const x=(n%cols+.5)/cols,y=(Math.floor(n/cols)+.5)/rows
   const scale=Math.max(w/image.naturalWidth,h/image.naturalHeight)/Math.min(cols*w/image.naturalWidth,rows*h/image.naturalHeight)
   const mask={...emptyMask(),shape:{kind:'roundRect' as const,cell:true,x,y,width:(1-gap)/cols,height:(1-gap)/rows,rotation:0,radius:round}}
   result.push({...layer,x,y,scale:clamp(scale,.05,8),rotation:0,stretchX:1,stretchY:1,mask})
 }
 return [...result,...layers.filter(l=>l.kind!=='base'&&l.kind!=='image')]
}

// Update the cuts of a live collage without moving photos or disturbing a
// custom path. The first image is the original and clips to its frame.
export function spaceCollage(layers:Layer[],gap:number,round:number){
 const frame=layers.find(l=>l.kind==='base')?.frame
 if(!frame||frame.gap===undefined)return layers
 const ratio=(1-gap)/(1-frame.gap)
 return layers.map(l=>{
   if(l.kind==='base')return {...l,frame:{...frame,gap,round}}
   const shape=l.mask?.shape
   if(l.kind!=='image'||l.locked||!l.mask||shape?.kind!=='roundRect'||!shape.cell)return l
   return {...l,mask:{...l.mask,shape:{...shape, radius:round,
     width:clamp(shape.width*ratio,.001,4),height:clamp(shape.height*ratio,.001,4)}}}
 })
}
