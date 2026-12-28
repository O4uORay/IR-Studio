import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sequence,newClip} from '../src/components/canvas/cut/project.ts'
import {replaceMedia} from '../src/components/canvas/cut/replaceMedia.ts'
import {activeSequence,CutSession,editSequence,importMedia} from '../src/components/canvas/cut/session.ts'
import {createEffectNode} from '../src/utils/imageEffects.ts'

const video={id:'v',name:'sample.mp4',path:'X:/sample.mp4',kind:'video',hasAudio:true,width:640,height:360,fps:30,durationSec:5,mediaUrl:'video'}
const photo={...video,id:'i',name:'portrait.png',path:'X:/portrait.png',kind:'image',hasAudio:false,width:600,height:900,durationSec:0}
const song={...video,id:'a',name:'sound.wav',path:'X:/sound.wav',kind:'audio',width:0,height:0}
const values=[{t:0,value:100,ease:'linear'},{t:1,value:50,ease:'both'}]
const mask={kind:'ellipse',x:0,y:5,width:80,height:60,rotation:4,radius:0,feather:3,opacity:90,invert:false,enabled:true}
function make(item=video){
  const seq=sequence()
  const c={...newClip(seq,item.kind,1,item,2),x:275,y:330,scaleX:45,scaleY:63,rotation:90,duration:2,offset:1}
  seq.clips=[c]
  return {seq,c}
}

test('CUT replace · still/video exchange retains edit timing, transforms, keys, mattes and effect IDs',()=>{
  const {seq,c}=make()
  const fx=createEffectNode('colorBasic')
  Object.assign(c,{effects:[fx],mask,keys:{x:values,volume:values,['effects.'+fx.id+'.strength']:values},speed:1.5})
  const next=replaceMedia(seq,c.id,photo)
  const n=next.clips[0]
  for(const property of ['track','start','duration','id','x','y','scaleX','scaleY','rotation','effects','mask'])assert.equal(n[property],c[property])
  assert.equal(n.kind,'image');assert.equal(n.width,720);assert.equal(n.height,1080)
  assert.equal(n.offset,0);assert.equal(n.speed,1)
  assert.equal(n.keys.volume,undefined);assert.equal(n.keys.x,values);assert.equal(n.keys['effects.'+fx.id+'.strength'],values)
  assert.equal(c.offset,1);assert.equal(c.keys.volume,values)
  const restored=replaceMedia(next,c.id,video).clips[0]
  assert.equal(restored.width,1920);assert.equal(restored.height,1080)
})
test('CUT replace · source alpha discarded only when source changes',()=>{
  const {seq,c}=make(photo)
  Object.assign(c,{offset:0,cutout:{enabled:true,maskUrl:'temporary-alpha'}})
  assert.equal(replaceMedia(seq,c.id,photo),seq)
  assert.equal(replaceMedia(seq,c.id,{...photo,id:'i2'}).clips[0].cutout,undefined)
  assert.equal(replaceMedia(seq,c.id,video).clips[0].cutout,undefined)
  assert.ok(c.cutout)
})
test('CUT replace · protects all linked tracks and rejects mismatches, offline, and short media',()=>{
  const {seq,c}=make()
  c.speed=2
  assert.throws(()=>replaceMedia(seq,c.id,{...video,id:'short',durationSec:3.99}),/时长不足/)
  assert.equal(replaceMedia(seq,c.id,{...video,id:'sameLength',durationSec:4}).clips[0].speed,2)
  assert.throws(()=>replaceMedia(seq,c.id,song),/只能/)
  assert.throws(()=>replaceMedia(seq,c.id,{...photo,missing:true}),/离线/)
  assert.throws(()=>replaceMedia(seq,c.id,{...photo,width:0}),/尺寸/)
  assert.throws(()=>replaceMedia(seq,'none',photo),/拖到/)
  c.link='sync';seq.clips.push({...newClip(seq,'audio',1,song,0),link:c.link})
  assert.throws(()=>replaceMedia(seq,c.id,photo),/解除链接/)
  seq.tracks[0].locked=true
  assert.throws(()=>replaceMedia(seq,c.id,photo),/锁定/)
  seq.clips[0]={...c,kind:'text'}
  assert.throws(()=>replaceMedia(seq,c.id,photo),/只能/)
})
test('CUT replace · audio retains envelope, IDs and speed while resetting source offset',()=>{
  const {seq,c}=make(song)
  c.speed=1.5;c.audioIn=.2;c.keys={volume:values}
  const n=replaceMedia(seq,c.id,{...song,id:'next'}).clips[0]
  assert.equal(n.audioIn,.2);assert.equal(n.offset,0);assert.equal(n.keys.volume,values);assert.equal(n.speed,1.5)
  assert.throws(()=>replaceMedia(seq,c.id,{...song,hasAudio:false}),/音轨/)
  assert.throws(()=>replaceMedia(seq,c.id,photo),/只能/)
})
test('CUT replace · combined import and replacement undo together, rejected swap leaves no imports',()=>{
  const {seq,c}=make()
  const session=new CutSession({version:1,active:seq.id,name:'test',media:[video],sequences:[seq]})
  const before=session.read()
  const swap=m=>session.apply([importMedia([m]),editSequence(s=>replaceMedia(s,c.id,m))])
  assert.throws(()=>swap(song),/只能/);assert.equal(session.read(),before)
  swap(photo);assert.equal(activeSequence(session.read()).clips[0].mediaId,photo.id)
  session.undo();assert.equal(session.read(),before);assert.equal(session.read().media.length,1)
  session.redo();assert.equal(activeSequence(session.read()).clips[0].kind,'image')
})

