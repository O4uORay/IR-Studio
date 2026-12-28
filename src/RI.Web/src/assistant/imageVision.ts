import {tr as ui} from '../utils/uiLanguage.ts'
import type {Asset} from '../types'
import {invoke} from '../bridge'
import {getSettings} from './gateway'
import {parseImageReply} from './imageIntent'
import type {ImageAnalysis,ImageMode} from './imageTypes'
export {localImageIntent} from './imageIntent'
export type {ImageMode,ImageAnalysis} from './imageTypes'

export async function analyzeImage(asset:Asset,mode:ImageMode,instruction:string,signal:AbortSignal,onDelta:(s:string)=>void):Promise<ImageAnalysis>{
  const reply=await requestImageReply(asset,mode,instruction,signal,onDelta)
  signal.throwIfAborted()
  return parseImageReply(reply)
}

// Both the image inspector and optional edge advice use the same authorized
// single-image bridge. Each caller validates its own response format.
export async function requestImageReply(asset:Asset,mode:ImageMode|'refine',instruction:string,signal:AbortSignal,onDelta?:(s:string)=>void):Promise<string>{
  if(asset.kind!=='image'||asset.hidden)throw Error(ui('此素材不可用'))
  signal.throwIfAborted()
  const s=await getSettings()
  signal.throwIfAborted()
  if(s.provider==='local')throw Error(ui('请先在 AI 与 MCP 中登录视觉模型或连接自定义 API。'))
  if(!s.allowPreview||!s.allowChatTools)throw Error(ui('请开启「模型调用图库工具」和「允许读取缩略图」。'))
  const requestId=crypto.randomUUID()
  const cancel=()=>{void invoke('irAssistantStop',{requestId}).catch(()=>{})}
  signal.addEventListener('abort',cancel,{once:true})
  onDelta?.(ui('正在准备当前图片…'))
  const ticker=onDelta?window.setTimeout(()=>{if(!signal.aborted)onDelta(ui('正在分析画面…'))},600):undefined
  try{
    const reply=await invoke<string>('irAssistantImage',{requestId,mode,instruction:instruction.trim(),
      id:asset.id,modifiedAt:asset.modifiedAt,sizeBytes:asset.sizeBytes,provider:s.provider,model:s.activeModel})
    signal.throwIfAborted()
    return reply
  }finally{
    signal.removeEventListener('abort',cancel)
    if(ticker!==undefined)window.clearTimeout(ticker)
  }
}
