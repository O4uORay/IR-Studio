import { tr as ui } from '../../../utils/uiLanguage.ts'
import { chainLimit } from '../../../utils/effectClipboard.ts'
import { cloneEffectNode, createDefaultParams, validEffectNode } from '../../../utils/imageEffects.ts'
import { evaluate, getValue, setValue } from './automation.ts'
import { frame, uid, type Clip, type Key, type Keys, type CutEffect, type TransformEffect, type TransformParams } from './types.ts'

const neutral:TransformParams={x:0,y:0,scaleX:100,scaleY:100,rotation:0,anchorX:50,anchorY:50,opacity:100}
export function createTransform():TransformEffect{
  return {id:'transform-'+uid(),name:ui("变换"),type:'transform',params:{...neutral},enabled:true,strength:100}
}
export function validCutEffect(node:unknown):node is CutEffect{
  if(validEffectNode(node))return true
  if(!node||typeof node!=='object')return false
  const n=node as TransformEffect,p=n.params
  return n.type==='transform'&&typeof n.id==='string'&&n.id.length>0&&n.id.length<=96&&!n.id.includes('.')&&
    typeof n.name==='string'&&n.name.length<=64&&typeof n.enabled==='boolean'&&Number.isFinite(n.strength)&&n.strength>=0&&n.strength<=100&&
    !!p&&Object.keys(p).length===Object.keys(neutral).length&&
    (Object.keys(neutral) as (keyof TransformParams)[]).every(key=>Number.isFinite(p[key]))&&
    p.scaleX>=0&&p.scaleX<=1000&&p.scaleY>=0&&p.scaleY<=1000&&p.opacity>=0&&p.opacity<=100
}

export const effectPrefix = (id:string) => 'effects.' + id + '.'
export function copyLanes(keys:Keys, id:string):Keys {
  return Object.fromEntries(Object.entries(keys).filter(([p]) => p.startsWith(effectPrefix(id))))
}
function removeLanes(c:Clip, id:string):Keys {
  return Object.fromEntries(Object.entries(c.keys).filter(([p]) => !p.startsWith(effectPrefix(id))))
}
function index(clip:Clip, id:string) {
  const i = clip.effects.findIndex(n => n.id === id)
  if (i < 0) throw Error(ui("找不到要编辑的效果"))
  return i
}

/** Add, duplicate, paste and preset application share one ID/animation remap.
 * Supply the original Keys when duplicating nodes, and clear=true to replace a chain.
 * All commands are immutable. Sequence/track locks and commit history belong to the caller. */
export function insertEffects(clip:Clip, nodes:CutEffect[], fps:number, afterId?:string, lanes:Keys = {}, clear = false):Clip {
  if (clip.kind === 'audio') throw Error(ui("音频片段不支持画面效果"))
  const effects = clear ? [] : clip.effects.slice()
  if (effects.length + nodes.length > chainLimit) throw Error(ui("每条效果链最多 ") + chainLimit + ui(" 个节点"))
  if (!nodes.every(validCutEffect) || !Number.isFinite(fps) || fps <= 0 || !(clip.duration > 0)) throw Error(ui("无效的效果或时间范围"))
  const slot = !clear && afterId ? index(clip,afterId) + 1 : effects.length
  const keys:Keys = clear ? Object.fromEntries(Object.entries(clip.keys).filter(([path]) => !path.startsWith('effects.'))) : { ...clip.keys }
  // Preserve inter-node timing when an animated preset is longer than its destination.
  const selected = nodes.map(n => copyLanes(lanes,n.id))
  const last = selected.reduce((end,a) => Math.max(end,...Object.values(a).map(points => points.at(-1)?.t ?? 0)),clip.duration)
  const rate = clip.duration / last
  const names=new Set(effects.filter(n=>n.type==='transform').map(n=>n.name))
  const copies = nodes.map((n,i) => {
    const copy=n.type==='transform'?{...structuredClone(n),id:'transform-'+uid()}:cloneEffectNode(n)
    if(copy.type==='transform'){
      let num=1
      while(names.has(copy.name))copy.name=ui("变换 ")+(++num)
      names.add(copy.name)
    }
    const animation = selected[i]
    for (const [path,points] of Object.entries(animation)) {
      const dest = effectPrefix(copy.id) + path.slice(effectPrefix(n.id).length)
      const base = getValue({ ...clip, effects:[copy] },dest)
      if (base === undefined) throw Error(ui("找不到动画参数"))
      // A shorter destination must remain loadable. Compress all active lanes together.
      const remapped = new Map<number, Key>()
      for (const key of points) {
        if (!Number.isFinite(key.t) || key.t < 0 || typeof key.value !== typeof base) throw Error(ui("效果动画数据无效"))
        const t = Math.min(clip.duration,frame(key.t*rate, fps))
        remapped.set(t, { ...key, t })
      }
      keys[dest] = [...remapped.values()].sort((a,b) => a.t-b.t)
    }
    return copy
  })
  effects.splice(slot,0,...copies)
  return { ...clip,effects,keys }
}

