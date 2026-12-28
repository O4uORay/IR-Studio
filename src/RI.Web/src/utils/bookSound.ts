import {takes} from './paperSamples'
import {saveHostUiSettings} from './safeStorage'

export type PaperSettings={enabled:boolean;volume:number;speed?:number;effect?:'curl'|'light'|'none';covers?:boolean}
export const defaults:PaperSettings={enabled:true,volume:20,speed:1.5,effect:'curl',covers:true}
const cache:AudioBuffer[]=[]
let take=0
let settings={...defaults}
let audio:AudioContext|undefined
let bus:GainNode|undefined
let idle=0,lastTurn=0
export const getPaperSettings=()=>settings
export function hydratePaper(value?:PaperSettings) {
  if(value && typeof value.enabled==='boolean' && Number.isFinite(value.volume))
    settings={...defaults,...value,enabled:value.enabled,volume:Math.max(0,Math.min(100,value.volume))}
}
export function savePaper(value:PaperSettings) {
  settings=value
  if(bus)bus.gain.value=value.enabled?value.volume/100:0
  saveHostUiSettings({bookSoundV1:value})
}

export function paperSound(kind:'open'|'close'|'brush'|'cancel'|'turn') {
  if(!settings.enabled||!settings.volume||!window.AudioContext)return
  try {
    const ctx=audio??=new AudioContext()
    if(ctx.state==='suspended')void ctx.resume().catch(()=>{})
    const output=bus??=ctx.createGain()
    output.gain.value=settings.volume/100
    output.connect(ctx.destination)
    clearTimeout(idle)
    idle=window.setTimeout(()=>{if(audio===ctx){audio=undefined;bus=undefined;void ctx.close()}},12000)
    const fast=kind==='turn' && performance.now()-lastTurn<460
    if(kind==='turn')lastTurn=performance.now()
    if(kind==='turn')take=(take+1+Math.floor(Math.random()*3))%takes.length
    const index=kind==='close'?3:kind==='open'?0:take
    if(!cache[index]){
      const bytes=Uint8Array.from(atob(takes[index]),c=>c.charCodeAt(0))
      const pcm=new Int16Array(bytes.buffer)
      const clip=ctx.createBuffer(1,pcm.length,24000)
      const wave=clip.getChannelData(0)
      for(let i=0;i<pcm.length;i++)wave[i]=pcm[i]/32768
      cache[index]=clip
    }
    const voice=ctx.createBufferSource()
    voice.buffer=cache[index]
    const brush=kind==='brush'||kind==='cancel'
    const rate=kind==='close'?.86:fast?1.32:brush?1:Math.min(1.24,.9+(settings.speed??1.5)*.14)
    voice.playbackRate.value=rate
    const gain=ctx.createGain(),now=ctx.currentTime
    const start=kind==='close'?.15:kind==='cancel'?.34:0
    const len=brush?.14:voice.buffer.duration-start
    gain.gain.value=brush?1.35:.87
    gain.gain.setValueAtTime(gain.gain.value,now+len/rate-.025)
    gain.gain.linearRampToValueAtTime(0,now+len/rate)
    voice.connect(gain).connect(output)
    voice.start(now,start,len)
  } catch { /* Continue reading without an audio device. */ }
}
