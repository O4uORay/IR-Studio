import { tr as ui } from '../../../utils/uiLanguage.ts'
import { clamp, type Clip, type Ease, type Key, type Sequence } from './types.ts'
import { curveFor, evaluate, getValue, keyLabel, setValue, toggleKey, type Curve } from './automation.ts'
import { sameKey, type Point } from './timelineOps.ts'

type Segment={path:string; index:number}
const near=(a:number,b:number)=>Math.abs(a-b)<1e-6
export const linear:Curve=[1/3,1/3,2/3,2/3]
export const smooth:Curve=[.42,0,.58,1]
export function handles(key:Key):Curve{
  return key.ease==='linear'||key.ease==='hold' ? linear : curveFor(key)
}

export function curveKey(k:Key,p:Curve):Key{
  if(p.length!==4||p.some(v=>!Number.isFinite(v)||v<0||v>1))throw Error(ui("曲线手柄超出范围"))
  const {curve:removed,...rest}=k
  if(near(p[0],p[1])&&near(p[2],p[3])) return {...rest,ease:'linear'}
  if(p.every((v,i)=>near(v,smooth[i])))return {...rest,ease:'both'}
  return {...rest,ease:'bezier',curve:p}
}

// An old key holds the entire interval to its right. The incoming control of
// key i therefore lives on key i-1. Preserve the untouched side bit for bit.
export function easeKeys(c:Clip,points:Point[],mode:'both'|'incoming'|'outgoing'|'linear'|'hold'|'bezier'):Clip{
  const keys={...c.keys}
  for(const path of new Set(points.map(p=>p.path))){
    const list=keys[path]
    if(!list?.length||path==='text.content')continue
    const active=list.map(k=>points.some(p=>sameKey(p,{path,key:k})))
    keys[path]=list.map((k,i)=>{
      if(i===list.length-1)return k
      const left=active[i]&&mode!=='incoming'
      const right=active[i+1]&&mode!=='outgoing'
      if(!left&&!right)return k
      if(mode==='hold')return left||i===list.length-2?{...k,ease:'hold'}:k
      const p:Curve=[...handles(k)]
      const target=mode==='linear'?linear:smooth
      if(left){p[0]=target[0];p[1]=target[1]}
      if(right){p[2]=target[2];p[3]=target[3]}
      return mode==='bezier'?{...k,ease:'bezier',curve:p}:curveKey(k,p)
    })
  }
  return {...c,keys}
}

export function keyShape(list:Key[],i:number):Ease{
  const before=list[i-1],after=i<list.length-1?list[i]:undefined
  if(after?.ease==='hold'||(!after&&before?.ease==='hold'))return 'hold'
  if(!before&&!after)return 'linear'
  const [,,x2,y2]=before?handles(before):linear
  const [x1,y1]=after?handles(after):linear
  const incoming=!near(x2,y2),outgoing=!near(x1,y1)
  if((incoming&&!near(y2,1))||(outgoing&&!near(y1,0)))return 'bezier'
  if((incoming&&outgoing)||(!before&&after?.ease==='both')||(!after&&before?.ease==='both'))return 'both'
  return incoming?'in':outgoing?'out':'linear'
}

/** Resolve a single nearest segment or every segment spanned by selected keys.
 * A picked last key targets the preceding segment; untouched axes stay intact.
 */
export function segments(c:Clip,points:Point[],preferred:string,t:number):Segment[]{
  const result:Segment[]=[]
  const paths=points.length?[...new Set(points.map(p=>p.path))]:[preferred]
  for(const path of paths){
    const list=c.keys[path]
    if(!list||list.length<2||path==='text.content')continue
    const indices=list.map((k,i)=>points.some(p=>sameKey(p,{path,key:k}))?i:-1).filter(i=>i>=0)
    if(indices.length>1){
      for(let i=indices[0];i<indices.at(-1)!;i++)result.push({path,index:i})
    }else{
      const next=list.findIndex(k=>k.t>t+1e-6)
      result.push({path,index:clamp(indices[0]??(next<0?list.length-2:next-1),0,list.length-2)})
    }
  }
  return result
}
export function replaceCurve(c:Clip,targets:Segment[],curve:Curve,side?:0|2):Clip{
  const keys={...c.keys}
  for(const {path,index} of targets){
    const list=keys[path]
    if(!list?.[index+1]||!list[index])throw Error(ui("请选择相邻关键帧"))
    if(list===c.keys[path])keys[path]=list.slice()
    const v:Curve=[...curve]
    if(side!==undefined){
      const old=handles(list[index])
      const keep=side===0?2:0
      v[keep]=old[keep];v[keep+1]=old[keep+1]
    }
    keys[path][index]=curveKey(list[index],v)
  }
  return {...c,keys}
}

