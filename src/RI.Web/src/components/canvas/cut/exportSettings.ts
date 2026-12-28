import { tr as ui } from '../../../utils/uiLanguage.ts'
import {durationOf,clamp,type Media,type Sequence} from './types.ts'
import {audioGains} from './automation.ts'

export const profiles={
  mp4:{title:'MP4',codecs:['h264','hevc'],sound:'AAC'},
  mkv:{title:'MKV',codecs:['h264','hevc'],sound:'AAC'},
  mov:{title:'QuickTime MOV',codecs:['prores422','prores4444','h264','hevc'],sound:'PCM 24 bit'},
  webm:{title:'WebM',codecs:['vp9'],sound:'Opus'},
  gif:{title:'GIF 动图',codecs:['gif'],sound:''},
  png:{title:'PNG 序列',codecs:['png'],sound:''},
  wav:{title:'WAV',codecs:[],sound:'PCM 24 bit'},
  mp3:{title:'MP3',codecs:[],sound:'MP3'},
  flac:{title:'FLAC',codecs:[],sound:'FLAC 24 bit'},
  m4a:{title:'M4A',codecs:[],sound:'AAC'},
  aac:{title:'AAC',codecs:[],sound:'AAC'},
  aiff:{title:'AIFF',codecs:[],sound:'PCM 24 bit'},
  opus:{title:'Opus',codecs:[],sound:'Opus'},
  ogg:{title:'OGG',codecs:[],sound:'Vorbis'}
} as const
export const videoCodecs={h264:'H.264 / AVC',hevc:'H.265 / HEVC',prores422:'ProRes 422 HQ',prores4444:'ProRes 4444 · Alpha',vp9:'VP9',gif:'GIF · 自适应调色板',png:'PNG · 透明背景'}
export type OutputFormat=keyof typeof profiles
export type VideoCodec=keyof typeof videoCodecs
export type CutRange={start:number;end:number}
export type ExportSettings={onlyClipIds?:string[];format:OutputFormat;codec:VideoCodec|'';range:CutRange;scale:number;fps:number;quality:number;sampleRate:number;channels:number;bitrate:number;mute:boolean}
export const isAudio=(f:OutputFormat)=>profiles[f].codecs.length===0
export function defaults(seq:Sequence,format:OutputFormat):ExportSettings{
  return {format,codec:profiles[format].codecs[0]??'',range:{start:0,end:durationOf(seq)},fps:format==='gif'?Math.min(15,seq.fps):seq.fps,quality:18,
    scale:format==='gif'?Math.min(1,720/Math.max(seq.width,seq.height)):1,sampleRate:48000,channels:2,bitrate:192,mute:!profiles[format].sound}
}
export function selectedRange(seq:Sequence,ids:string[]):CutRange|undefined{
  const selected=new Set(ids)
  const times=[...seq.clips.filter(c=>selected.has(c.id)).map(c=>[c.start,c.start+c.duration]),
    ...seq.subtitles.filter(c=>selected.has(c.id)).map(c=>[c.startSec,c.endSec])]
  return times.length?{start:Math.min(...times.map(row=>row[0])),end:Math.max(...times.map(row=>row[1]))}:undefined
}
export function exportPlan(seq:Sequence,o:ExportSettings){
  if(!Object.hasOwn(profiles,o.format))throw Error(ui("导出格式无效"))
  const fmt=profiles[o.format],audioOnly=isAudio(o.format)
  if(audioOnly?o.codec!==''||o.mute:!(fmt.codecs as readonly string[]).includes(o.codec))throw Error(ui("编码与导出格式不匹配"))
  const pcm=fmt.sound.includes('PCM')||fmt.sound.includes('FLAC')
  if(![1,2].includes(o.channels)||![44100,48000,...(pcm?[96000]:[])].includes(o.sampleRate)||
     fmt.sound==='Opus'&&o.sampleRate!==48000||![64,96,128,160,192,256,320].includes(o.bitrate)||
     !Number.isInteger(o.quality)||o.quality<8||o.quality>40)throw Error(ui("编码设置不兼容"))
  const start=clamp(o.range.start,0,durationOf(seq)),end=clamp(o.range.end,0,durationOf(seq))
  if(!Number.isFinite(start+end)||end<=start)throw Error(ui("导出范围没有有效片段"))
  const fps=audioOnly?seq.fps:o.fps
  if(!(fps>=1&&fps<=240&&o.scale>0&&o.scale<=8))throw Error(ui("请检查帧率与分辨率"))
  const frames=Math.ceil((end-start)*fps-1e-6)
  if(!frames)throw Error(ui("导出范围短于一帧"))
  const width=Math.max(2,2*Math.round(seq.width*o.scale/2))
  const height=Math.max(2,2*Math.round(seq.height*o.scale/2))
  if(width>8192||height>8192)throw Error(ui("输出宽高不能超过 8192"))
  const alpha=o.codec==='prores4444'||o.codec==='png'
  return {width,height,fps,start,end,frames,audioOnly,alpha}
}

// Selected range is a window on the sequence, not a destructive trim or a solo operation.
export function audioPlan(seq:Sequence,media:Media[],range:CutRange={start:0,end:durationOf(seq)},fps=seq.fps){
  return seq.clips.flatMap(c=>{
    const m=media.find(m=>m.id===c.mediaId)
    const begin=Math.max(range.start,c.start),end=Math.min(range.end,c.start+c.duration)
    if(!m?.hasAudio||!['video','audio'].includes(c.kind)||c.muted||end<=begin)return []
    const left:number[]=[],right:number[]=[]
    const skip=begin-c.start
    const steps=c.audioIn||c.audioOut||c.keys.volume?.length||c.keys.pan?.length?Math.ceil((end-begin)*fps):0
    for(let i=0;i<=steps;i++){
      const [l,r]=audioGains(c,seq,skip+Math.min(i/fps,end-begin))
      left.push(l);right.push(r)
    }
    return left.some(Boolean)||right.some(Boolean)?[{path:m.path,startSec:begin-range.start,offsetSec:c.offset+skip*c.speed,durationSec:end-begin,speed:c.speed,left,right}]:[]
  })
}
