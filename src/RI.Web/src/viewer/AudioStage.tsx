import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react'
import {AudioQueue} from './AudioQueue'
import {ChevronLeft,Disc3,History,ImagePlus,ListMusic,Maximize2,Minimize2,Mic2,Pause,Play,Repeat,Repeat1,Shuffle,SkipBack,SkipForward,Trash2,Volume2,VolumeX} from 'lucide-react'
import {invoke,onViewerEvent,pickCoverImage} from '../bridge'
import {VinylDisc} from '../components/canvas/VinylDisc'
import {VinylMusicStage} from '../components/canvas/VinylMusicStage'
import {LyricsButton,useIslandTransport,useMusicDesktop} from '../music/MusicDesktop'
import {setIsland} from '../widgets/island/islandMusic'
import {useInterfaceLanguage} from '../utils/uiLanguage'
import {formatDuration} from '../utils/colorAndMedia'
import {parseBilingualLyrics,findActiveLyricIndex} from '../utils/lyricsParser'
import {MEDIA_PLAYER_STORAGE_KEY,normalizeMediaPlayerSettings,cycleAudioPlayMode} from '../utils/mediaPlayerSettings'
import {emptyQueue,intoQueue,nextInQueue,reconcile,same} from './queue'
import type {ViewerInitPayload} from '../components/StandaloneViewerApp'
import type {AssetDetail} from '../types'
import type {AudioMetaEntry} from '../utils/audioLibraryAggregation'
import './audio.css'

type Props={initial:ViewerInitPayload;items:AssetDetail[];url:string;theme:'dark'|'light';audio:RefObject<HTMLAudioElement|null>
 navigate:(delta:number)=>void;jump:(path:string)=>void;notify:(msg:string)=>void}