const vectorPairs:Record<string,string>={x:'y',anchorX:'anchorY',scaleX:'scaleY',width:'height'}
export const transforms=['x','y','scaleX','scaleY','rotation','opacity']
const basic:Record<string,string[]>={p:['x','y'],s:['scaleX','scaleY'],a:['anchorX','anchorY'],t:['opacity'],r:['rotation']}
export function shortcutPaths(c:Clip,s:Sequence,key:string){
  const keyed=Object.keys(c.keys).filter(p=>c.keys[p]?.length&&getValue(c,p)!==undefined)
  if(key==='u')return keyed
  if(key==='l'||key==='ll')return ['volume']
  const fxPaths=c.effects.flatMap(f=>{
    const root='effects.'+f.id+'.'
    return f.type==='transform'?transforms.map(p=>root+'params.'+p):[root+'strength']
  })
  if(key==='e')return [...new Set([...fxPaths,...keyed.filter(p=>p.startsWith('effects.'))])]
  if(key==='uu'){
    const defaults:Record<string,number>={x:s.width/2,y:s.height/2,scaleX:100,scaleY:100,anchorX:50,anchorY:50,rotation:0,opacity:100,volume:100,pan:0}
    const edited=Object.entries(defaults).filter(([p,d])=>getValue(c,p)!==d).map(([p])=>p)
    if(c.mask)edited.push(...shortcutPaths(c,s,'mm'))
    if(['rect','ellipse','solid'].includes(c.kind))edited.push('width','height','color')
    if(c.kind==='text')edited.push('text.content','text.fontSize','text.color')
    return [...new Set([...keyed,...edited,...fxPaths])]
  }
  if(key==='m'||key==='mm'||key==='f'){
    if(!c.mask)return []
    const p=key==='f'?['feather']:key==='m'?['x','y','width','height']:['x','y','width','height','rotation','feather','opacity',...(c.mask.kind==='roundRect'?['radius']:[])]
    return p.map(v=>'mask.'+v)
  }
  return c.kind==='audio'||(c.kind==='adjustment'&&key!=='t')?[]:basic[key]??[]
}
export function propertyGroups(c:Clip,paths:string[]){
  const groups:string[][]=[]
  const used=new Set<string>()
  for(const path of paths){
    if(used.has(path)||getValue(c,path)===undefined)continue
    const match=path.match(/^(.*?)([^.]+)$/)!
    const [,prefix,leaf]=match
    const paired=!prefix||prefix==='mask.'||c.effects.some(f=>f.type==='transform'&&prefix==='effects.'+f.id+'.params.')
    if(paired){
      const v=Object.entries(vectorPairs).find(([a,b])=>leaf===a||leaf===b)
      if(v){
        const pair=v.map(p=>prefix+p)
        if(pair.every(p=>getValue(c,p)!==undefined)){pair.forEach(p=>used.add(p));groups.push(pair);continue}
      }
    }
    used.add(path);groups.push([path])
  }
  return groups
}
export function pathTitle(c:Clip,path:string,paired=false){
  const effect=c.effects.find(n=>n.id===path.split('.')[1])
  let label=keyLabel(path)
  if(paired){
    const width=ui('宽度')
    label=label.endsWith(width)?label.slice(0,-width.length)+ui('尺寸'):label.replace(/ X$/,'')
  }
  if(path.startsWith('effects.')&&effect){
    const parts=path.split('.').slice(3,-1)
    return [effect.name,...parts.map(keyLabel),label].join(' / ')
  }
  return label
}
export function watch(c:Clip,paths:string[],local:number){
  if(paths.some(p=>c.keys[p]?.length)){
    const shown=evaluate(c,local)
    const keys={...c.keys}
    let out={...c,keys}
    for(const path of paths){
      delete keys[path]
      const current=getValue(shown,path)
      if(current!==undefined)out=setValue(out,path,local,current)
    }
    return out
  }
  return paths.reduce((v,path)=>toggleKey(v,path,local),c)
}
export function numericRange(path:string):[number,number,number]{
  const leaf=path.split('.').pop()
  if(leaf==='opacity'||leaf==='strength')return [0,100,1]
  if(leaf==='volume')return [0,200,1]
  if(leaf==='pan')return [-100,100,1]
  if(leaf==='rotation')return [-36000,36000,1]
  if(leaf==='scaleX'||leaf==='scaleY')return [0,1000,1]
  if(leaf==='width'||leaf==='height')return [1,32768,1]
  if(path==='mask.feather')return [0,1000,1]
  if(leaf==='radius'||leaf==='feather'||leaf==='strokeWidth')return [0,8192,1]
  if(leaf==='fontSize')return [1,2048,1]
  if(leaf==='exposure')return [-4,4,.01]
  if(path.includes('.levels.'))return leaf==='1'?[.1,10,.01]:[0,255,1]
  if(path.includes('.colorWheels-'))return [-1,1,.01]
  if(path.startsWith('effects.')&&leaf!=='x'&&leaf!=='y'){
    if(leaf==='hue'&&path.includes('.colorBasic-'))return [-180,180,1]
    if(leaf==='hue'&&path.includes('.hsl-'))return [-32,32,1]
    if(path.includes('.colorBasic-')||path.includes('.hsl-'))return [-100,100,1]
  }
  return [-100000,100000,1]
}
export function bounded(path:string,v:number){
  const [lo,hi]=numericRange(path)
  if(!Number.isFinite(v))throw Error(ui("请输入数值"))
  return clamp(Math.round(v*1000)/1000,lo,hi)
}

