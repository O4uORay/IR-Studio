import {useState} from 'react'
import {Download,Upload,Plus,Check,Copy,Trash2} from 'lucide-react'
import {invoke} from '../bridge'
import {tr as ui} from '../utils/uiLanguage'
import {defaults,type Card} from './data'
import {look,unpack,cleanName,type Preset} from './skinPreset'

const key='ir.widget.presets.v1'
function saved():Preset[]{
  const raw=JSON.parse(localStorage.getItem(key)??'[]')
  if(!Array.isArray(raw))throw Error()
  return raw.map(p=>({name:cleanName(p.name),look:look(p.look)}))
}
export const artRead=(id:string)=>invoke<string>('desktopWidgets',{op:'artRead',id})
export const artPut=(data:string)=>invoke<string>('desktopWidgets',{op:'artPut',data})

export function SkinPresets({item,patch}:{item:Card;patch:(s:Partial<Card>)=>void}){
  const [presets,set]=useState(()=>{try{return saved()}catch{return null}})
  const [index,select]=useState(-1),[name,label]=useState(''),[message,notify]=useState('')
  const [confirm,ask]=useState(false),[busy,wait]=useState(false)
  if(!presets)return <small role="alert">{ui('无法读取预设，原文件已保留')}</small>
  const list=presets
  function commit(next:Preset[],n:number){
    try{
      if(next.length>80||next.some((p,i)=>!p.name||next.findIndex(x=>x.name===p.name)!==i))throw Error()
      localStorage.setItem(key,JSON.stringify(next));set(next);select(n);label(next[n]?.name??'')
      notify(ui('已保存'));ask(false)
    }catch{notify(ui('保存失败，请检查预设名称及空间'))}
  }
  function choose(n:number){
    const entry=list[n]
    select(n);label(entry?.name??'');ask(false);notify('')
    if(entry){
      const cfg=entry.look
      patch({...cfg,...item.kind==='island'?{opacity:Math.max(55,cfg.opacity),island:{...defaults,...item.island,tone:cfg.tone??'auto'}}:{}})
    }
  }
  async function exportFile(){
    wait(true)
    try{
      const pixels:Record<string,string>={}
      for(const k of ['image','sticker'] as const)if(item.decor?.[k])pixels[k]=await artRead(item.decor[k]!)
      const preset={format:'ir.widget.v1',name:cleanName(name)||'IR Studio',look:look(item,true),pixels}
      if(await invoke('desktopWidgets',{op:'exportSkin',preset}))notify(ui('已导出'))
    }catch{notify(ui('无法导出皮肤'))}finally{wait(false)}
  }
  async function readFile(file:File){
    wait(true)
    try{
      if(file.size>8000000)throw Error()
      const {preset,pixels}=unpack(await file.text())
      for(const k of ['image','sticker'] as const)if(pixels[k])preset.look.decor![k]=await artPut(pixels[k]!)
      let n=1,base=preset.name.slice(0,42)
      while(list.some(p=>p.name===preset.name))preset.name=base+' '+(++n)
      commit([...list,preset],list.length)
    }catch{notify(ui('无法导入，请检查皮肤文件'))}finally{wait(false)}
  }
  return <details className="dw-custom"><summary>{ui('我的皮肤预设')}</summary>
    <div className="dw-personal">
      <select aria-label={ui('我的皮肤预设')} value={index} onChange={e=>choose(Number(e.target.value))}>
        <option value={-1}>{ui('当前样式')}</option>
        {list.map((entry,n)=><option key={entry.name} value={n}>{entry.name}</option>)}
      </select>
      <input aria-label={ui('预设名称')} placeholder={ui('预设名称')} value={name} maxLength={50} onChange={e=>label(e.target.value)}/>
      <div className="dw-row">
        <button disabled={busy||!cleanName(name)} onClick={()=>commit(index<0?[...list,{name:cleanName(name),look:look(item)}]:list.map((p,i)=>i===index?{name:cleanName(name),look:look(item)}:p),index<0?list.length:index)}>
          {index<0?<Plus size={14}/>:<Check size={14}/>}{index<0?ui('保存预设'):ui('更新预设')}</button>
        {index>=0&&<><button disabled={busy} onClick={()=>commit([...list,{name:cleanName(name).slice(0,42)+' '+(list.length+1),look:look(item)}],list.length)}><Copy size={14}/>{ui('另存副本')}</button>
        <button disabled={busy} onClick={()=>confirm?commit(list.filter((_,n)=>n!==index),-1):ask(true)}><Trash2 size={14}/>{confirm?ui('确认删除'):ui('删除')}</button></>}
        <label className="dw-file"><Upload size={14}/>{ui('导入')}<input type="file" accept=".irskin" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void readFile(f);e.target.value=''}}/></label>
        <button disabled={busy} onClick={exportFile}><Download size={14}/>{ui('导出')}</button>
      </div>
      <small role="status">{message||ui('导出包含背景与贴纸的像素副本，不包含日程和本地路径。')}</small>
    </div>
  </details>
}
