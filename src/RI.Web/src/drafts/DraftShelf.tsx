import {useEffect,useState} from 'react'
import {createPortal} from 'react-dom'
import {Archive,Trash2,X} from 'lucide-react'
import {formatBytes} from '../utils/formatBytes'
import { tr as localLabel, useInterfaceLanguage} from '../utils/uiLanguage'
import {listDrafts,readDraft,removeDraft,setLimit,type Kind,type Stored} from './store'
import './drafts.css'

export function DraftShelf({kind,restore,active,close}:{kind:Kind;active?:string;close:()=>void;restore:(draft:Stored)=>Promise<void>}){
 const en=useInterfaceLanguage()==='en',t=(z:string,e:string)=>en?e:localLabel(z)
 const [list,update]=useState<Awaited<ReturnType<typeof listDrafts>>>()
 const [confirm,ask]=useState(''),[failure,fail]=useState(false),[busy,wait]=useState(false)
 async function reload(){update(await listDrafts())}
 async function run(fn:()=>Promise<unknown>){
   if(busy)return
   wait(true);fail(false)
   try{await fn();await reload();ask('')}catch{fail(true)}finally{wait(false)}
 }
 useEffect(()=>{void reload().catch(()=>fail(true))},[])
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopImmediatePropagation();if(!busy)close()}}
  window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true)
 },[busy,close])
 const shown=list?.rows.filter(d=>d.kind===kind)
 return createPortal(<div className="ir-drafts" data-draft-list onPointerDown={e=>{if(e.target===e.currentTarget&&!busy)close()}}>
   <section role="dialog" aria-modal="true" onKeyDown={e=>e.stopPropagation()}>
    <header><Archive size={16}/><strong>{kind==='cut'?'IR Cut':kind==='prism'?'IR Prism':t('图片','Images')} · {t('本地草稿','Local drafts')}</strong>
      <button disabled={busy} onClick={close} aria-label={t('关闭','Close')}><X size={16}/></button></header>
    {list&&<label>{t('全部草稿','All drafts')}　{formatBytes(list.rows.reduce((n,r)=>n+r.bytes,0))} /　
      <select disabled={busy} value={list.limit} onChange={e=>{const n=+e.target.value;void run(()=>setLimit(n))}}>
        {[16,32,64,128,256,512,1024].map(n=><option key={n} value={n}>{n} MB</option>)}
      </select>
    </label>}
    <p>{t('只统计编辑记录。原图、媒体和外部资源须保留。达到上限不会自动删除。','Edits only. Keep source files and linked assets. No automatic deletion at the limit.')}</p>
    {!shown?.length&&<p>{t('没有草稿','No drafts')}</p>}
    {shown?.map(row=><div className="ir-draft-row" key={row.key}>
      <div title={row.path}><strong>{row.name}</strong><small>{new Date(row.time).toLocaleString(en?'en':'zh-CN')} · {formatBytes(row.bytes)}</small></div>
      {row.key===active?<small>{t('当前','Current')}</small>:<>
        <button disabled={busy} onClick={()=>void run(async()=>{
          const item=await readDraft(row.key)
          if(!item||item.revision!==row.revision)throw Error()
          await restore(item);close()
        })}>{t('恢复','Restore')}</button>
        <button disabled={busy} title={t('删除草稿','Delete draft')} onClick={()=>confirm===row.key?void run(()=>removeDraft(row)):ask(row.key)}>
          {confirm===row.key?t('确认删除','Delete?'):<Trash2 size={15}/>}</button>
      </>}
    </div>)}
    {failure&&<p role="alert">{t('操作未完成，请检查源文件和草稿版本。','Could not complete. Check the source and draft version.')}</p>}
   </section></div>,document.body)
}
export function DraftError({stay,discard,save,saving=false}:{stay:()=>void;discard:()=>void;save:()=>void;saving?:boolean}){
 const en=useInterfaceLanguage()==='en',t=(z:string,e:string)=>en?e:localLabel(z)
 return <div className="ir-drafts" data-draft-prompt><section role="alertdialog" aria-modal="true">
  <strong>{t('本次修改尚未安全保存','Changes are not backed up')}</strong>
  <p>{t('请检查草稿空间或其他窗口中的修改。也可以另存后再离开。','Check draft space or edits in another window, or save a copy before leaving.')}</p>
  <footer><button disabled={saving} autoFocus onClick={stay}>{t('继续编辑','Keep editing')}</button>
    <button disabled={saving} onClick={discard}>{t('不保存','Discard')}</button>
    <button disabled={saving} onClick={save}>{t('保存副本','Save copy')}</button>
  </footer></section></div>
}
