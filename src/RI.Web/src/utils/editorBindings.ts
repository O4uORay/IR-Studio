import { tr as ui } from './uiLanguage.ts'
import {hotkeyChord} from './hotkeyRegistry.ts'

export type EditorScope='cut'|'prism'|'art'
export type EditorAction={scope:EditorScope;id:string;title:string;group:string;stroke:string;secondary?:string;double?:boolean;ink?:number}
export type Binding=[string|null,string|null]
export type EditorBindings={version:1;bindings:Record<string,Binding>}
export const emptyEditorBindings=():EditorBindings=>({version:1,bindings:{}})
const actions:EditorAction[]=[]
type Entry=[string,string,string,string?]
function add(scope:EditorScope,group:string,defs:Entry[]){
  for(const [id,title,stroke,secondary] of defs)actions.push({scope,id:scope+'.'+id,title,group,stroke,secondary})
}
add('cut','工程',[
  ['save','保存工程','Ctrl+S'],['saveAs','工程另存为','Ctrl+Shift+S'],['open','打开工程','Ctrl+O'],['import','导入素材','Ctrl+I'],['export','导出序列','Ctrl+E']
])
add('cut','时间轴',[
  ['play','播放或暂停 · 按住拖动平移','Space'],['back','倒放','J'],['stop','停止播放','K'],['forward','正放','Shift+L'],
  ['prev','上一帧','ArrowLeft','PageUp'],['next','下一帧','ArrowRight','PageDown'],['prev10','后退十帧','Shift+PageUp'],['next10','前进十帧','Shift+PageDown'],
  ['areaFit','工作区适配所选片段','Ctrl+Alt+B'],['areaStart','工作区起点','B'],['areaEnd','工作区终点','N'],['marker','添加标记','NumpadMultiply'],
  ['in','前往片段入点','I'],['out','前往片段出点','O'],['moveIn','将入点移至播放头','['],['moveOut','将出点移至播放头',']'],
  ['trimIn','修剪入点','Alt+['],['trimOut','修剪出点','Alt+]'],['split','在播放头分割','Ctrl+K'],['ripple','波纹删除','Shift+Delete','Shift+Backspace'],
  ['rippleClips','波纹删除所选片段','Ctrl+Shift+X']
])
add('cut','工具与图层',[
  ['select','选择工具','V'],['hand','抓手工具','H'],['zoom','缩放工具','Z'],['anchor','锚点工具','Y'],
  ['rotate','旋转工具','W'],['razor','剃刀工具','C'],['shape','形状工具','Q'],['pen','钢笔工具','G'],
  ['text','文字工具','Ctrl+T'],['solid','新建纯色图层','Ctrl+Y'],['adjustment','新建调整图层','Ctrl+Alt+Y'],['show','显示或隐藏控制框','Ctrl+Shift+H']
])
add('cut','动画',[
  ['position','位置','P'],['scale','缩放','S'],['rotation','旋转','R'],['pivot','锚点','A'],['opacity','不透明度','T'],
  ['effects','显示效果','E'],['animation','显示动画属性','U'],['mask','蒙版','M'],['feather','蒙版羽化','F'],['gain','音频电平','L'],
  ['ease','缓入缓出','F9'],['incoming','缓入','Shift+F9'],['outgoing','缓出','Ctrl+Shift+F9'],['graph','图表编辑器','Shift+F3']
])
for(const [id,title,stroke] of [['wave','音频波形','L'],['modified','已修改属性','U'],['allMask','全部蒙版属性','M']]){
  actions.push({scope:'cut',id:'cut.'+id,title,group:'连续按键',stroke,double:true})
}
add('prism','画面工具',[
  ['save','保存图片工程','Ctrl+S'],['duplicateLayer','复制图层','Ctrl+J'],['transform','自由变换','Ctrl+T'],['pen','钢笔工具','P'],['brush','画笔工具','B'],['crop','裁剪','C'],
  ['guides','辅助线','H'],['hand','临时平移','Space'],['before','按住查看原图','Y'],['compare','对比原图','Backslash'],
  ['panels','显示或隐藏面板','Tab'],['fit','适合窗口','0'],['actual','原始比例','1']
])
add('art','画册',[
  ['cut','剪切图层','Ctrl+X'],['copy','复制图层内容','Ctrl+C'],['paste','粘贴图层','Ctrl+V'],['pen','钢笔工具','P'],['duplicate','复制图层','Ctrl+J'],['transform','自由变换','Ctrl+T'],['fill','油漆桶','G'],['pan','按住平移','Space'],['fit','适合窗口','0']
])
for(const [i,title] of ['上支画笔','橡皮擦','平移工具','吸管'].entries()){
  actions.push({scope:'art',id:'art.ink'+i,title,group:'绘画工具',stroke:'BEHI'[i],ink:i})
}
for(const scope of ['cut','prism','art'] as const){
  add(scope,'编辑',[
    ['undo','撤销','Ctrl+Z'],['redo','重做','Ctrl+Shift+Z',scope==='cut'?undefined:'Ctrl+Y']
  ])
  if(scope!=='art')add(scope,'编辑',[
    ['cut','剪切','Ctrl+X'],['copy','复制','Ctrl+C'],['paste','粘贴','Ctrl+V'],['duplicate','创建副本','Ctrl+D'],
    ['delete','删除','Delete',scope==='cut'?'Backspace':undefined]
  ])
}
export const editorActions:readonly EditorAction[]=actions
const byId=new Map(actions.map(a=>[a.id,a]))
const aliases:Record<string,string>={'[':'BracketLeft',']':'BracketRight','\\':'Backslash',',':'Comma','.':'Period','*':'NumpadMultiply','Del':'Delete','Esc':'Escape','PgUp':'PageUp','PgDn':'PageDown','Left':'ArrowLeft','Right':'ArrowRight','-':'Minus','=':'Equal',';':'Semicolon','/':'Slash'}
const literals:Record<string,string>={BracketLeft:'[',BracketRight:']',Backslash:'\\',Comma:',',Period:'.',Minus:'-',Equal:'=',Semicolon:';',Quote:"'",Slash:'/',Backquote:'\u0060',NumpadMultiply:'*',Space:' '}
const extras=new Set(['NumpadMultiply','NumpadDivide','NumpadAdd','NumpadSubtract','NumpadDecimal','NumpadEnter'])
function code(text:string){
  const k=text.trim()
  return aliases[k]??(/^[a-z]$/i.test(k)?'Key'+k.toUpperCase():/^\d$/.test(k)?'Digit'+k:k)
}
export function chord(text:string):string{
  const parts=text.trim().replace(/\s*\+\s*/g,'+').split('+')
  const k=code(parts.pop()!)
  return [...parts,k].join('+')
}
type Stroke=Pick<KeyboardEvent,'code'|'ctrlKey'|'shiftKey'|'metaKey'|'altKey'|'isComposing'>
export function eventStroke(e:Stroke):string|null{
  if(e.isComposing||e.metaKey)return null
  const plain=hotkeyChord(e)
  if(plain||!extras.has(e.code))return plain
  return [e.ctrlKey&&'Ctrl',e.altKey&&'Alt',e.shiftKey&&'Shift',e.code].filter(Boolean).join('+')
}
export function eventInit(stroke:string){
  const parts=chord(stroke).split('+')
  const code=parts.pop()!
  const shiftKey=parts.includes('Shift')
  const key=literals[code]??(code.startsWith('Key')?(shiftKey?code.slice(3):code.slice(3).toLowerCase()):code.replace(/^(?:Digit|Numpad)(?=\d)/,''))
  return {key,code,altKey:parts.includes('Alt'),ctrlKey:parts.includes('Ctrl'),shiftKey,metaKey:false,isComposing:false}
}
export function displayEditorKey(stroke:string|null){
  if(!stroke)return ui('未设置')
  return stroke.split('+').map(k=>k==='NumpadMultiply'?'Num *':k==='Space'?'Space':literals[k]??k.replace(/^Key|^Digit/,'')).join('+')
}
export function artInkKeys(){
  try{
    const k=localStorage.getItem('ir-art-keys-v1')??''
    if(/^[A-FH-Z]{4}$/.test(k)&&new Set(k).size===4)return k
  }catch{}
  return 'BEHI'
}
export function original(a:EditorAction,ink:string){
  return chord(a.ink!==undefined?ink[a.ink]:a.stroke)
}
export function defaults(a:EditorAction,ink:string):Binding{
  // The older drawing-key dialog remains authoritative for its four existing slots.
  if(a.double||a.id==='art.pen'&&ink.includes('P'))return [null,null]
  return [original(a,ink),a.secondary?chord(a.secondary):null]
}
export function effective(s:EditorBindings,a:EditorAction,ink=artInkKeys()):Binding{
  return s.bindings[a.id]??defaults(a,ink)
}
export function isAllowed(k:string){
  if(k.length>60||['Escape','Alt+F4','Ctrl+Alt+Delete','Alt+Tab','Ctrl+Escape','Ctrl+Shift+Escape','Alt+Escape'].includes(k))return false
  return eventStroke(eventInit(k))===k
}
export function conflict(s:EditorBindings,ink=artInkKeys()){
  const occupied=new Map<string,EditorAction>()
  for(const a of actions){
    for(const k of effective(s,a,ink)){
      if(!k)continue
      if(!isAllowed(k))return ui("快捷键不可用 · ")+displayEditorKey(k)
      const key=a.scope+'.'+k,prev=occupied.get(key)
      if(prev)return ui("{} 已分配给「{}」，不能同时用于「{}」",displayEditorKey(k),ui(prev.title),ui(a.title))
      occupied.set(key,a)
    }
  }
}
export function assignEditorKey(s:EditorBindings,id:string,slot:0|1,key:string|null,ink=artInkKeys()):EditorBindings{
  const action=byId.get(id)
  if(!action)throw Error(ui("未知操作"))
  const bindings={...s.bindings}
  const keys:Binding=[...effective(s,action,ink)]
  keys[slot]=key
  if(keys.every((v,i)=>v===defaults(action,ink)[i]))delete bindings[id]
  else bindings[id]=keys
  const next:EditorBindings={version:1,bindings}
  const error=conflict(next,ink)
  if(error)throw Error(error)
  return next
}
export function parseBindings(json:string,ink=artInkKeys()):EditorBindings{
  if(json.length>65536)throw Error(ui("快捷键配置过大"))
  const data=JSON.parse(json)
  if(data?.version!==1||!data.bindings||typeof data.bindings!=='object'||Array.isArray(data.bindings))throw Error(ui("不支持的快捷键配置"))
  const out=emptyEditorBindings()
  for(const [id,pair] of Object.entries(data.bindings)){
    if(!byId.has(id)||!Array.isArray(pair)||pair.length!==2||!pair.every(k=>k===null||typeof k==='string'&&isAllowed(k)))throw Error(ui("无效的按键或操作 · ")+id)
    out.bindings[id]=[pair[0],pair[1]]
  }
  // Profiles saved before the new binding may already assign this stroke.
  if(!out.bindings['cut.rippleClips']&&Object.entries(out.bindings).some(([id,keys])=>id.startsWith('cut.')&&keys.includes('Ctrl+Shift+KeyX')))
    out.bindings['cut.rippleClips']=[null,null]
  const issue=conflict(out,ink)
  if(issue)throw Error(issue)
  return out
}
export function lookupAction(scope:EditorScope,stroke:string,ink=artInkKeys()){
  const canonical=chord(stroke)
  return actions.find(a=>a.scope===scope&&!a.double&&(original(a,ink)===canonical||a.secondary&&chord(a.secondary)===canonical))
}
export function doubleHint(s:EditorBindings,a:EditorAction,ink=artInkKeys()){
  if(!a.double)return ''
  const base=lookupAction('cut',a.stroke,ink)!
  return effective(s,base,ink).filter(Boolean).map(k=>[displayEditorKey(k),displayEditorKey(k)].join(' · ')).join(' / ')
}
export function resolveStroke(s:EditorBindings,scope:EditorScope,input:string,ink=artInkKeys()){
  const find=(key:string)=>actions.find(a=>a.scope===scope&&effective(s,a,ink).includes(key))
  let action=find(input),additive=false
  if(!action&&scope==='cut'&&input.includes('Shift+')){
    const base=find(input.replace('Shift+',''))
    if(base&&!base.double&&['P','S','R','T','A','E','U','M','F'].includes(base.stroke)){
      action=base;additive=true
    }
  }
  if(action){
    let stroke=original(action,ink)
    // Secondary defaults keep their native event shape (e.g. PageDown vs ArrowRight).
    if(action.secondary&&input===chord(action.secondary))stroke=input
    if(additive)stroke='Shift+'+stroke
    return {action,stroke,double:!!action.double,blocked:false}
  }
  const base=lookupAction(scope,input,ink)
  const former=base??(input.includes('Shift+')?lookupAction(scope,input.replace('Shift+',''),ink):undefined)
  return {action:undefined,stroke:input,double:false,blocked:!!base||!!(former&&s.bindings[former.id])}
}
