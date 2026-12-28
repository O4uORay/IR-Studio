import {memo,useMemo} from 'react'
import type {Clip,Media,Sequence} from './types.ts'
import {envelope,projectWaveform,wavePath,waveWindow} from './waveformData.ts'

type Props={m:Media;c:Clip;seq:Sequence;w:number;px:number;scroll:number;view:number;detail?:boolean}

export default memo(function Waveform({m,c,seq,w,px,scroll,view,detail=false}:Props){
  const {from,to}=waveWindow(c.start*px,w,scroll,view)
  const density=Math.min(2,window.devicePixelRatio||1)
  const source=useMemo(()=>envelope(m.peaks,m.durationSec,c.offset,c.speed,c.duration,w,from,to,density),
    [m.peaks,m.durationSec,c.offset,c.speed,c.duration,w,from,to,density])
  const channels=useMemo(()=>source?projectWaveform(source,c,seq):[],[source,c,seq])
  if(!source)return null
  const track=seq.tracks[c.track]
  const silent=c.muted||track.muted||(!track.solo&&seq.tracks.some(t=>t.solo))
  return <div className={'ict-wave'+(detail?' detail':'')+(silent?' silent':'')} data-channels={channels.length} aria-hidden>
    {channels.map((values,i)=><svg key={i} viewBox={'0 0 '+values.length+' 1000'} preserveAspectRatio="none"
      data-wave-channel={channels.length===1?'mono':i===0?'left':'right'}
      style={{marginLeft:from,width:to-from}}>
      <path d={wavePath(values)} fill="currentColor"/>
    </svg>)}
  </div>
})
