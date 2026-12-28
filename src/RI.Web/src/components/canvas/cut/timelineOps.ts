import { tr as ui } from '../../../utils/uiLanguage.ts'
import { clamp, frame, uid, type Clip, type Track, type Key, type Media, type Sequence } from './types.ts'
import { evaluate, getValue, sliceClip, splitClip } from './automation.ts'
import { newSubtitleId, splitSubtitleCue, type SubtitleCue } from '../../../utils/srtSubtitles.ts'

export const end = (c: Clip) => c.start + c.duration
const EPS = 1e-6
const overlap = (a: Clip, b: Clip) => a.track === b.track && a.start < end(b) - EPS && b.start < end(a) - EPS
export const changeClips = (s: Sequence, clips: Clip[]) => ({ ...s, clips })
export const withClip = (s: Sequence, c: Clip) => changeClips(s, s.clips.map(x => x.id === c.id ? c : x))
export const unlocked = (s: Sequence, cs: Clip[]) => cs.every(c => !s.tracks[c.track]?.locked)
export function linked(cs: Clip[], ids: string[]) {
  const set = new Set(ids)
  const links = new Set(cs.filter(c => set.has(c.id) && c.link).map(c => c.link))
  return cs.filter(c => set.has(c.id) || (c.link && links.has(c.link)))
}

export function orderedIds(active: string, cs: Clip[]) {
  return [active, ...cs.filter(c => c.id !== active).map(c => c.id)]
}

export type Edit = { seq: Sequence; ids: string[] }
const blocked = ui("轨道已锁定，请先解锁")
const occupied = ui("这个位置已有片段，请换一条轨道或挪到空白处")
function checkOpen(s: Sequence, cs: Clip[]) {
  if (!unlocked(s, cs)) throw Error(blocked)
}

/** Validate against untouched media, then against the group. A move/paste is all or nothing. */
export function place(s: Sequence, changed: Clip[]): Sequence {
  if(!changed.length) return s
  const ids = new Set(changed.map(c => c.id))
  if(ids.size!==changed.length)throw Error(ui("片段编号冲突"))
  const others = s.clips.filter(c => !ids.has(c.id))
  checkOpen(s, s.clips.filter(c=>ids.has(c.id)))
  checkOpen(s, changed)
  for (const c of changed) {
    if (!s.tracks[c.track] || !Number.isFinite(end(c)) || end(c)>86400 || c.start < -EPS || c.duration < 1/s.fps - EPS) throw Error(ui("超出轨道范围"))
    if (others.some(x => overlap(c, x))) throw Error(occupied)
    others.push(c)
  }
  return changeClips(s, others)
}

export function moveClips(s: Sequence, cs: Clip[], delta: number, lanes: number): Sequence {
  checkOpen(s, cs)
  if(!cs.length)return s
  if(!Number.isFinite(delta)||!Number.isInteger(lanes))throw Error(ui("移动距离或轨道无效"))
  const dx = Math.max(-Math.min(...cs.map(c => c.start)), frame(delta, s.fps))
  const dy = clamp(lanes, -Math.min(...cs.map(c => c.track)), 3 - Math.max(...cs.map(c => c.track)))
  if (Math.abs(dx)<EPS && !dy)return s
  return place(s, cs.map(c => ({ ...c, start: Math.max(0,c.start + dx), track: c.track + dy })))
}

export function trimClips(s: Sequence, cs: Clip[], edge: 'in'|'out', delta: number, media: Media[]): Sequence {
  checkOpen(s, cs)
  const minDur = 1/s.fps
  let lo = -Infinity, hi = Infinity
  for (const c of cs) {
    const m = media.find(x => x.id === c.mediaId)
    const timed = m && (c.kind === 'audio' || c.kind === 'video')
    if (edge === 'in') {
      lo = Math.max(lo, -c.start, timed ? -c.offset / c.speed : -Infinity)
      hi = Math.min(hi, c.duration - minDur)
    } else {
      lo = Math.max(lo, minDur - c.duration)
      hi = Math.min(hi, timed ? (m.durationSec - c.offset) / c.speed - c.duration : Infinity)
    }
    for (const n of s.clips) {
      if (c.track !== n.track || c.id === n.id) continue
      if (edge === 'in' && end(n) <= c.start + EPS) lo = Math.max(lo, end(n) - c.start)
      if (edge === 'out' && n.start >= end(c) - EPS) hi = Math.min(hi, n.start - end(c))
    }
  }
  const dx = clamp(frame(delta, s.fps), Math.ceil(lo*s.fps-EPS)/s.fps, Math.floor(hi*s.fps+EPS)/s.fps)
  if (Math.abs(dx) < EPS || lo > hi + EPS) return s
  return place(s, cs.map(c => edge === 'in' ? sliceClip(c, dx, c.duration) : sliceClip(c, 0, c.duration + dx)))
}