export function removeEffect(clip:Clip,id:string):Clip {
  const effects = clip.effects.slice()
  effects.splice(index(clip,id),1)
  return { ...clip,effects,keys:removeLanes(clip,id) }
}
export function moveEffect(clip:Clip,id:string,toIndex:number):Clip {
  const from = index(clip,id)
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= clip.effects.length) throw Error(ui("效果目标位置无效"))
  if (from === toIndex) return clip
  const effects = clip.effects.slice()
  effects.splice(toIndex,0,...effects.splice(from,1))
  return { ...clip,effects }
}
export function toggleEffect(clip:Clip,id:string):Clip {
  const i = index(clip,id)
  const effects = clip.effects.slice()
  effects[i] = { ...effects[i],enabled:!effects[i].enabled }
  return { ...clip,effects }
}
export function resetEffect(clip:Clip,id:string):Clip {
  const i = index(clip,id)
  const effects = clip.effects.slice()
  const original=effects[i]
  effects[i] = { ...original,strength:100,params:original.type==='transform'?{...neutral}:createDefaultParams(original.type) } as CutEffect
  return { ...clip,effects,keys:removeLanes(clip,id) }
}

function merge(base:unknown, patch:unknown):unknown {
  if (Array.isArray(base)) {
    if (!Array.isArray(patch)) throw Error(ui("效果数组格式不匹配"))
    return structuredClone(patch)
  }
  if (base && typeof base === 'object') {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error(ui("效果参数格式不匹配"))
    const out:Record<string,unknown> = { ...base }
    for (const [k,v] of Object.entries(patch)) {
      if (!Object.hasOwn(out,k) && !['lumaSat','satSat','lutKind','lutSize'].includes(k)) throw Error(ui("无法识别效果参数 ") + k)
      if (v === undefined && k !== 'lutKind' && k !== 'lutSize') throw Error(ui("效果参数不能为空"))
      out[k] = merge(out[k],v)
    }
    return out
  }
  if (base !== undefined && patch !== undefined && typeof patch !== typeof base) throw Error(ui("效果参数类型不匹配"))
  if (typeof patch === 'number' && !Number.isFinite(patch)) throw Error(ui("效果参数超出范围"))
  return patch
}

/** Accept nested partial patches, including HSL and color wheels.
 * Untouched animated neighbors must not acquire a key when editing a scalar in the same group. */
export function updateEffect(clip:Clip,id:string,patch:Record<string,unknown>,local:number):Clip {
  const i = index(clip,id)
  if (!Number.isFinite(local)) throw Error(ui("关键帧时间无效"))
  const shown = evaluate(clip,local)
  const effects = clip.effects.slice()
  effects[i] = { ...effects[i], params:merge(shown.effects[i].params,patch) } as CutEffect
  if (!validCutEffect(effects[i])) throw Error(ui("无效的效果参数"))
  const changed = { ...clip,effects }
  let next = changed
  for (const path of Object.keys(copyLanes(clip.keys,id))) {
    if (!Object.hasOwn(patch,path.split('.')[3])) continue
    const value = getValue(changed,path)
    if (value !== undefined && value !== getValue(shown,path)) next = setValue(next,path,local,value)
  }
  return next
}
