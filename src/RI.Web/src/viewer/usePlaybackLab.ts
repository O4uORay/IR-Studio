import {useEffect,useRef,useState,type RefObject} from 'react'
import {invoke} from '../bridge'
import {tr as ui} from '../utils/uiLanguage'
import {parseSubtitleText,type SubtitleCue} from '../utils/subtitleParser'
import type {useExternalSubtitle} from '../components/canvas/VideoPlayerPopovers'
import {readRule,storeRule,watchPhase,type WatchRule} from './watchRules'
export type Track={kind:'subtitle'|'audio';index:number;title:string;codec:string;language:string;channels:number;preferred:boolean}
export type MediaInfo={sidecars:string[];media:{tracks?:Track[];chapters?:{start:number;title:string}[];probedBy:string;fps?:number;videoCodec?:string}}
export type SubStyle={weight:number;font:string;color:string;outline:number;lift:number;box:number;fontSize:number}
const styleKey='ir.viewer.subtitles.look'
export const defaultStyle:SubStyle={weight:500,font:'Source Han Sans VF',color:'#ffffff',outline:1,lift:3,box:45,fontSize:22}
export const isTimedText=(t:Track)=>/^(ass|ssa|webvtt|srt|subrip|mov_text|text|ttml)$/i.test(t.codec)
const streams=<T,>(action:string,args:Record<string,unknown>={})=>invoke<T>('viewerStreams',{action,...args})
type Options={
 path:string;video:RefObject<HTMLVideoElement|null>;active:boolean;nonce:number;volume:number;muted:boolean
 subtitle:ReturnType<typeof useExternalSubtitle>;notify:(s:string)=>void;reload:()=>void
}
export function usePlaybackLab({path,video,active,nonce,volume,muted,subtitle,notify,reload}:Options){
 const [info,update]=useState<MediaInfo>()
 const [selected,select]=useState('original'),[caption,choose]=useState('auto')
 const [second,dual]=useState<{cues:SubtitleCue[];name:string}>()
 const [job,working]=useState(''),[error,warn]=useState('')
 const [source,setSource]=useState<{url:string;styled:boolean}>()
 const [audioUrl,sound]=useState('')
 const [rule,change]=useState(()=>readRule(path))
 const [style,appearance]=useState<SubStyle>(()=>{try{return {...defaultStyle,...JSON.parse(localStorage.getItem(styleKey)||'{}')}}catch{return defaultStyle}})
 const [from,setFrom]=useState(0),[to,setTo]=useState(0)
 const live=useRef(true),handling=useRef(false),intro=useRef(false),outro=useRef(false)
 const position=useRef<number|undefined>(undefined),mirror=useRef<HTMLAudioElement|null>(null)
 const requested=useRef(false)
 const tracks=info?.media.tracks??[]
 const audio=tracks.filter(s=>s.kind==='audio')
 const captions=tracks.filter(s=>s.kind==='subtitle')
 const updateStyle=(patch:Partial<SubStyle>)=>{
   const next={...style,...patch};appearance(next)
   try{localStorage.setItem(styleKey,JSON.stringify(next))}catch{}
 }
 function patch(values:Partial<WatchRule>){
   const next={...rule,...values}
   change(next);storeRule(path,next)
 }
 async function perform(name:string,fn:()=>Promise<void>){
   if(handling.current)return
   handling.current=true;working(name);warn('')
   try{await fn()}catch(e){if(live.current)warn(String(e))}
   finally{if(live.current)working('');handling.current=false}
 }
 function cancel(){void streams('cancel').catch(()=>{})}
 useEffect(()=>{
  if(!active)return
  live.current=true
  let current=true
  // Only inspect streams after initial navigation. Decoding must not wait for FFprobe.
  const timer=setTimeout(()=>void streams<MediaInfo>('describe').then(r=>{if(current)update(r)}).catch(()=>{}),250)
  return ()=>{current=false;live.current=false;clearTimeout(timer)}
 },[path,active])
 const pickAudio=async(value:string,save=true)=>{
   if(value==='original'){
     sound('');select(value);if(save)patch({audio:undefined});return
   }
   const track=audio.find(s=>String(s.index)===value)
   if(!track)return
   const url=await streams<string>('audio',{index:track.index})
   if(!live.current)return
   sound(url);select(value)
   if(save)patch({audio:track.language+'|'+audio.indexOf(track)})
 }
 async function pickSub(value:string,secondary=false,save=true){
   if(value==='none'){
     if(secondary)dual(undefined)
     else{subtitle.clear();choose(value);if(save)patch({subtitle:'none'})}
     return
   }
   let text:string,name:string,preference:string|undefined
   if(value.startsWith('side:')){
     name=value.slice(5);text=await streams<string>('sidecar',{name})
   }else{
     const track=captions.find(s=>String(s.index)===value)
     if(!track||!isTimedText(track))throw Error(ui('该字幕轨需要图像字幕解码'))
     text=await streams<string>('subtitle',{index:track.index})
     name=(track.title||track.language||'Track')+' '+track.index+'.ass'
     preference=track.language+'|'+captions.indexOf(track)
   }
   if(!live.current)return
   if(secondary){
     const cues=parseSubtitleText(text,name)
     if(!cues.length)throw Error(ui('没有找到有效的字幕'))
     dual({cues,name:value})
   }else{
     if(!subtitle.useTrack(text,name))throw Error(ui('没有找到有效的字幕'))
     choose(value);if(save)patch({subtitle:preference})
   }
 }
 useEffect(()=>{
   if(!info||requested.current)return
   requested.current=true
   const locate=(items:Track[],stored:string)=>{
     const [lang,number]=stored.split('|')
     const track=items[Number(number)]
     return track?.language===lang?track:items.find(t=>lang&&t.language===lang)
   }
   const audioMatch=rule.audio&&locate(audio,rule.audio)
   const textMatch=rule.subtitle&&rule.subtitle!=='none'&&locate(captions,rule.subtitle)
   void perform('tracks',async()=>{
    if(rule.subtitle==='none')await pickSub('none',false,false)
    else if(textMatch)await pickSub(String(textMatch.index),false,false)
    if(audioMatch&&live.current)await pickAudio(String(audioMatch.index),false)
   })
 },[info])
 // The original video is the clock. The alternate track is audible only while
 // it owns playback. Never let a retired decoder continue after an asset switch.
 useEffect(()=>{
  if(!active||!audioUrl)return
  const v=video.current
  if(!v)return
  const alt=new Audio()
  alt.crossOrigin='anonymous'
  alt.src=audioUrl;alt.volume=volume;alt.muted=muted
  mirror.current=alt
  const sync=()=>{
   if(!alt.readyState||!Number.isFinite(alt.duration))return
   if(Math.abs(alt.currentTime-v.currentTime)>.16)alt.currentTime=Math.min(alt.duration,v.currentTime)
   alt.playbackRate=v.playbackRate
   if(v.paused||v.ended||v.seeking||v.readyState<2){alt.pause();return}
   if(alt.paused&&v.currentTime<alt.duration)void alt.play().catch(()=>{})
  }
  const pause=()=>alt.pause()
  const failed=()=>{if(live.current){warn(ui('音轨无法播放，已恢复原声'));sound('');select('original')}}
  alt.addEventListener('error',failed)
  alt.addEventListener('canplay',sync)
  const events=['play','playing','pause','ended','seeking','seeked','timeupdate','ratechange']
  events.forEach(n=>v.addEventListener(n,sync))
  v.addEventListener('waiting',pause)
  v.muted=true;sync()
  return ()=>{
    events.forEach(n=>v.removeEventListener(n,sync));v.removeEventListener('waiting',pause)
    alt.removeEventListener('error',failed);alt.removeEventListener('canplay',sync)
    alt.pause();alt.removeAttribute('src');alt.load();mirror.current=null
  }
 },[audioUrl,active,video,nonce])
 useEffect(()=>{if(mirror.current){mirror.current.volume=volume;mirror.current.muted=muted}},[muted,volume,audioUrl])
 const changeStream=(url?:string,styled=false)=>{
   position.current=video.current?.currentTime||0
   setSource(url?{url,styled}:undefined)
   reload()
 }
 async function convert(styled:boolean){
   const url=await streams<string>(styled?'styled':'compatible',styled?{text:subtitle.sourceText,offset:subtitle.offsetSec}:{})
   if(live.current)changeStream(url,styled)
 }
 const restore=(v:HTMLVideoElement)=>{
   if(position.current!==undefined&&Number.isFinite(v.duration)){
      v.currentTime=Math.min(position.current,v.duration);position.current=undefined
   }
 }
 const processTime=(v:HTMLVideoElement,next:()=>void,canNext:boolean)=>{
   const phase=watchPhase(v.currentTime,v.duration,rule)
   if(!rule.skip||v.paused||v.seeking)return
   if(!intro.current&&phase==='intro'){intro.current=true;v.currentTime=rule.intro;notify(ui('已跳过片头'))}
   if(!outro.current&&phase==='outro'&&canNext){outro.current=true;next()}
 }
 const frame=async()=>{
   const v=video.current
   if(!v?.videoWidth||v.readyState<2)throw Error(ui('请等待画面加载完成'))
   v.pause()
   const canvas=document.createElement('canvas')
   canvas.width=v.videoWidth;canvas.height=v.videoHeight
   try{
    canvas.getContext('2d')!.drawImage(v,0,0)
    await invoke('cutFramePrism',{name:'Frame-'+Math.round(v.currentTime*1000)+'.png',base64:canvas.toDataURL('image/png').split(',')[1]})
   }finally{canvas.width=canvas.height=0}
 }
 const segment=async(cut:boolean)=>{
   const v=video.current
   if(!v||!Number.isFinite(from+to)||from<0||to<=from||to>v.duration+.05)throw Error(ui('请检查片段范围'))
   v.pause()
   if(cut)await invoke('cutFromViewer',{path,start:from,end:to})
   else if(await streams('trim',{start:from,end:to,index:selected==='original'?-1:Number(selected)}))notify(ui('已保存'))
 }
 return {info,tracks,audio,mirror,captions,selected,caption,second,job,error,source,alternate:!!audioUrl,rule,style,from,to,setFrom,setTo,
   patch,updateStyle,pickAudio,pickSub,cancel,perform,convert,restore,changeStream,processTime,frame,segment}
}