export function splitSelection(s: Sequence, ids: string[], time: number): Edit {
  const t = frame(time, s.fps)
  const cue = s.subtitles.find(item => item.id === ids[0])
  if (cue) {
    if (s.subLocked) throw Error(blocked)
    const pair = splitSubtitleCue(cue, t)
    if (!pair) throw Error(ui("请将播放头移至字幕内部"))
    return { seq: { ...s, subtitles: s.subtitles.flatMap(a => a.id === cue.id ? pair : a) }, ids: [pair[1].id] }
  }
  const cs = (ids.length ? linked(s.clips, ids) : s.clips.filter(c => !s.tracks[c.track].locked))
    .filter(c => t - c.start >= 1/s.fps - EPS && end(c) - t >= 1/s.fps - EPS)
  if (!cs.length) throw Error(ui("请将播放头移到要分割的片段内部"))
  checkOpen(s, linked(s.clips,cs.map(c=>c.id)))
  const selected: Clip[] = []
  const newLinks = new Map<string, string>()
  const clips = s.clips.flatMap(c => {
    if (!cs.includes(c)) return [c]
    const [left, right] = splitClip(c, t - c.start)
    if (c.link && cs.filter(x => x.link === c.link).length > 1) {
      if (!newLinks.has(c.link)) newLinks.set(c.link, uid())
      right.link = newLinks.get(c.link)
    } else right.link = undefined
    selected.push(right)
    return [left, right]
  })
  return { seq: changeClips(s, clips), ids: selected.map(c => c.id) }
}

export type Bundle = { clips: Clip[]; cue?: SubtitleCue }
export function bundle(s: Sequence, ids: string[]): Bundle {
  return { clips: linked(s.clips, ids), cue: s.subtitles.find(c => ids[0] === c.id) }
}

// Compile the union once per affected lane. Prefix sums close only removed
// time; pre-existing gaps and offsets on every other lane stay untouched.
function rippleOffsets(ranges: [number, number][]) {
  const spans: { start:number; end:number; total:number }[] = []
  for (const [start,stop] of ranges.sort((a,b)=>a[0]-b[0])) {
    const last=spans.at(-1)
    if (last && start<=last.end) {
      last.total+=Math.max(0,stop-last.end)
      last.end=Math.max(last.end,stop)
    } else spans.push({start,end:stop,total:(last?.total??0)+stop-start})
  }
  return (start:number,stop:number) => {
    let lo=0,hi=spans.length
    while (lo<hi) {
      const mid=(lo+hi)>>>1
      if (spans[mid].end<=start+EPS) lo=mid+1
      else hi=mid
    }
    if (lo<spans.length && spans[lo].start<stop-EPS)
      throw Error(ui("所删区间与未选中的片段或字幕重叠，请先调整选择"))
    return spans[lo-1]?.total??0
  }
}

export function removeSelection(s: Sequence, ids: string[], ripple: boolean): Edit {
  const gone=linked(s.clips,ids)
  const removed=new Set([...ids,...gone.map(c=>c.id)])
  const cues=s.subtitles.filter(c=>removed.has(c.id))
  if (!gone.length&&!cues.length) return {seq:s,ids:[]}
  checkOpen(s,gone)
  if (cues.length&&s.subLocked) throw Error(blocked)

  let clips=gone.length?s.clips.filter(c=>!removed.has(c.id)):s.clips
  let subtitles=cues.length?s.subtitles.filter(c=>!removed.has(c.id)):s.subtitles
  if (ripple&&gone.length) {
    const shifts=s.tracks.map((_,i)=>rippleOffsets(gone.filter(c=>c.track===i).map(c=>[c.start,end(c)])))
    const links=new Map<string,number>()
    clips=clips.map(c=>{
      const dx=shifts[c.track](c.start,end(c))
      if (c.link) {
        if (Math.abs((links.get(c.link)??dx)-dx)>EPS) throw Error(ui("波纹删除会让已链接的音画错位，请先解除链接"))
        links.set(c.link,dx)
      }
      return dx?{...c,start:Math.max(0,c.start-dx)}:c
    })
  }
  if (ripple&&cues.length) {
    const offset=rippleOffsets(cues.map(c=>[c.startSec,c.endSec]))
    subtitles=subtitles.map(c=>{
      const dx=offset(c.startSec,c.endSec)
      return dx?{...c,startSec:Math.max(0,c.startSec-dx),endSec:c.endSec-dx}:c
    })
  }
  return {seq:{...s,clips,subtitles},ids:[]}
}

