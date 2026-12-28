import {audioGains} from './automation.ts'
import {clamp,type Clip,type Media,type Sequence,type WaveBins} from './types.ts'

type Packet={channels:1|2;secondsPerBin:number;data:string}
export function readWaveform(packet:Packet|number[]):WaveBins|number[]{
  if(Array.isArray(packet))return packet
  const raw=atob(packet.data)
  const data=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)data[i]=raw.charCodeAt(i)
  return {channels:packet.channels,secondsPerBin:packet.secondsPerBin,data}
}

// Limit work and SVG coordinates to the viewport plus one tile on each side.
// A two-hour file at frame-level zoom need not become a multi-million-point SVG.
export function waveWindow(start:number,width:number,scroll:number,view:number){
  const tile=512
  const from=Math.max(0,Math.floor((scroll-start)/tile)*tile-tile)
  const to=Math.min(width,Math.ceil((scroll+view-start)/tile)*tile+tile)
  return {from,to}
}
export type Envelope={channels:Float32Array[];start:number;step:number}
const linear=(n:number)=>n*n/65025

// Source data is independent of the editor's gain. Reuse these samples while
// the user drags dB, moves a key or changes the track fader.
export function envelope(peaks:Media['peaks'],durationSec:number,offset:number,speed:number,
  duration:number,width:number,from:number,to:number,density=1):Envelope|undefined{
  if(!peaks||durationSec<=0||width<=0||to<=from||duration<=0||speed<=0)return
  const bins=Array.isArray(peaks)?peaks.length:peaks.data.length/(2*peaks.channels)
  if(!bins)return
  const binTime=Array.isArray(peaks)?durationSec/bins:peaks.secondsPerBin
  const count=Math.max(1,Math.min(8192,Math.ceil((to-from)*density)))
  const start=duration*from/width,step=duration*(to-from)/(width*count)
  const channels=Array.from({length:Array.isArray(peaks)?1:peaks.channels},()=>new Float32Array(count))
  for(let i=0;i<count;i++){
    const a=(offset+(start+i*step)*speed)/binTime
    const end=(offset+(start+(i+1)*step)*speed)/binTime
    const first=Math.max(0,Math.floor(a)),last=Math.min(bins,Math.ceil(end))
    if(first>=last)continue
    for(let ch=0;ch<channels.length;ch++){
      let energy=0,peak=0
      if(Array.isArray(peaks)){
        for(let j=first;j<last;j++)peak=Math.max(peak,peaks[j])
        channels[ch][i]=peak
        continue
      }
      for(let j=first;j<last;j++){
        const k=(j*channels.length+ch)*2
        const rms=linear(peaks.data[k])
        const weight=Math.min(j+1,end)-Math.max(j,a)
        energy+=weight*rms*rms
        peak=Math.max(peak,linear(peaks.data[k+1]))
      }
      // Fixed display reference across every clip, with RMS for sustained
      // energy and a smaller transient component to retain short percussion.
      channels[ch][i]=1.4*Math.sqrt(energy/(end-a))+.2*peak
    }
  }
  return {channels,start,step}
}

// The mixer evaluates keyframes in clip-local seconds, not source time.
// On mono material the single lane shows the two output channels' joint RMS.
export function projectWaveform(env:Envelope,c:Clip,seq:Sequence){
  const channels=env.channels.map(a=>new Float32Array(a.length))
  const constant=!c.audioIn&&!c.audioOut&&!c.keys.volume?.length&&!c.keys.pan?.length
  const pair=constant?audioGains(c,seq,0):undefined
  for(let i=0;i<channels[0].length;i++){
    const gains=pair??audioGains(c,seq,env.start+(i+.5)*env.step)
    for(let ch=0;ch<channels.length;ch++){
      const gain=channels.length===1?Math.hypot(...gains)*Math.SQRT1_2:gains[ch]
      channels[ch][i]=clamp(env.channels[ch][i]*gain,0,1)
    }
  }
  return channels
}

// Each channel has its own bottom baseline. Preserve subpixel heights so
// even quiet waveforms visibly follow attenuation instead of hitting a floor.
export function wavePath(values:Float32Array){
  const points=['M0 1000']
  for(let i=0;i<values.length;i++)points.push('L'+(i+.5)+' '+Math.round((1-values[i])*1000))
  points.push('L'+values.length+' 1000Z')
  return points.join('')
}