export function parseCurve(text:string):Curve|undefined{
  const values=text.trim().split(/\s*[,，]\s*|\s+/)
  if(values.length!==4||values.some(x=>!x))return
  const p=values.map(Number)
  if(p.every(n=>Number.isFinite(n)&&n>=0&&n<=1))return p as Curve
}

type CurveSelection=
  | {status:'empty'|'locked'|'unsupported'|'incomplete';count:0}
  | {status:'ready';count:number;targets:Map<string,Segment[]>}

// The graph and shortcut commands have their own single-key semantics. An
// explicit Apply requires both ends of each edited span to be selected.
export function curveSelection(s:Sequence,groups:ReadonlyMap<string,Point[]>):CurveSelection{
  if(!groups.size)return {status:'empty',count:0}
  const targets=new Map<string,Segment[]>()
  let count=0
  for(const [id,points] of groups){
    const c=s.clips.find(x=>x.id===id)
    if(!c||!points.length)return {status:'incomplete',count:0}
    if(s.tracks[c.track].locked)return {status:'locked',count:0}
    const byPath=new Map<string,Set<number>>()
    for(const {path,key} of points){
      if(path==='text.content'||getValue(c,path)===undefined)return {status:'unsupported',count:0}
      const times=byPath.get(path)??new Set<number>()
      times.add(key.t);byPath.set(path,times)
    }
    const spans:Segment[]=[]
    for(const [path,times] of byPath){
      const list=c.keys[path]??[]
      let matched=0
      for(let index=0;index<list.length;index++){
        if(!times.has(list[index].t))continue
        matched++
        if(times.has(list[index+1]?.t))spans.push({path,index})
        else if(!times.has(list[index-1]?.t))return {status:'incomplete',count:0}
      }
      if(matched!==times.size)return {status:'incomplete',count:0}
    }
    count+=spans.length
    targets.set(id,spans)
  }
  return {status:'ready',count,targets}
}

export function applyCurveSelection(s:Sequence,selection:CurveSelection,p:Curve):Sequence{
  if(selection.status!=='ready')return s
  let changed=false
  const clips=s.clips.map(c=>{
    const spans=selection.targets.get(c.id)
    if(!spans)return c
    const effective=spans.filter(({path,index})=>{
      const key=c.keys[path][index]
      return key.ease==='hold'||handles(key).some((v,i)=>!near(v,p[i]))
    })
    if(!effective.length)return c
    changed=true
    return replaceCurve(c,effective,p)
  })
  return changed?{...s,clips}:s
}

