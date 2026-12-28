import {tr as ui} from '../utils/uiLanguage.ts'
import type {Asset} from '../types'
import {requestImageReply} from './imageVision'
import {parseRefineReply,refineScope,type RefineSuggestion} from './refineIntent'

// Only call this in response to the explicit vision-advice button.
// The model never receives the brush history, a mask or a writable tool.
export async function suggestRefine(asset:Asset,text:string,signal:AbortSignal):Promise<RefineSuggestion>{
  signal.throwIfAborted()
  if(asset.phoneAlbumKey)throw Error(ui('请选择可见的普通图库图片。'))
  const instruction=text.trim()
  if(instruction.length>4000)throw Error(ui('请将精修指令缩短至 4000 字以内。'))
  if(/离线|本地|offline|(?:不|别|勿|禁止|拒绝|do not|don['’]t|never|without)[^,，。;；]{0,24}(?:发(?:送|图|到|给|往|出去)|外发|分享|联网|上传|传图|云端|远程|upload|send|cloud)/i.test(instruction))
    throw Error(ui('已取消发送图片。请用本地指令或手动选择参数。'))
  const scope=refineScope(instruction)
  const raw=await requestImageReply(asset,'refine',instruction,signal)
  signal.throwIfAborted()
  const advice=parseRefineReply(raw)
  return scope?{...advice,scope}:advice
}
