/** A bounded slice for fixed-height song and episode rows, including a
 * partially visible row at either edge. Scrolling far past the playing item
 * must not mount the entire gap between it and the viewport. */
export function mediaRows(length:number,top:number,height:number,stride:number,overscan:number){
  const y=Math.max(0,top)
  const start=Math.max(0,Math.min(length,Math.floor(y/stride)-overscan))
  const end=Math.min(length,Math.ceil((y+height)/stride)+overscan)
  return {start,end,above:start*stride,below:(length-end)*stride}
}

export function centeredRow(index:number,count:number,height:number,stride:number,gap=0){
  if(index<=0||count<=0)return 0
  const limit=Math.max(0,count*stride-gap-height)
  const top=index*stride-Math.max(0,(height-stride+gap)*.5)
  return Math.round(Math.min(limit,Math.max(0,top)))
}
