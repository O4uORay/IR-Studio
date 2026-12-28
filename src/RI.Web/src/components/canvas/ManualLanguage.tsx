import { useEffect, useMemo, useState } from 'react'
import { Languages } from 'lucide-react'
import { useInterfaceLanguage, type UiLanguage } from '../../utils/uiLanguage'
import { translations } from '../../utils/irTranslations'
import { chapters, manualParts } from '../../utils/irOfficialManualContent'
import { official, type Book, type Block } from '../../utils/notebookBookshelfModel'

const parts = new Map(manualParts.map(x=>[x.id,x]))
const previous=chapters.flatMap(([title,caption,...body])=>['# '+title,caption,...body])
const key='ir.guide.language.v1'

export function projectManual(blocks:Block[]) {
  return blocks.map((b,i)=>{
    const part=parts.get(b.id)
    const text=b.kind==='text'?b.text:b.caption
    const legacy = text===previous[i] && !b.id.startsWith('ir-guide-')
    const english=part?.zh===text?part.en:legacy?
      (text.startsWith('# ')?'# '+(translations[text.slice(2)]??text.slice(2)):translations[text]):undefined
    if(!english)return b
    return b.kind==='text'?{...b,text:english}:{...b,caption:english}
  })
}
// Only an exact, untouched copy of the previous edition can show the new
// reading text automatically. No translation or migration is written to disk.
const priorEdition='53b8dd1160b32ff3d64a78298af8a3bb176ee3dd19b1c38682e109cdb4fd3a0b'
export function useReadingBlocks(book:Book,guide:boolean,english:boolean) {
  const {blocks}=book
  const [matched,recognize]=useState<Block[]>()
  const candidate=guide&&blocks.length===44&&!book.artwork?.length&&!book.toc?.length&&
    blocks.every(b=>b.id.startsWith('ir-guide-')&&!b.sheet&&
      (b.kind==='text'||('diagram' in b.source&&b.width===2&&b.percent===undefined&&!b.rotation)))
  useEffect(()=>{
    if(!candidate||!globalThis.crypto?.subtle)return
    let active=true
    const entries=blocks.map(b=>b.kind==='text'?[b.id,b.text,null]:
      [b.id,b.caption,'diagram' in b.source?b.source.diagram:null])
    const data=new TextEncoder().encode(JSON.stringify(entries))
    void crypto.subtle.digest('SHA-256',data).then(hash=>{
      const hex=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
      if(active&&hex===priorEdition)recognize(blocks)
    }).catch(()=>{})
    return ()=>{active=false}
  },[candidate,blocks])
  return useMemo(()=>{
    const source=candidate&&matched===blocks?official().blocks:blocks
    return english?projectManual(source):source
  },[candidate,matched,blocks,english])
}

export function useManualLocale(locale:UiLanguage) {
  const [override,setOverride]=useState<UiLanguage|undefined>(()=>{
    try{const saved=localStorage.getItem(key);return saved==='zh'||saved==='en'?saved:undefined}catch{return undefined}
  })
  function select(next:UiLanguage){
    // Choosing the interface language restores automatic language tracking.
    const choice=next===locale?undefined:next
    setOverride(choice)
    try{if(choice)localStorage.setItem(key,choice);else localStorage.removeItem(key)}catch{}
  }
  return [override??locale,select] as const
}
export function ManualLanguage({value,onChange}:{value:UiLanguage;onChange:(lang:UiLanguage)=>void}){
  const locale=useInterfaceLanguage()
  const label=locale==='en'?'Switch guide language':'切换说明书语言'
  return <button type="button" aria-label={label} title={label} data-guide-language={value}
    onClick={()=>onChange(value==='zh'?'en':'zh')}>
    <Languages size={15}/>{value==='zh'?'English':'中文'}
  </button>
}
