import {tr as ui} from '../utils/uiLanguage.ts'
import type { Asset } from '../types.ts'
import { readAssetNote } from '../utils/assetNotes.ts'
import { checkedRows, type Attribution } from '../utils/imageCharacters.ts'
import type { ImagePatch } from './imageTypes.ts'
import { currentImage, sameImage, type GalleryState } from './galleryModel.ts'

export type ImageRecord = {tags:string[];note:string|null;characters:Attribution[]}
export type ImageChange = {asset:Asset;before:ImageRecord;after:ImageRecord}
type ImageFields = Pick<GalleryState,'notes'|'people'>

function check(value:unknown, message:string):asserts value {
  if(!value)throw Error(message)
}

const norm=(value:string)=>value.normalize('NFKC').trim().toLowerCase()

export function imageRecord(s:ImageFields,id:number,tags:string[]):ImageRecord {
  check(Array.isArray(tags)&&tags.every(t=>typeof t==='string'),ui('读取原有标签失败'))
  return {tags:[...tags],note:s.notes[id]??null,characters:checkedRows(s.people[id]??[])}
}

// Compare tag sets independently of the library's display order. Preserve
// the exact empty-string / missing override distinction for note undo.
export function sameImageRecord(a:ImageRecord,b:ImageRecord){
  return a.note===b.note&&JSON.stringify([...a.tags].sort())===JSON.stringify([...b.tags].sort())&&
    JSON.stringify(a.characters)===JSON.stringify(b.characters)
}

export function planImage(asset:Asset,before:ImageRecord,patch:ImagePatch):ImageChange {
  const tags=[...before.tags],characters=[...before.characters]
  const index=new Set(tags.map(norm))
  for(const next of patch.tags){
    const word=next.trim()
    check(word.length>0&&word.length<=64&&!/[\u0000-\u001f\u007f]/u.test(word),ui('标签无效或超过 64 字符'))
    if(index.has(norm(word)))continue
    index.add(norm(word))
    tags.push(word)
  }
  check(tags.length<=256&&tags.length-before.tags.length<=20,ui('单次最多追加 20 个标签，每张图最多保留 256 个'))
  for(const entry of patch.characters){
    const name=entry.name.trim(),work=entry.work.trim()
    check(name.length>0&&name.length<=120&&work.length<=180&&!/[\u0000-\u001f\u007f]/u.test(name+work),ui('请检查角色名与作品名'))
    // Do not revive a rejected suggestion or turn a confirmed character into a candidate.
    if(characters.some(row=>
      (!work||!row.work||norm(row.work)===norm(work))&&
      [row.name,...row.aliases].some(alias=>norm(alias)===norm(name))))continue
    characters.push({id:crypto.randomUUID(),name,work,aliases:[],tags:[],status:'candidate',source:'suggested'})
  }
  check(characters.length-before.characters.length<=20,ui('单次最多添加 20 个角色候选'))
  let note=before.note
  const line=patch.note.trim()
  if(line){
    const original=readAssetNote(before.note===null?{}:{[asset.id]:before.note},asset)
    if(original!==line&&!original.endsWith('\n'+line)){
      note=original?original+'\n'+line:line
      check(note.length<=8000&&!note.includes('\0'),ui('内容过长或无效，未修改原随记'))
    }
  }
  const after={tags,characters,note}
  check(!sameImageRecord(before,after),ui('所选内容已存在或未勾选新内容，未做修改'))
  return {asset,before,after}
}

export interface ImagePorts {
  read:(id:number)=>Promise<ImageRecord>
  commit:(change:ImageChange)=>Promise<void>
}

// Both Apply and Undo use the same host-side transaction. A manual edit, a
// different revision or loss of access invalidates the batch before commit.
export async function commitImage(current:()=>GalleryState,asset:Asset,ports:ImagePorts,
    input:{apply:ImagePatch}|{undo:ImageChange}):Promise<ImageChange>{
  const checkTarget=()=>{
    const s=current()
    check(sameImage(currentImage(s),asset),ui('当前图片或权限已变化，请重新选择'))
    return s
  }
  checkTarget()
  const before=await ports.read(asset.id)
  const live=checkTarget()
  check(sameImageRecord(imageRecord(live,asset.id,before.tags),before),ui('随记或角色信息已变化，请刷新后重试'))
  let change:ImageChange
  if('undo'in input){
    check(sameImage(input.undo.asset,asset)&&sameImageRecord(input.undo.after,before),
      ui('图片信息已经修改，无法覆盖后续编辑'))
    change={asset,before,after:input.undo.before}
  }else change=planImage(asset,before,input.apply)
  // Do not let the transport or readback mutate the undo snapshot by aliasing it.
  await ports.commit(structuredClone(change))
  check(sameImageRecord(await ports.read(asset.id),change.after),ui('保存后回读不一致，请刷新并核对图片信息'))
  return change
}
