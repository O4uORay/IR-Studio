import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gainPercent} from '../src/components/canvas/cut/TimelineEdit.ts'
import {audioGains} from '../src/components/canvas/cut/automation.ts'
import {sequence,newClip,serialize,fresh} from '../src/components/canvas/cut/project.ts'
import {readWaveform,envelope,projectWaveform,waveWindow,wavePath} from '../src/components/canvas/cut/waveformData.ts'

const make=(channels=2,count=12)=>{
  const data=Buffer.from(Array.from({length:count},(_,i)=>channels===2?[60+5*i,100+i,100+2*i,145+i]:[55+i,120+i]).flat())
  const peaks=readWaveform({channels,secondsPerBin:.1,data:data.toString('base64')})
  const m={id:'media',path:'qa.mp4',mediaUrl:'test',name:'qa',kind:'video',durationSec:1.2,width:1280,height:720,fps:30,hasAudio:true,peaks}
  const seq=sequence(),c=newClip(seq,m.kind,0,m,0)
  seq.clips=[c]
  const env=envelope(peaks,m.durationSec,c.offset,c.speed,c.duration,12,0,12)
  return {seq,c,m,peaks,env}
}
const near=(value,expected)=>assert.ok(Math.abs(value-expected)<1e-5,value+' vs '+expected)

test('Cut waveform · both stereo lanes are independent filled envelopes, and mono stays mono',()=>{
  const {env,c,seq}=make()
  const channels=projectWaveform(env,c,seq)
  assert.equal(channels.length,2)
  assert.ok(channels[0][0]<channels[1][0])
  const d=wavePath(channels[0])
  assert.match(d,/^M0 1000L0.5 /)
  assert.ok(d.endsWith('L12 1000Z')&&!d.includes('v'))
  assert.equal(make(1).env.channels.length,1)
  assert.deepEqual(readWaveform([.2,.3]),[.2,.3])
})
test('Cut waveform · -21 dB, track level, solo and mute use mixer gain without per-clip normalization',()=>{
  const {env,c,seq}=make()
  const before=projectWaveform(env,c,seq)
  c.volume=gainPercent(-21)
  const after=projectWaveform(env,c,seq)
  for(let ch=0;ch<2;ch++)for(let i=0;i<12;i++)near(after[ch][i]/before[ch][i],.0891250938)
  seq.tracks[0].volume=50
  near(projectWaveform(env,c,seq)[0][6],after[0][6]*.5)
  for(const [obj,key] of [[seq.tracks[0],'muted'],[c,'muted'],[seq.tracks[1],'solo']]){
    obj[key]=true
    assert.ok(projectWaveform(env,c,seq).every(row=>row.every(n=>n===0)))
    obj[key]=false
  }
  c.volume=100;seq.tracks[0].volume=100
  assert.deepEqual(projectWaveform(env,c,seq),before)
})
test('Cut waveform · animate gain, pan and fades in clip time, including a trim and speed change',()=>{
  const {c,seq,m}=make()
  c.start=8;c.speed=2;c.offset=.2;c.duration=.4
  c.audioIn=.1;c.audioOut=.1
  c.keys={volume:[{t:0,value:100,ease:'both'},{t:.4,value:25,ease:'linear'}],
    pan:[{t:.05,value:-100,ease:'linear'},{t:.35,value:100,ease:'linear'}]}
  const env=envelope(m.peaks,m.durationSec,c.offset,c.speed,c.duration,4,0,4)
  const rows=projectWaveform(env,c,seq)
  for(let i=0;i<4;i++)for(let ch=0;ch<2;ch++)
    near(rows[ch][i],env.channels[ch][i]*audioGains(c,seq,(i+.5)*.1)[ch])
  assert.equal(rows[1][0],0)
  assert.equal(rows[0][3],0)
  const zoomed=envelope(m.peaks,m.durationSec,c.offset,c.speed,c.duration,4,2,4)
  assert.deepEqual(projectWaveform(zoomed,c,seq),rows.map(row=>row.slice(2)))
})
test('Cut waveform · viewport bounds, silent tails and packed peaks stay out of project files',()=>{
  const {seq,m,peaks}=make()
  const {from,to}=waveWindow(0,13000000,193018,1500)
  assert.ok(from<=193018&&to>=194518&&to-from<3550)
  assert.equal(envelope(peaks,1.2,0,1,1.2,30000,0,30000).channels[0].length,8192)
  assert.ok(envelope(peaks,1.5,1.3,1,.1,4,0,4).channels[0].every(n=>n===0))
  assert.doesNotMatch(serialize({...fresh(),active:seq.id,sequences:[seq],media:[m]}),/secondsPerBin|peaks|Uint8Array/)
})
