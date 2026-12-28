import { invoke } from '../bridge'
import { matteFrom,prepareMatte,type Segmentation } from './personMatte'
export async function runCutout(path:string,signal:AbortSignal){
  signal.throwIfAborted()
  const requestId=crypto.randomUUID?.()??crypto.getRandomValues(new Uint32Array(4)).join('-')
  const cancel=()=>{void invoke('cutoutCancel',{requestId}).catch(()=>{})}
  signal.addEventListener('abort',cancel,{once:true})
  try{
    const result=await invoke<Segmentation>('cutoutRun',{path,requestId})
    signal.throwIfAborted()
    const matte=matteFrom(result)
    await prepareMatte(matte)
    signal.throwIfAborted()
    return matte
  }finally{signal.removeEventListener('abort',cancel)}
}