type Info=AudioMetaEntry&{cover?:string;lyrics?:string}
const key='ir.quick.audio.v1'
function read<T>(name:string,empty:T):T{try{return JSON.parse(localStorage.getItem(name)??'null')??empty}catch{return empty}}
function write(name:string,data:unknown){try{localStorage.setItem(name,JSON.stringify(data))}catch{}}
let queue=emptyQueue(),mini=false,showDeck=false
if(typeof window!=='undefined')window.addEventListener('ir-release-viewer',()=>{queue=emptyQueue();mini=false;showDeck=false})
const clock=()=>{
 let value=0
 const listeners=new Set<()=>void>()
 return {subscribe:(f:()=>void)=>{listeners.add(f);return ()=>{listeners.delete(f)}},getCurrentTime:()=>value,
  tick:(s:number)=>{value=s;listeners.forEach(f=>f())}}
}
export function AudioStage({initial,items,url,theme,audio,navigate,jump,notify}:Props){
 const {asset}=initial
 const lang=useInterfaceLanguage(),en=lang==='en',t=(z:string,e:string)=>en?e:z
 const [prefs,setPrefs]=useState(()=>normalizeMediaPlayerSettings(read(key,read(MEDIA_PLAYER_STORAGE_KEY,{}))))
 const {volume,muted,playMode}=prefs
 const [position,tick]=useState(0),[duration,length]=useState(0),[playing,play]=useState(false)
 const [info,meta]=useState<Info>({})
 const [list,set]=useState(queue)
 const [small,compact]=useState(mini),[deck,expand]=useState(showDeck)
 const [panel,open]=useState<'queue'|'history'|'lyrics'>()
 const [customCover,picture]=useState(()=>initial.customCoverUrl??read<Record<string,string>>(key+'.covers',{})[asset.path])
 const [history,record]=useState<string[]>(()=>{
   const stored=read<unknown>(key+'.history',[])
   return Array.isArray(stored)?stored.filter((x):x is string=>typeof x==='string').slice(0,120):[]
 })
 const [duck,soften]=useState(false)
 const [invalid,failed]=useState(false)
 const [owned,own]=useState(true)
 const [clockRef]=useState(clock)
 const [search,query]=useState('')
 const activeRow=useRef<HTMLButtonElement>(null)
 const title=info.title||asset.name.replace(/\.[^.]+$/,'')
 const artist=info.artist||t('本地音乐','Local audio')
 const cover=customCover||info.cover||(info.hasArtwork?asset.thumbUrl:undefined)
 const lyrics=useMemo(()=>parseBilingualLyrics(info.lyrics??''),[info.lyrics])
 const row=lyrics.timed?findActiveLyricIndex(lyrics.lines,position):-1
 const modeName=playMode==='single'?t('单曲循环','Repeat one'):playMode==='shuffle'?t('随机播放','Shuffle'):t('顺序循环','Repeat all')
 const modeIcon=playMode==='single'?<Repeat1/>:playMode==='shuffle'?<Shuffle/>:<Repeat/>
 const update=(p:Partial<typeof prefs>)=>setPrefs(prev=>({...prev,...p}))
 const change=useCallback((next:typeof queue)=>{queue=next;set(next)},[])
 function revealDeck(value:boolean){
   showDeck=value;expand(value);open(undefined)
   if(value)void invoke('viewerEnsureWidth',{minWidth:1050}).catch(()=>{})
 }
 const select=useCallback((path:string)=>{
   if(same(path,asset.path)){
     const el=audio.current;if(el){el.currentTime=0;void el.play().catch(()=>{})}
   }else jump(path)
 },[asset.path,audio,jump])
 function step(delta:number){
   if(!initial.external){navigate(delta);return}
   const next=nextInQueue(queue,asset.path,playMode,delta)
   if(next)select(next.path)
 }
 const seek=(sec:number)=>{const el=audio.current;if(el&&Number.isFinite(el.duration))el.currentTime=Math.max(0,Math.min(el.duration,sec))}
 const volumeTo=(v:number)=>update({volume:Math.max(0,Math.min(1,v)),muted:false})
 function command(name:string,value=0){
  const el=audio.current
  if(!el)return
  switch(name){
   case 'play':case 'toggle':if(name==='play'||el.paused)void el.play().catch(()=>failed(true));else el.pause();break
   case 'pause':case 'stop':el.pause();if(name==='stop')el.currentTime=0;break
   case 'next':step(1);break
   case 'prev':step(-1);break
   case 'mode':update({playMode:cycleAudioPlayMode(playMode)});break
   case 'volume':volumeTo(value);break
   case 'mute':update({muted:!muted});break
   case 'seek':seek(value*duration);break
   case 'stage':void invoke('stageFocus');break
  }
 }
 const instant=useRef(command);instant.current=command
 useMusicDesktop(audio,asset.id,title,artist,info.lyrics??'',()=>revealDeck(true),()=>open('lyrics'))
 useIslandTransport({key:asset.path,title,artist,cover,duration,volume,muted,mode:playMode,playing,remote:false,command},audio)
 useLayoutEffect(()=>{
  change(reconcile(queue,asset,items,initial.audioAction??'play'))
 },[asset,items,initial.audioAction])
 useEffect(()=>{
  let alive=true
  const aliveOnly=(r:{active:boolean;duck:boolean})=>{if(alive)setIsland(r.active,r.duck)}
  void invoke<Info>('audioInfo').then(value=>{if(alive)meta(value)}).catch(()=>{})
  void invoke<{active:boolean;duck:boolean}>('stageStatus',{acquire:true}).then(aliveOnly).catch(()=>{})
  const off=onViewerEvent((action,value)=>{
    if(action==='islandState')aliveOnly(value as {active:boolean;duck:boolean})
    if(action==='audioDuck')soften(!!(value as {duck:boolean}).duck)
    if(action==='audioRelease'){own(false);play(false);setIsland(false);instant.current('pause')}
    if(action==='audioTransport'){
      const {command,value:level}=value as {command:string;value?:number}
      if(command==='lyrics')void invoke('musicDesktop',{action:'toggle'})
      else instant.current(command,level)
    }
    if(action==='audioQueue'){
      const incoming=value as ViewerInitPayload
      change(intoQueue(queue,incoming.asset,asset.path,incoming.audioAction==='next'))
      open('queue')
    }
  })
  const control=(e:Event)=>instant.current((e as CustomEvent<string>).detail)
  window.addEventListener('ir-stage-key',control)
  return ()=>{alive=false;off();setIsland(false);window.removeEventListener('ir-stage-key',control)}
 },[asset])
 useEffect(()=>{
   const el=audio.current
   if(!el)return
   const advance=()=>instant.current('next')
   el.addEventListener('ended',advance)
   el.src=url
   void el.play().catch((e:Error)=>{if(e.name!=='AbortError')failed(true)})
   return ()=>{el.removeEventListener('ended',advance);el.pause();el.removeAttribute('src');el.load()}
 },[url])
 useEffect(()=>{
   const el=audio.current
   if(!el)return
   el.muted=muted;el.volume=volume*(duck?.33:1);el.loop=playMode==='single'
   write(key,prefs)
 },[volume,muted,playMode,duck])
 useEffect(()=>{
   if(!owned)return
   void invoke('stagePlayback',{playing,title,artist,album:info.album??'',state:playing?'playing':'paused'}).catch(()=>{})
 },[playing,title,artist,info.album,owned])
 useEffect(()=>{
  if(!playing||!initial.external)return
  const h=[asset.path,...history.filter(s=>!same(s,asset.path))].slice(0,120)
  write(key+'.history',h);record(h)
 },[asset.path,playing])
 useEffect(()=>{if(panel==='lyrics')activeRow.current?.scrollIntoView({block:'center',behavior:'smooth'})},[row,panel])
 const setMini=async()=>{
   if(small)open(undefined)
   mini=await invoke<boolean>('stageMini',{mini:!small});compact(mini);open(undefined)
 }
 const chooseCover=async()=>{
  const picked=await pickCoverImage().catch(()=>null)
  if(!picked)return
  picture(picked.url)
  const next={...read<Record<string,string>>(key+'.covers',{}),[asset.path]:picked.url}
  write(key+'.covers',Object.fromEntries(Object.entries(next).slice(-100)))
 }
 const timed=lyrics.lines[row]
 const fileInfo=asset.extension.replace('.','').toUpperCase()
 const last=useMemo(()=>panel==='history'?history.filter(s=>s.toLowerCase().includes(search.toLowerCase())):[],[panel,history,search])
 const entry=useMemo(()=>({...asset,id:asset.id>0?asset.id:-1}),[asset])
 const deckItems=useMemo(()=>!deck?[]:list.items.map((song,i)=>same(song.path,asset.path)?entry:{...song,id:-i-2} as AssetDetail),[deck,list,entry,asset])
 return <>
  <audio ref={audio} data-quick-track={asset.name} hidden crossOrigin="anonymous" preload="metadata"
    onLoadedMetadata={e=>{length(e.currentTarget.duration||0);failed(false)}} onPlay={e=>{
      if(e.currentTarget.paused)return
      void invoke('stageStatus',{acquire:true}).catch(()=>{})
      own(true);play(true)
    }} onPause={()=>play(false)}
    onTimeUpdate={e=>{tick(e.currentTarget.currentTime);clockRef.tick(e.currentTarget.currentTime)}} onError={()=>failed(true)}/>
  <div className="ir-stage" data-music-stage data-mini={small} onDoubleClick={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
   <div className="ir-stage-head">
    {!small&&<><span>{fileInfo}</span><button data-choose-cover title={t('更换封面','Change cover')} onClick={()=>void chooseCover()}><ImagePlus/></button>
     <button data-stage-deck title={t('黑胶播放台','Turntable')} onClick={()=>revealDeck(true)}><Disc3/></button></>}
    <button data-stage-mini title={small?t('展开','Expand'):t('迷你模式','Mini player')} onClick={()=>void setMini()}>{small?<Maximize2/>:<Minimize2/>}</button>
   </div>
   <div className="ir-stage-hero" onDoubleClick={()=>{if(!small)revealDeck(true)}}>
    <div className="ir-stage-record">
      <VinylDisc src={cover} playing={playing} alt={title} size="inspector"/>
    </div>
    <div className="ir-stage-meta"><strong title={title}>{title}</strong><span>{artist}{info.album?'  ·  '+info.album:''}</span></div>
    {!small&&<button className="ir-stage-line" title={t('歌词','Lyrics')} onClick={()=>open('lyrics')}>
      <span>{invalid?t('无法解码这首音频','This file could not be decoded'):timed?.text||lyrics.lines[0]?.text||t('暂无本地歌词','No local lyrics')}</span>
      {timed?.translation&&<small>{timed.translation}</small>}
    </button>}
   </div>
   <div className="ir-stage-progress">
    <span>{formatDuration(position)}</span>
    <input type="range" min={0} step={.05} max={duration||1} aria-label={t('播放进度','Playback position')} value={position} onChange={e=>seek(+e.target.value)}/>
    <span>{formatDuration(duration)}</span>
   </div>
   <div className="ir-stage-controls">
    <button title={modeName} data-stage-mode={playMode} onClick={()=>command('mode')}>{modeIcon}</button>
    <button title={t('上一首','Previous')} onClick={()=>step(-1)}><SkipBack/></button>
    <button className="ir-stage-play" data-audio-playing={playing} title={playing?t('暂停','Pause'):t('播放','Play')} onClick={()=>command('toggle')}>{playing?<Pause/>:<Play/>}</button>
    <button title={t('下一首','Next')} data-stage-next onClick={()=>step(1)}><SkipForward/></button>
    {initial.external?<button title={t('播放队列','Queue')} data-stage-queue onClick={()=>{if(small)void setMini().then(()=>open('queue'));else open('queue')}}><ListMusic/></button>:<button onClick={()=>open('lyrics')}><Mic2/></button>}
   </div>
   {!small&&<div className="ir-stage-extra">
    <LyricsButton mini/>
    <button title={t('歌词','Lyrics')} onClick={()=>open('lyrics')}><Mic2/></button>
    <button onClick={()=>command('mute')} title={muted?t('取消静音','Unmute'):t('静音','Mute')}>{muted?<VolumeX/>:<Volume2/>}</button>
    <input aria-label={t('音量','Volume')} type="range" min={0} max={1} value={volume} step={.01} onChange={e=>volumeTo(+e.target.value)}/>
    <button title={t('播放历史','History')} data-music-history onClick={()=>open('history')}><History/></button>
   </div>}
   {panel&&<div className="ir-stage-drawer" data-stage-panel={panel}>
    <header><button aria-label={t('返回','Back')} onClick={()=>open(undefined)}><ChevronLeft/></button>
     <strong>{panel==='lyrics'?t('歌词','Lyrics'):panel==='history'?t('播放历史','History'):t('播放队列','Queue')}</strong>
     {panel!=='lyrics'&&<button onClick={()=>{
       if(panel==='history'){record([]);write(key+'.history',[])}
       else change({...queue,custom:true,items:[asset]})
     }}>{t('清空','Clear')}</button>}
    </header>
    {panel!=='lyrics'&&<input type="search" value={search} onChange={e=>query(e.target.value)} placeholder={t('筛选歌曲','Filter tracks')}/>}
    {panel==='queue'?<AudioQueue queue={list} current={asset.path} search={search} select={select} change={change}/>:<div className="ir-stage-list">
     {panel==='lyrics'?lyrics.lines.length?lyrics.lines.map((line,i)=><button key={i} className="ir-lyric-line" ref={i===row?activeRow:undefined}
       data-current={i===row} onClick={()=>lyrics.timed&&seek(line.timeSec)}><strong>{line.text}</strong>{line.translation&&<span>{line.translation}</span>}</button>):
       <p>{t('将同名 .lrc 放在音频旁边，或使用内嵌歌词。','Place a matching .lrc beside the file or use embedded lyrics.')}</p>:
      panel==='history'?last.map(path=><div key={path}><button onClick={()=>select(path)}>{path.split(/[\\/]/).at(-1)}</button>
        <button title={t('删除记录','Remove entry')} onClick={()=>{const next=history.filter(p=>p!==path);record(next);write(key+'.history',next)}}><Trash2/></button></div>):
      null}
    </div>}
    {panel==='queue'&&<button onClick={()=>change(reconcile(emptyQueue(),asset,items,'replace'))}>{t('恢复同目录顺序','Restore folder order')}</button>}
   </div>}
  </div>
  {deck&&<VinylMusicStage open={deck} library={()=>items} onWindowClose={()=>void invoke('windowClose')} track={entry}
    playing={playing} duration={duration} volume={volume} muted={muted} playMode={playMode} playlist={deckItems}
    audioCovers={cover?{[entry.id]:cover}:{}} audioMetadata={{[entry.id]:info}}
    lyrics={{assetId:entry.id,status:info.lyrics?'local':'notFound',text:info.lyrics||''}}
    onMatchLyrics={()=>notify(t('此播放台仅使用本地歌词','This stage uses local lyrics only'))} onToast={notify}
    audioTime={clockRef} theme={theme} onClose={()=>revealDeck(false)} onTogglePlay={()=>command('toggle')}
    onPrev={()=>step(-1)} onNext={()=>step(1)} onSeekTo={seek} onSeekRatio={v=>seek(v*duration)}
    onSetVolume={volumeTo} onToggleMute={()=>command('mute')} onCyclePlayMode={()=>command('mode')}
    onPlayTrack={a=>{if('path' in a)select(a.path)}}/>}
 </>
}