export function pasteBundle(s: Sequence, b: Bundle, at: number, media: Media[], duplicate = false): Edit {
  if (b.cue) {
    if (s.subLocked) throw Error(blocked)
    const startSec = duplicate ? b.cue.endSec : at
    const cue = { ...b.cue, id:newSubtitleId(), startSec, endSec: startSec+b.cue.endSec-b.cue.startSec }
    if(!Number.isFinite(startSec)||startSec<0||cue.endSec>86400) throw Error(ui("字幕超出时间范围"))
    if (s.subtitles.some(c => c.startSec < cue.endSec-EPS && cue.startSec < c.endSec-EPS)) throw Error(occupied)
    return { seq: { ...s, subtitles:[...s.subtitles, cue] }, ids:[cue.id] }
  }
  if (!b.clips.length) throw Error(ui("请先选中片段"))
  const first = Math.min(...b.clips.map(c => c.start))
  const offset = (duplicate ? Math.max(...b.clips.map(end)) : frame(at,s.fps)) - first
  const remap = new Map<string,string>()
  const clips = structuredClone(b.clips).map(c => {
    if (c.mediaId && !media.some(m => m.id === c.mediaId)) throw Error(ui("当前工程中没有原片段的素材"))
    if (c.link && !remap.has(c.link)) remap.set(c.link, uid())
    return { ...c, id:uid(), link:c.link ? remap.get(c.link) : undefined, start:Math.max(0,c.start+offset) }
  })
  return { seq:place(s,clips), ids:clips.map(c => c.id) }
}

export function separateAudio(s: Sequence, c: Clip, media: Media[]): Edit {
  checkOpen(s,[c])
  if (c.kind !== 'video' || !media.find(m => m.id === c.mediaId)?.hasAudio) throw Error(ui("没有可分离的原声"))
  if (c.link || c.muted) throw Error(ui("请先解除链接并启用视频原声"))
  const target = [0,1,2,3].filter(t => t !== c.track && !s.tracks[t].locked)
    .sort((a,b) => Math.abs(a-c.track)-Math.abs(b-c.track))
    .find(t => !s.clips.some(n => overlap({ ...c, track:t }, n)))
  if (target === undefined) throw Error(ui("没有空闲轨道，原声已保留"))
  const keys = Object.fromEntries(Object.entries(c.keys).filter(([k]) => k === 'volume' || k === 'pan'))
  const audio: Clip = { ...c, name:c.name+ui(" · 原声"), kind:'audio', id:uid(), track:target, effects:[], keys, clipBelow:false, fadeIn:0, fadeOut:0, transition:'fade' }
  return { seq:place(s, [{ ...c, muted:true }, audio]), ids:[audio.id] }
}

export function toggleLink(s: Sequence, ids: string[]): Edit {
  const cs = linked(s.clips,ids)
  if (!cs.length) throw Error(ui("请先选择片段"))
  checkOpen(s,cs)
  const unlink = cs.some(c => c.link)
  if (!unlink && cs.length < 2) throw Error(ui("按住 Shift 选择多个片段以建立链接"))
  const link = unlink ? undefined : uid()
  return { seq: changeClips(s,s.clips.map(c => cs.includes(c) ? { ...c, link } : c)), ids:cs.map(c => c.id) }
}

export function snapOffset(pivots: number[], targets: number[], threshold: number) {
  let best = threshold, delta = 0, line: number|undefined
  for (const p of pivots) for (const t of targets) {
    const d = t-p
    if (Math.abs(d) < best) { best = Math.abs(d); delta = d; line = t }
  }
  return { delta, line }
}


export function changeSpeed(s: Sequence,c: Clip,speed: number): Edit {
  if (!Number.isFinite(speed) || speed<.25 || speed>4) throw Error(ui("速度必须在 0.25× 到 4× 之间"))
  const cs = linked(s.clips,[c.id])
  checkOpen(s,cs)
  if (cs.some(n => n.kind !== 'audio' && n.kind !== 'video')) throw Error(ui("请先解除与静态图层的链接"))
  const clips = cs.map(n => {
    const ratio = n.speed / speed
    const keys = Object.fromEntries(Object.entries(n.keys).map(([p,ks]) => [p,ks.map(k => ({...k,t:k.t*ratio}))]))
    return { ...n, duration:n.duration*ratio, speed, keys, fadeIn:n.fadeIn*ratio, fadeOut:n.fadeOut*ratio, audioIn:n.audioIn*ratio, audioOut:n.audioOut*ratio }
  })
  return { seq:place(s,clips), ids:orderedIds(c.id,clips) }
}

