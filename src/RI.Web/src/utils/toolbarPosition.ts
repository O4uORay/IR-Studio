export type BarPoint={x:number;y:number}
export type BarArea={width:number;height:number;left:number;right:number;below:number}
export function readBarPosition(value?:BarPoint|null){
  return value&&Number.isFinite(value.x)&&Number.isFinite(value.y)?{x:value.x,y:value.y}:undefined
}
export function fitToolbar(area:BarArea,width:number,pos?:BarPoint){
  const limit=Math.max(12,area.width-width-12)
  let x=Math.max(12,Math.min(limit,pos?.x??Math.round((area.width-width)/2)))
  let y=Math.max(8,Math.min(Math.max(8,area.height-54),pos?.y??22))
  if(y<area.below){
    const left=Math.max(12,area.left),right=Math.min(limit,area.right-width)
    if(left>right||pos&&(x<left||x>right))y=area.below
    else x=Math.max(left,Math.min(right,x))
  }
  return {x:Math.round(x),y:Math.round(y)}
}
