// Keyed resources are shared by all live editors in the same WebView.
// Transactions and history carry keys only. An inactive decoded-image LRU is
// bounded by both count and pixel area; current document keys stay pinned.
const cache=new Map<string, HTMLImageElement>()
const pending=new Map<string, Promise<HTMLImageElement>>()
const pins=new Map<string, number>()
export const validImageKey=(value:unknown):value is string=>typeof value==='string'&&/^[0-9A-F]{64}$/.test(value)
export function imageByKey(key:string){
  const img=cache.get(key)
  if(img){cache.delete(key);cache.set(key,img)}
  return img
}
function sweep(){
  let px=0,count=0
  for(const [key,img] of [...cache].reverse()){
    if(pins.has(key))continue
    px+=img.naturalWidth*img.naturalHeight
    if(++count>20||(count>1&&px>20*1024*1024))cache.delete(key)
  }
}
export function holdImages(keys:Iterable<string>){
  const items=[...new Set(keys)]
  for(const id of items)pins.set(id,(pins.get(id)??0)+1)
  return ()=>{
    for(const id of items){const n=(pins.get(id)??1)-1;if(n)pins.set(id,n);else pins.delete(id)}
    sweep()
  }
}
export function decodeImageKey(key:string,source:()=>Promise<string>){
  if(!validImageKey(key))throw Error('图层图片资源标识无效')
  const img=imageByKey(key)
  if(img)return Promise.resolve(img)
  const state=pending.get(key)
  if(state)return state
  const item=source().then(async url=>{
    if(!url.startsWith('data:image/png;base64,'))throw Error('图层资源必须为透明 PNG')
    const photo=new Image()
    photo.src=url
    await photo.decode()
    cache.set(key,photo)
    sweep()
    return photo
  }).finally(()=>pending.delete(key))
  pending.set(key,item)
  return item
}