export type Point = { path:string; key:Key }
export const sameKey = (a:Point,b:Point) => a.path===b.path && Math.abs(a.key.t-b.key.t)<EPS
export function keyEdit(c: Clip, points: Point[], add: Point[]) {
  const keys = { ...c.keys }
  for (const path of new Set([...points,...add].map(p=>p.path))) {
    const append = add.filter(p=>p.path===path)
    const keep = (keys[path] ?? []).filter(k=>![...points,...append].some(p=>sameKey(p,{path,key:k})))
    const next = [...keep,...append.map(p=>p.key)].sort((a,b)=>a.t-b.t)
    if (next.length) keys[path]=next
    else delete keys[path]
  }
  // Keep the last value if the last animated property key is deleted.
  for (const p of points) {
    if (!keys[p.path] && c.keys[p.path]?.length) c=preserve(c,p.path,p.key.t)
  }
  return { ...c, keys }
}
function preserve(c:Clip,path:string,t:number): Clip {
  const one=evaluate({...c,keys:{[path]:c.keys[path]}},t)
  return {...one,keys:c.keys}
}

export function pointAt(c: Clip,path:string,time:number):Point {
  const t=clamp(time,0,c.duration)
  const val=getValue(evaluate(c,t),path)
  if(typeof val!=='string' && typeof val!=='number') throw Error(ui("该属性无法插入关键帧"))
  return {path,key:{t,value:val,ease:path==='text.content'?'hold':'linear'}}
}
export function retime(points:Point[],delta:number,duration:number) {
  const dx=clamp(delta,-Math.min(...points.map(p=>p.key.t)),duration-Math.max(...points.map(p=>p.key.t)))
  return points.map(p=>({...p,key:{...p.key,t:Math.max(0,p.key.t+dx)}}))
}

export function moveCue(s:Sequence,cue:SubtitleCue,edge:string,dt:number) {
  if(s.subLocked) throw Error(blocked)
  const len=cue.endSec-cue.startSec
  if(!Number.isFinite(dt))throw Error(ui("字幕时间无效"))
  const startSec=edge==='out'? cue.startSec:clamp(cue.startSec+dt,0,edge==='in'?cue.endSec-1/s.fps:Infinity)
  const endSec=edge==='in'?cue.endSec:edge==='out'?Math.max(startSec+1/s.fps,cue.endSec+dt):startSec+len
  if (!Number.isFinite(endSec) || endSec>86400) throw Error(ui("字幕时长超出范围"))
  if(s.subtitles.some(c=>c.id!==cue.id && c.startSec<endSec-EPS && startSec<c.endSec-EPS))throw Error(occupied)
  return {...s,subtitles:s.subtitles.map(c=>c.id===cue.id?{...cue,startSec,endSec}:c)}
}

export function updateTrack(s:Sequence,index:number,patch:Partial<Track>):Sequence {
  const row = s.tracks[index]
  if(!row || !Number.isInteger(index)) throw Error(ui("轨道不存在"))
  const next = { ...row }
  if(patch.volume!==undefined) {
    if(!Number.isFinite(patch.volume))throw Error(ui("轨道音量无效"))
    next.volume = clamp(patch.volume,0,200)
  }
  if(patch.name!==undefined) next.name = patch.name.trim().slice(0,28) || row.name
  for(const k of ['locked','muted','solo','visible'] as const) {
    const value=patch[k]
    if(value!==undefined){
      if(typeof value!=='boolean')throw Error(ui("轨道开关无效"))
      next[k]=value
    }
  }
  return {...s,tracks:s.tracks.map((r,i)=>i===index?next:r)}
}

export function updateSubtitleTrack(s:Sequence,patch:Partial<Pick<Sequence,'subVisible'|'subLocked'>>):Sequence {
  return {...s,subVisible:patch.subVisible??s.subVisible,subLocked:patch.subLocked??s.subLocked}
}

export function updateCueText(s:Sequence,id:string,text:string):Sequence {
  if(s.subLocked) throw Error(blocked)
  if(!text.trim() || !s.subtitles.some(c=>c.id===id)) throw Error(ui("字幕内容或编号无效"))
  return {...s,subtitles:s.subtitles.map(c=>c.id===id?{...c,text}:c)}
}

export function fadeField(c:Clip,edge:'fadeIn'|'fadeOut'){
  return c.kind==='audio'?(edge==='fadeIn'?'audioIn':'audioOut'):edge
}

export function setFade(s:Sequence,c:Clip,edge:'fadeIn'|'fadeOut',length:number):Sequence {
  checkOpen(s,[c])
  if(!Number.isFinite(length)) throw Error(ui("淡入淡出时长无效"))
  return withClip(s,{...c,[fadeField(c,edge)]:clamp(length,0,c.duration)})
}

export function editKeys(s:Sequence,c:Clip,gone:Point[],add:Point[]):Sequence {
  checkOpen(s,[c])
  for(const {path,key:k} of add){
    const v=getValue(c,path)
    if(v===undefined||typeof v!==typeof k.value||!Number.isFinite(k.t)||k.t<0||k.t>c.duration+EPS
      ||(typeof k.value==='number'&&!Number.isFinite(k.value))) throw Error(ui("关键帧时间或属性无效"))
  }
  return withClip(s,keyEdit(c,gone,add))
}
