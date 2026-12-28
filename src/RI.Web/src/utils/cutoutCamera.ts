/** Null is an adaptive fit. Explicit zoom retains an image-space center across both dialogs. */
export type CutoutView = {scale:number;cx:number;cy:number} | null
export type Bounds = {width:number;height:number}
export type XY = {x:number;y:number}
const limit=(value:number,max:number)=>Math.max(-max,Math.min(max,value))
export const zoomScale=(value:number)=>Math.max(.05,Math.min(32,Number.isFinite(value)?value:1))

// Leave a small reachable margin even when panning a tiny image all the way to a corner.
export function position(image:Bounds,box:Bounds,scale:number,offset:XY):CutoutView {
  const reach=(sheet:number,frame:number)=>Math.max(0,(sheet+frame)/2-Math.min(36,sheet,frame))
  return {scale,cx:-limit(offset.x,reach(image.width*scale,box.width))/scale,
    cy:-limit(offset.y,reach(image.height*scale,box.height))/scale}
}
export function project(image:Bounds,box:Bounds,view:CutoutView){
  const fitScale=Math.min(32,Math.max(1,box.width-32)/Math.max(1,image.width),
    Math.max(1,box.height-32)/Math.max(1,image.height))
  const scale=view?.scale??fitScale
  const offset={x:-(view?.cx??0)*scale,y:-(view?.cy??0)*scale}
  const camera=position(image,box,scale,offset)!
  return {scale,x:-camera.cx*scale,y:-camera.cy*scale}
}
export function zoomAt(image:Bounds,box:Bounds,view:CutoutView,value:number,focus:XY){
  const current=project(image,box,view)
  const scale=zoomScale(value)
  const ratio=scale/current.scale
  return position(image,box,scale,{x:focus.x-(focus.x-current.x)*ratio,y:focus.y-(focus.y-current.y)*ratio})
}
