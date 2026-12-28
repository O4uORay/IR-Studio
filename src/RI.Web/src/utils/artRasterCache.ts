import type {Layer, Stack, Stroke} from './artRenderer'

// Only isolated, local layer pixels are cached. Opacity, clipping, blending and
// group membership are always evaluated against the current stack. Stroke and
// mask objects in committed history are immutable; undo can fork that history.
type Entry = {
  id:string
  size:string
  strokes:Stroke[]
  transforms:Stroke["affine"][]
  parts:Layer['parts']
  assets:Stack['assets']
  image:HTMLCanvasElement
}
const entries:Entry[]=[]
const pixelBudget=24*1024*1024 // 96 MiB of RGBA, including thumbnail sizes
const maxEntries=32
const pixels=(e:Entry)=>e.image.width*e.image.height
function discard(i:number){
  const [e]=entries.splice(i,1)
  e.image.width=0
}
export function clearArtRasters(){
  while(entries.length)discard(entries.length-1)
}
function matches(e:Entry,l:Layer,assets:Stack['assets']){
  if(e.parts!==l.parts||e.strokes.length>l.strokes.length)return false
  if(assets!==e.assets){
    const ids=Object.keys(e.assets)
    if(ids.length!==Object.keys(assets).length||ids.some(k=>assets[k]!==e.assets[k]))return false
  }
  for(let i=0;i<e.strokes.length;i++){
    const s=l.strokes[i],m=e.transforms[i]
    if(e.strokes[i]!==s||!!m!==!!s.affine||m?.some((x,j)=>x!==s.affine![j]))return false
  }
  return true
}
export function findRaster(l:Layer,size:string,assets:Stack['assets']){
  let best:Entry|undefined
  for(const e of entries){
    if(e.id===l.id&&e.size===size&&(!best||best.strokes.length<e.strokes.length)&&matches(e,l,assets))best=e
  }
  if(best){
    entries.splice(entries.indexOf(best),1)
    entries.push(best)
  }
  return best
}
export function storeRaster(l:Layer,size:string,assets:Stack['assets'],image:HTMLCanvasElement){
  // Keep a recent prefix for undo as well as the rolling raster. Never hold a
  // snapshot per history step or retain an unbounded list of abandoned branches.
  const group=entries.filter(e=>e.id===l.id&&e.size===size)
  const last=group.at(-1)
  if(last&&Math.abs(l.strokes.length-last.strokes.length)<32&&group.length>1){
    discard(entries.indexOf(last))
  }else if(group.length>=2)discard(entries.indexOf(group[0]))
  entries.push({id:l.id,size,strokes:l.strokes.slice(),transforms:l.strokes.map(s=>s.affine?.slice() as Stroke["affine"]),parts:l.parts,assets,image})
  let total=entries.reduce((n,e)=>n+pixels(e),0)
  while(entries.length>maxEntries||total>pixelBudget){
    total-=pixels(entries[0])
    discard(0)
  }
}
