import { useEffect, useMemo, useState } from 'react'
import { Languages } from 'lucide-react'
import { useInterfaceLanguage, type UiLanguage } from '../../utils/uiLanguage'
import { isUiLanguage, uiLanguages, uiLanguageOptions } from '../../utils/i18n/languages'
import ja from '../../utils/i18n/guide/ja'
import traditional from '../../utils/i18n/guide/zh-Hant'
import { chapters, manualParts, previousCloseChapters } from '../../utils/irOfficialManualContent'
import { official, type Book, type Block } from '../../utils/notebookBookshelfModel'

const parts = new Map(manualParts.map(x=>[x.id,x]))
const previous=chapters.flatMap(([title,caption,...body])=>['# '+title,caption,...body])
const key='ir.guide.language.v1'

export function projectManual(blocks:Block[], language:UiLanguage = 'en') {
  const translated = language === 'ja' ? ja : language === 'zh-Hant' ? traditional : undefined
  return blocks.map((b,i)=>{
    const part=parts.get(b.id)
    const text=b.kind==='text'?b.text:b.caption
    let next:string | undefined
    if (part && part.zh === text) {
      next = translated?.[part.id] ?? (language==='en' ? part.en : part.zh)
    } else if (language==='en' && previousCloseChapters.get(b.id)?.zh===text) {
      next=previousCloseChapters.get(b.id)?.en
    } else if (text===previous[i] && !b.id.startsWith('ir-guide-')) {
      const lookup = uiLanguages[language].catalog()
      next = text.startsWith('# ') ? '# '+(lookup?.[text.slice(2)]??text.slice(2)) : lookup?.[text]
    }
    if (!next || next === text) return b
    return b.kind==='text'?{...b,text:next}:{...b,caption:next}
  })
}

// Older editions have the same stable IDs and diagrams.
// Only change the reading view of a complete match. Edits keep the stored text.
export function readCloseUpdate(book:Pick<Book,'blocks'|'artwork'|'toc'>):Block[] {
  const {blocks}=book
  if (blocks.length!==manualParts.length || book.artwork?.length || book.toc?.length) return blocks
  // Require a full match of one known edition before projecting updated text.
  const matchesEdition = (edition:'1.0'|'early-1.2'|'1.2.0'|'1.2.1') => blocks.every((block,index)=>{
    const part=manualParts[index]
    if (block.id!==part.id || block.sheet) return false
    if (block.kind==='text') {
      const oldText = edition==='1.0' || part.id==='ir-guide-look-body' ||
        (edition!=='1.2.1' && part.id==='ir-guide-comfy-body') ||
        (edition==='early-1.2' && (part.id==='ir-guide-start-body' || part.id==='ir-guide-setup-body'))
      const expected = oldText ? previousCloseChapters.get(part.id)?.zh ?? part.zh : part.zh
      return part.diagram===undefined && block.text===expected
    }
    return 'diagram' in block.source && block.source.diagram===part.diagram && block.width===2 &&
      block.percent===undefined && !block.rotation && block.caption===part.zh
  })
  if (!matchesEdition('1.2.1') && !matchesEdition('1.2.0') && !matchesEdition('1.0') && !matchesEdition('early-1.2')) return blocks
  return blocks.map((block,index)=>block.kind==='text' && previousCloseChapters.has(block.id)
    ? {...block,text:manualParts[index].zh} : block)
}

// Only an exact, untouched copy of the previous edition can show the new
// reading text automatically. No translation or migration is written to disk.
const priorEdition='53b8dd1160b32ff3d64a78298af8a3bb176ee3dd19b1c38682e109cdb4fd3a0b'
export function useReadingBlocks(book:Book,guide:boolean,language:UiLanguage) {
  const {blocks,artwork,toc}=book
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
    const source=candidate&&matched===blocks?official().blocks:guide?readCloseUpdate({blocks,artwork,toc}):blocks
    return guide?projectManual(source,language):source
  },[candidate,matched,blocks,language,guide,artwork,toc])
}

export function useManualLocale(locale:UiLanguage) {
  const [override,setOverride]=useState<UiLanguage|undefined>(()=>{
    try{const saved=localStorage.getItem(key);return isUiLanguage(saved)?saved:undefined}catch{return undefined}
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
  const label = {zh:'切换说明书语言',en:'Switch guide language','zh-Hant':'切換說明書語言',ja:'ガイドの言語を切り替え'}[locale]
  return <label data-guide-language={value} title={label} className="bk-guide-language">
    <Languages size={15} aria-hidden="true"/>
    <select aria-label={label} value={value} onChange={event=>{
      const next=event.currentTarget.value
      if(isUiLanguage(next))onChange(next)
    }}>
      {uiLanguageOptions.map(({code,name})=><option key={code} value={code}>{name}</option>)}
    </select>
  </label>
}
