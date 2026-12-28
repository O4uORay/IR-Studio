import { tr as ui } from './uiLanguage.ts'
export type Attribution={
  id:string; name:string; work:string; aliases:string[]; tags:string[]
  status:'confirmed'|'candidate'|'rejected';source:'manual'|'suggested'
  referenceIds?:number[]
}
export type ImageCharacters=Record<string,Attribution[]>
export function terms(text:string){
  return [...new Set(text.split(/[,，、;；\n]+/u).map(v=>v.trim()).filter(Boolean))]
}
const norm=(s:string)=>s.normalize('NFKC').trim().toLowerCase()
export function checkedRows(value:unknown):Attribution[]{
  if(!Array.isArray(value))throw Error(ui("角色记录无效"))
  const ids=new Set<string>()
  return value.map((r:Attribution)=>{
    if(!r||typeof r.id!=='string'||!r.id||ids.has(r.id)||typeof r.name!=='string'||!r.name.trim()||
      typeof r.work!=='string'||!Array.isArray(r.tags)||!Array.isArray(r.aliases)||
      [...r.tags,...r.aliases].some(v=>typeof v!=='string')||
      !['confirmed','candidate','rejected'].includes(r.status)||!['manual','suggested'].includes(r.source)||
      (r.referenceIds!==undefined&&(!Array.isArray(r.referenceIds)||!r.referenceIds.every(x=>Number.isSafeInteger(x)&&x>0))))
      throw Error(ui("角色资料不完整"))
    ids.add(r.id)
    return r
  })
}
export function readCharacters(raw:unknown):ImageCharacters{
  if(raw==null)return {}
  if(typeof raw!=='object'||Array.isArray(raw))throw Error(ui("角色索引损坏"))
  return Object.fromEntries(Object.entries(raw).map(([id,value])=>{
    if(!/^[1-9]\d*$/.test(id))throw Error(ui("无效的图片编号"))
    return [id,checkedRows(value)]
  }))
}
// One immutable change set. Keep the original snapshot for a single undo.
export function changeCharacters(current:ImageCharacters,changes:{id:number;rows:Attribution[]}[]){
  const next={...current},seen=new Set<number>()
  for(const {id,rows} of changes){
    if(!Number.isSafeInteger(id)||id<=0||seen.has(id))throw Error(ui("重复或无效图片"))
    seen.add(id)
    const clean=checkedRows(rows)
    if(clean.length)next[id]=clean
    else delete next[id]
  }
  return {next,undo:current}
}
export async function matchImages(text:string,records:ImageCharacters,search:(query:string)=>Promise<number[]>,signal?:AbortSignal){
  const q=norm(text),parts=[...new Set(q.split(/[\s+＋]+/u).filter(Boolean))]
  signal?.throwIfAborted()
  const direct=new Set(await search(text))
  signal?.throwIfAborted()
  if(!parts.length||parts.length>12)return direct
  const rows=Object.entries(records).flatMap(([id,people])=>{
    const confirmed=people.filter(r=>r.status==='confirmed')
    const fields=confirmed.flatMap(r=>[r.name,r.work,...r.aliases,...r.tags]).map(norm).filter(Boolean)
    return fields.length?[{id:Number(id),fields}]:[]
  })
  const has=(fields:string[],word:string)=>fields.some(s=>s.includes(word))
  const candidates=rows.filter(r=>parts.some(term=>has(r.fields,term)))
  const lookup=new Map<string,Set<number>>()
  // Existing SQLite tags stay in the library. Only query the terms not supplied by the character record.
  if(parts.length>1)for(const term of parts){
    if(candidates.some(r=>!has(r.fields,term))){
      lookup.set(term,new Set(await search(term)))
      signal?.throwIfAborted()
    }
  }
  for(const {id,fields} of candidates){
    if(parts.every(term=>has(fields,term)||lookup.get(term)?.has(id)))direct.add(id)
  }
  return direct
}
