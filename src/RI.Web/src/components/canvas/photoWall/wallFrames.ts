// Each frame belongs to a single versioned asset. A mounted surface leases
// its frame exclusively. LRU eviction can only touch unmounted images.
export type WallFrame = {src:string; image:HTMLImageElement}
type Cancel = (()=>void) & { promote?:()=>void }
type Loader = (url:string,done:(result:WallFrame|null)=>void) => Cancel
const pixelCount=(frame:WallFrame)=>frame.image.naturalWidth*frame.image.naturalHeight

export function createWallFrames(load:Loader, maxFrames=48, maxPixels=12*1024*1024) {
  const idle=new Map<string,WallFrame>()
  // Keep predicted arrivals separate: a fling must not evict its own return path.
  const ahead=new Map<string,WallFrame>()
  const pending=new Map<string,{cancel:Cancel;receive?:(frame:WallFrame|null)=>void}>()
  let pixels=0
  let queue=new Set<string>()
  function take(key:string) {
    const frame=idle.get(key)
    if(frame){
      idle.delete(key)
      pixels-=pixelCount(frame)
    }
    return frame
  }
  function release(key:string,frame:WallFrame) {
    const cost=pixelCount(frame)
    if(!cost || cost>maxPixels || frame.image.isConnected)return
    take(key)
    idle.set(key,frame)
    pixels+=cost
    while(idle.size>maxFrames || pixels>maxPixels)take(idle.keys().next().value!)
  }
  function cancel(key:string){
    const request=pending.get(key)
    if(!request)return
    pending.delete(key)
    request.cancel()
  }
  function pump(){
    while(queue.size && pending.size<8){
      const key=queue.values().next().value!
      queue.delete(key)
      if(idle.has(key)||ahead.has(key)||pending.has(key))continue
      const request:{cancel:Cancel;receive?:(frame:WallFrame|null)=>void}={cancel:()=>{}}
      pending.set(key,request)
      request.cancel=load(key,result=>{
        if(pending.get(key)!==request)return
        pending.delete(key)
        if(request.receive)request.receive(result)
        else if(result&&pixelCount(result)<=420*420){
          ahead.set(key,result)
          if(ahead.size>32)ahead.delete(ahead.keys().next().value!)
        }
        pump()
      })
    }
  }
  function prepare(keys:string[]) {
    queue=new Set(keys.slice(0,32))
    for(const [key,request] of pending){
      if(!request.receive&&!queue.has(key))cancel(key)
    }
    pump()
  }
  function borrow(key:string,receive:(frame:WallFrame|null)=>void) {
    queue.delete(key)
    const cached=take(key)??ahead.get(key)
    ahead.delete(key)
    if(cached && pixelCount(cached)>0){ receive(cached);return ()=>{} }
    const request=pending.get(key)
    if(!request){receive(null);return ()=>{}}
    request.receive=receive
    request.cancel.promote?.()
    return ()=>{
      if(pending.get(key)===request&&request.receive===receive)cancel(key)
    }
  }
  function clear(){
    queue.clear()
    for(const key of pending.keys())cancel(key)
    ahead.clear()
    idle.clear()
    pixels=0
  }
  return { prepare,borrow,release,clear }
}

export type WallFrames=ReturnType<typeof createWallFrames>
