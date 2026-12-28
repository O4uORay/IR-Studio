import { tr as ui } from '../../../utils/uiLanguage.ts'
import type { Media, Sequence, Clip } from './types.ts'
import { linked, withClip } from './timelineOps.ts'

/** Replace one source without moving the edit. Compose with importMedia in a
 * single CutSession.apply([...]) so an invalid drop never adds an orphan asset. */
export function replaceMedia(seq:Sequence,clipId:string,item:Media,range?:{offset:number;duration:number}):Sequence{
  const clip=seq.clips.find(c=>c.id===clipId)
  if(!clip)throw Error(ui("请将素材拖到需要替换的片段上"))
  if(!['audio','image','video'].includes(clip.kind))throw Error(ui("只能替换图片、视频或音频片段"))
  if(!item?.id||!item.path||item.missing)throw Error(ui("替换素材离线，请先重新链接"))
  if(!['audio','image','video'].includes(item.kind)||(clip.kind==='audio')!==(item.kind==='audio'))
    throw Error(ui("音频只能替换音频，图片和视频可以互换"))
  if(item.kind==='audio'&&!item.hasAudio)throw Error(ui("新素材没有可用音轨"))
  const group=linked(seq.clips,[clip.id])
  if(group.some(c=>!seq.tracks[c.track]||seq.tracks[c.track].locked))throw Error(ui("目标或链接片段所在轨道已锁定"))
  if(!range&&item.id===clip.mediaId&&item.kind===clip.kind&&clip.offset===0)return seq
  if(group.length>1&&group.some(c=>c.kind==='audio'))
    throw Error(ui("替换可能使已链接的音画错位，请先解除链接再替换"))
  const speed=item.kind==='image'||clip.kind==='image'?1:clip.speed
  const required=clip.duration*speed
  if(item.kind!=='image'&&(!Number.isFinite(item.durationSec)||(range?.duration??item.durationSec)+1e-6<required||!!range&&range.offset+required>item.durationSec+1e-6))
    throw Error(ui("新素材时长不足，按当前速度至少需要 ")+required.toFixed(3)+ui(" 秒"))
  const next:Clip={...clip,kind:item.kind,name:item.name,mediaId:item.id,offset:range?.offset??0,speed}
  if(item.kind!=='audio'){
    if(!Number.isFinite(item.width)||!Number.isFinite(item.height)||item.width<=0||item.height<=0)
      throw Error(ui("新素材没有有效的画面尺寸"))
    // Use the same aspect-preserving source fit as newClip without accumulating
    // shrinkage as a series of landscape and portrait sources are swapped.
    const fit=Math.min(seq.width/item.width,seq.height/item.height)
    next.width=item.width*fit
    next.height=item.height*fit
  }
  // A segmented alpha matte is source-specific. Geometry and its curves are not.
  if(item.kind!=='image'||item.id!==clip.mediaId)delete next.cutout
  if(clip.kind==='video'&&item.kind==='image'){
    const {volume:_,pan:__,...visual}=clip.keys
    next.keys=visual
    next.muted=false;next.audioIn=next.audioOut=next.pan=0;next.volume=100
  }
  return withClip(seq,next)
}
