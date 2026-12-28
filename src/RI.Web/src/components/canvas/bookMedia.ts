import type {Photo} from '../../utils/notebookBookshelfModel'
import {invoke} from '../../bridge'
export async function importPhoto(file:File):Promise<Photo> {
  if(!/\.(png|jpe?g|webp)$/i.test(file.name)||file.size>16*1024*1024) throw Error('请选择 16 MiB 以内的 PNG、JPEG 或 WebP')
  const base64=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.onerror=()=>reject(Error('读取失败'))
    reader.readAsDataURL(file)
  })
  return {key:await invoke<string>('saveBookImage',{name:file.name,base64})}
}
export type BookMedia = {url:(photo:Photo,cover?:boolean)=>string|undefined;pick:(onPick:(items:Photo[])=>void)=>void}

