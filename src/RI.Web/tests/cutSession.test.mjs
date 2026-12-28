import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CutSession, activeSequence, editClip, editSequence, importMedia, insertClip } from '../src/components/canvas/cut/session.ts'
import { fresh, sequence, newClip, addCaption, serialize, parseProject, validateProject, fitDimensions } from '../src/components/canvas/cut/project.ts'
import { getValue, setValue, toggleKey, sample, evaluate, sliceClip, splitClip, audioGains } from '../src/components/canvas/cut/automation.ts'
import { bundle, pasteBundle, updateTrack } from '../src/components/canvas/cut/timelineOps.ts'
import { createEffectNode } from '../src/utils/imageEffects.ts'

const key = (t, value, ease='linear') => ({ t, value, ease })
const near = (actual, expected, eps=1e-5) => assert.ok(Math.abs(actual-expected) < eps, actual+' != '+expected)
const source = () => ({
  id:'movie', name:'原片', kind:'video', path:'D:/测试/clip.mp4', durationSec:8, fps:24,
  width:1280, height:720, hasAudio:true, mediaUrl:'https://ir-media.local/asset?test', peaks:[.1, .7], thumb:'test-thumb'
})
function fixture(kind='solid') {
  const project = fresh()
  const seq = activeSequence(project)
  const clip = newClip(seq, kind, 0, undefined, 1)
  seq.clips.push(clip)
  return { project, seq, clip }
}

test('CUT session · media and dependent edits publish once, then undo as a single operation', () => {
  const session = new CutSession()
  const before = session.read()
  const observed = []
  const stop = session.subscribe(() => observed.push(session.revision))
  const result = session.apply([
    importMedia([source()]), insertClip('video', 0, 0, 'movie'), insertClip('adjustment', 0, 1),
    editSequence(seq => ({...seq, subtitles:[addCaption(seq, .25)]}))
  ], { revision:0 })
  assert.equal(result.media.length, 1)
  assert.equal(activeSequence(result).tracks.length, 4)
  assert.deepEqual(activeSequence(result).clips.map(c=>c.kind), ['video','adjustment'])
  assert.equal(activeSequence(result).subtitles.length, 1)
  assert.equal(activeSequence(before).clips.length, 0)
  assert.deepEqual(observed, [1])
  assert.ok(session.dirty && session.canUndo && !session.canRedo)
  session.undo()
  assert.equal(session.read(), before)
  assert.ok(!session.dirty && !session.canUndo && session.canRedo)
  session.redo()
  assert.equal(session.read(), result)
  stop()
  session.undo()
  assert.deepEqual(observed, [1,2,3])
})

test('CUT session · a failed batch leaves history, redo, listeners and revision untouched', () => {
  const session = new CutSession()
  const saved = session.read()
  const redo = session.apply(insertClip('ellipse',0))
  session.undo()
  const revision = session.revision
  let calls = 0
  session.subscribe(()=>calls++)
  assert.throws(()=>session.apply([insertClip('text',0,1), insertClip('solid',3,1)]))
  assert.throws(()=>session.apply([insertClip('text',0,1), insertClip('video',4,2,'missing')]))
  assert.throws(()=>session.apply([insertClip('text',0,1), ()=>{throw Error('interrupted')}]), /interrupted/)
  assert.equal(session.read(), saved)
  assert.equal(session.revision, revision)
  assert.ok(!session.canUndo && session.canRedo && !session.dirty)
  assert.equal(calls, 0)
  session.redo()
  assert.equal(session.read(), redo)
  assert.equal(calls, 1)
})

test('CUT session · stale revisions are checked before the first command, even after undo', () => {
  const session = new CutSession()
  let called = false
  const edit = p => { called=true; return p }
  session.apply([], {revision:0})
  session.apply(p=>p)
  assert.equal(session.revision, 0)
  session.apply(insertClip('solid', 0), {revision:0})
  session.undo()
  assert.throws(()=>session.apply(edit, {revision:0}))
  assert.equal(called,false)
  session.apply(insertClip('rect', 0), {revision:session.revision})
  assert.equal(session.canRedo, false)
})

test('CUT session · drag coalescing stops at save boundaries and recovery is dirty', t => {
  t.mock.timers.enable({apis:['Date'],now:1000})
  const {project,clip}=fixture()
  const session=new CutSession(project)
  const move=x=>session.apply(editClip(clip.id,c=>({...c,x})),{merge:'drag'})
  move(100)
  t.mock.timers.tick(80)
  const saved=move(200)
  session.markSaved(saved)
  assert.equal(session.dirty,false)
  move(300)
  session.undo()
  assert.equal(session.read(),saved)
  assert.equal(session.dirty,false)
  session.undo()
  assert.equal(session.read(),project)
  assert.equal(session.canUndo,false)
  session.reset(saved,true)
  assert.ok(session.dirty && !session.canRedo && !session.canUndo)
  session.reset(saved)
  assert.equal(session.dirty,false)
  move(400)
  t.mock.timers.tick(600)
  move(500)
  session.undo()
  assert.equal(activeSequence(session.read()).clips[0].x,400)
})

test('CUT session · delayed save completion tracks the actual snapshot, not newer edits', () => {
  const session=new CutSession()
  const saving=session.apply(insertClip('solid',0))
  session.apply(insertClip('rect',0))
  session.markSaved(saving)
  assert.equal(activeSequence(session.read()).clips.length,2)
  assert.ok(session.dirty)
  session.undo()
  assert.ok(!session.dirty)
})

test('CUT session · named sequence edits preserve active sequence and reject identity changes', () => {
  const {project,seq,clip}=fixture()
  const other=sequence(2,1080,1920,24)
  project.sequences.push(other)
  const session=new CutSession(project)
  const after=session.apply(editSequence(s=>({...s,name:'竖版'}),other.id))
  assert.equal(activeSequence(after),seq)
  assert.equal(after.sequences[1].name,'竖版')
  assert.equal(other.name,'序列 02')
  assert.throws(()=>session.apply(editSequence(s=>({...s,id:'changed'}))))
  assert.throws(()=>session.apply(editSequence(s=>s,'missing')))
  assert.throws(()=>session.apply(editClip(clip.id,c=>({...c,id:'changed'}))))
  assert.throws(()=>session.apply(editClip(clip.id,c=>c,other.id)))
  assert.equal(session.read(),after)
})

test('CUT session · locked lanes protect edits, removals and moved clips, including a second batch step', () => {
  const {project,seq,clip}=fixture()
  seq.tracks[1].locked=true
  seq.subtitles.push(addCaption(seq,0))
  seq.subLocked=true
  const session=new CutSession(project)
  for (const step of [
    editClip(clip.id,c=>({...c,opacity:70})),
    editClip(clip.id,c=>({...c,track:2})),
    editSequence(s=>({...s,clips:[]})),
    editSequence(s=>({...s,subtitles:[]})),
    editSequence(s=>({...s,subStyle:{...s.subStyle,fontSize:75}}))
  ]) assert.throws(()=>session.apply(step),/锁定/)
  assert.equal(session.revision,0)
  session.apply(editSequence(s=>updateTrack(s,1,{locked:false})))
  const before=session.read()
  assert.throws(()=>session.apply([
    editSequence(s=>updateTrack(s,1,{locked:true})), editClip(clip.id,c=>({...c,rotation:42}))
  ]),/锁定/)
  assert.equal(session.read(),before)
})

test('CUT session · adjacent clips are valid, but a generic patch cannot overlap or jump onto a locked lane', () => {
  const {project,seq,clip}=fixture()
  seq.tracks[2].locked=true
  const session=new CutSession(project)
  const current=session.apply(insertClip('ellipse',clip.duration,clip.track))
  assert.throws(()=>session.apply(editClip(clip.id,c=>({...c,duration:c.duration+.1}))),/重叠/)
  assert.throws(()=>session.apply(editClip(clip.id,c=>({...c,track:2}))),/锁定/)
  assert.equal(session.read(),current)
})

test('CUT project · copies have new IDs and isolated text, effects, parameter curves and histories', () => {
  const {project,seq,clip}=fixture('text')
  const effect=createEffectNode('hsl')
  const path='effects.'+effect.id+'.params.red.hue'
  clip.effects=[effect]
  clip.keys[path]=[{...key(0,0,'bezier'),curve:[.2,.1,.8,.9]},key(2,80)]
  const session=new CutSession(project)
  session.apply(editSequence(s=>pasteBundle(s,bundle(seq,[clip.id]),0,[],true).seq))
  const copy=activeSequence(session.read()).clips.find(c=>c.id!==clip.id)
  assert.ok(copy)
  assert.notEqual(copy.text,clip.text)
  assert.notEqual(copy.effects[0].params,clip.effects[0].params)
  assert.notEqual(copy.keys[path][0].curve,clip.keys[path][0].curve)
  session.apply(editClip(copy.id,c=>setValue(c,path,2,12)))
  const output=activeSequence(session.read())
  assert.equal(getValue(evaluate(output.clips.find(c=>c.id===copy.id),2),path),12)
  assert.equal(getValue(evaluate(clip,2),path),80)
  session.undo()
  assert.equal(getValue(evaluate(activeSequence(session.read()).clips.find(c=>c.id===copy.id),2),path),80)
  session.undo()
  assert.equal(session.read(),project)
})

test('CUT project · save omits URL, thumbnail and waveform, retaining source, animation and sequence selection', () => {
  const project=fresh()
  const seq=sequence(2,1080,1920,24)
  project.sequences.push(seq)
  project.active=seq.id
  project.media.push(source())
  const movie=newClip(seq,'video',1.013,project.media[0],3)
  assert.equal(movie.start,1)
  movie.keys.opacity=[key(0,15),key(2,80)]
  seq.clips.push(movie)
  const text=serialize(project)
  assert.doesNotMatch(text,/ir-media|thumb|peaks|mediaUrl|missing/)
  const reopened=parseProject(text)
  assert.equal(reopened.media[0].missing,true)
  assert.equal(reopened.media[0].mediaUrl,'')
  assert.equal(reopened.media[0].path,project.media[0].path)
  assert.equal(activeSequence(reopened).id,seq.id)
  assert.equal(evaluate(activeSequence(reopened).clips[0],1).opacity,47.5)
  assert.equal(serialize(reopened),text)
  assert.equal(project.media[0].peaks[1],.7)
})

test('CUT project · rejects malformed structures, unknown properties, invalid values and non-monotone keys', () => {
  for(const corrupt of [
    p=>{p.version=4}, p=>{p.active='missing'}, p=>{p.media=[source(),source()]},
    (_,s)=>{s.width=1919}, (_,s)=>{s.fps=0}, (_,s)=>{s.tracks.pop()},
    (_,s,c)=>{s.clips.push({...c,start:10})},
    (_,s,c)=>{const fx=createEffectNode('hsl');c.effects=[fx,{...fx}]},
    (_,s,c)=>{c.track=4}, (_,s,c)=>{c.volume=-3}, (_,s,c)=>{c.kind='video'},
    (_,s,c)=>{c.opacity=101}, (_,s,c)=>{c.speed=0}, (_,s,c)=>{c.duration=-1},
    (_,s,c)=>{c.keys.opacity=[key(0,3),key(0,19)]},
    (_,s,c)=>{c.keys.x=[key(2,20),key(1,10)]},
    (_,s,c)=>{c.keys.opacity=[key(6,100)]},
    (_,s,c)=>{c.keys.opacity=[key(3,'100')]},
    (_,s,c)=>{c.keys['effects.absent.strength']=[key(1,30)]},
    (_,s,c)=>{c.keys['text.__proto__.bad']=[key(1,30)]}
  ]) {
    const {project,seq,clip}=fixture()
    corrupt(project,seq,clip)
    assert.throws(()=>new CutSession(project),String(corrupt))
    assert.throws(()=>parseProject(JSON.stringify(project)),String(corrupt))
  }
})

test('CUT project · replacing the media array cannot orphan a clip in an unchanged sequence', () => {
  const session=new CutSession()
  const before=session.apply([importMedia([source()]),insertClip('video',0,1,'movie')])
  assert.throws(()=>session.apply(p=>({...p,media:[]})))
  assert.equal(session.read(),before)
})

test('CUT project · two sequences cannot have the same identity', () => {
  const p=fresh()
  p.sequences.push(structuredClone(activeSequence(p)))
  assert.throws(()=>validateProject(p))
})

test('CUT project · reject non-finite animation, unsupported interpolation and incomplete cubic handles', () => {
  for (const invalid of [key(0,NaN),key(0,Infinity),key(0,5,'unknown'),{...key(0,5,'bezier'),curve:[1,2]}]) {
    const {project,clip}=fixture()
    clip.keys.opacity=[invalid]
    assert.throws(()=>validateProject(project),JSON.stringify(invalid))
  }
})

test('CUT project · resizing maps solid position and handles without mutating the original sequence', () => {
  const {seq,clip}=fixture()
  clip.keys.x=[key(0,200),key(2,1800)]
  clip.keys.height=[key(0,400),key(2,1000)]
  const resized=fitDimensions(seq,960,270)
  const middle=evaluate(resized.clips[0],1)
  assert.deepEqual([middle.x,middle.height,middle.y],[500,175,135])
  assert.equal(clip.keys.x[0].value,200)
  assert.equal(clip.height,1080)
})

test('CUT animation · stopwatch, auto-key, replacement, bounds and last key removal preserve the displayed value', () => {
  const {clip}=fixture()
  const staticClip=setValue(clip,'opacity',2,30)
  assert.deepEqual(staticClip.keys,{})
  assert.equal(clip.opacity,100)
  let c=toggleKey(staticClip,'opacity',-2)
  c=setValue(c,'opacity',8,80)
  c=setValue(c,'opacity',2,42)
  c=setValue(c,'opacity',2+1e-8,50)
  assert.deepEqual(c.keys.opacity.map(k=>[k.t,k.value]),[[0,30],[2,50],[5,80]])
  c=toggleKey(c,'opacity',1)
  assert.equal(c.keys.opacity[1].value,40)
  for(const t of [0,1,2,5])c=toggleKey(c,'opacity',t)
  assert.equal(c.opacity,80)
  assert.equal(c.keys.opacity,undefined)
  assert.equal(evaluate(c,3).opacity,80)
})

test('CUT animation · allow only own leaf values and immutable Prism identities', () => {
  const {clip}=fixture('adjustment')
  const node=createEffectNode('hsl')
  clip.effects.push(node)
  for(const path of ['id','name','keys','__proto__.x','text.constructor','text.__proto__.color',
    'effects.0.strength','effects.'+node.id+'.id','effects.'+node.id+'.params.red','effects.'+node.id+'.params.red.bad']) {
    assert.equal(getValue(clip,path),undefined)
    assert.equal(setValue(clip,path,1,25),clip)
    assert.equal(toggleKey(clip,path,1),clip)
  }
  assert.equal(setValue(clip,'opacity',1,'bad'),clip)
  assert.equal(getValue(clip,'text.color'),clip.text.color)
})

test('CUT animation · RGB interpolation, clamped endpoints, hold interpolation and discrete text', () => {
  const colors=[key(1,'#ff0000'),key(3,'#00FF00')]
  assert.equal(sample(colors,-1),'#ff0000')
  assert.equal(sample(colors,2),'#808000')
  assert.equal(sample(colors,9),'#00FF00')
  assert.equal(sample([key(0,22,'hold'),key(2,67)],1.99),22)
  assert.equal(sample([key(0,22,'hold'),key(2,67)],2),67)
  const {clip}=fixture('text')
  const c=setValue(toggleKey(clip,'text.content',0),'text.content',2,'下一句')
  assert.equal(c.keys['text.content'][0].ease,'hold')
  assert.equal(evaluate(c,1).text.content,clip.text.content)
  assert.equal(evaluate(c,2).text.content,'下一句')
})

test('CUT animation · nested Prism HSL, wheels, levels and effect strength follow IDs after reorder', () => {
  const {clip,project}=fixture('adjustment')
  const hsl=createEffectNode('hsl'), wheels=createEffectNode('colorWheels'), curve=createEffectNode('toneCurve')
  clip.effects=[hsl,wheels,curve]
  const red='effects.'+hsl.id+'.params.red.hue'
  const strength='effects.'+hsl.id+'.strength'
  const light='effects.'+wheels.id+'.params.midtones.luma'
  const level='effects.'+curve.id+'.params.grade.levels.0.'
  let edited=clip
  for(const [path,value] of [[red,80],[strength,40],[light,20],[level+'0',241],[level+'2',201]]) {
    edited=setValue(toggleKey(edited,path,0),path,2,value)
  }
  const reordered={...edited,effects:[curve,wheels,hsl]}
  const mid=evaluate(reordered,1)
  assert.equal(getValue(mid,red),40)
  assert.equal(getValue(mid,light),10)
  assert.equal(getValue(mid,strength),70)
  assert.equal(getValue(mid,level+'0'),121)
  const end=evaluate(reordered,2)
  assert.equal(getValue(end,level+'2'),242)
  assert.equal(getValue(clip,level+'0'),0)
  assert.equal(getValue(clip,red),0)
  activeSequence(project).clips=[reordered]
  const reopened=activeSequence(parseProject(serialize(project))).clips[0]
  assert.equal(getValue(evaluate(reopened,1),red),40)
})

test('CUT animation · split and double-trim preserve Bézier samples, time offsets and exact boundary values', () => {
  for(const ease of ['linear','in','out','both','hold','bezier']) {
    const {clip}=fixture()
    Object.assign(clip,{start:3,offset:2,speed:1.5})
    const first=key(.2,35,ease)
    if(ease==='bezier')first.curve=[.08,.35,.9,.72]
    clip.keys.x=[first,key(4.8,175)]
    const original=structuredClone(clip)
    const at=1.75
    const [a,b]=splitClip(clip,at)
    assert.equal(a.id,clip.id)
    assert.notEqual(b.id,a.id)
    near(b.offset,2+at*1.5)
    near(b.start,3+at)
    near(evaluate(a,at).x,evaluate(b,0).x,.0002)
    const trimmed=sliceClip(clip,.5,4.3)
    for(let i=0;i<=100;i++){
      const t=i/20
      const expected=evaluate(clip,t).x
      const result=t<at?evaluate(a,t):evaluate(b,t-at)
      near(result.x,expected,.0002)
      if(t>=.5&&t<=4.3)near(evaluate(trimmed,t-.5).x,expected,.0002)
    }
    assert.deepEqual(clip,original)
  }
})

test('CUT animation · before/after a lone key and cuts at existing points never leave empty envelopes', () => {
  const {clip}=fixture()
  clip.keys.x=[key(2,120)]
  clip.keys.opacity=[key(1,10),key(2,70),key(4,95)]
  const [a,b]=splitClip(clip,2)
  assert.equal(evaluate(a,2).opacity,70)
  assert.equal(evaluate(b,0).opacity,70)
  assert.deepEqual(b.keys.opacity.map(k=>k.t),[0,2])
  const early=sliceClip(clip,0,.8), late=sliceClip(clip,4.2,4.7)
  assert.equal(evaluate(early,.3).x,120)
  assert.equal(evaluate(late,.3).x,120)
  assert.equal(evaluate(early,.3).opacity,10)
  assert.equal(evaluate(late,.3).opacity,95)
})

test('CUT audio · per-channel envelope combines track gain, keyframes, pan, fade and solo independently of visibility', () => {
  const {seq,clip}=fixture()
  const track=seq.tracks[clip.track]
  track.visible=false
  track.volume=50
  clip.audioIn=1
  clip.audioOut=1
  clip.keys.volume=[key(0,100),key(2,200)]
  clip.keys.pan=[key(0,-100),key(2,100)]
  assert.deepEqual(audioGains(clip,seq,0),[0,0])
  assert.deepEqual(audioGains(clip,seq,.5),[.3125,.15625])
  assert.deepEqual(audioGains(clip,seq,1),[.75,.75])
  assert.deepEqual(audioGains(clip,seq,2),[0,1])
  assert.deepEqual(audioGains(clip,seq,4.5),[0,.5])
  assert.deepEqual(audioGains(clip,seq,5),[0,0])
  seq.tracks[0].solo=true
  assert.deepEqual(audioGains(clip,seq,1),[0,0])
  track.solo=true
  assert.deepEqual(audioGains(clip,seq,1),[.75,.75])
  track.muted=true
  assert.deepEqual(audioGains(clip,seq,1),[0,0])
  track.muted=false
  clip.muted=true
  assert.deepEqual(audioGains(clip,seq,1),[0,0])
})


test('CUT session · mistaken mutation cannot alter a published snapshot or partial batch',()=>{
  const session=new CutSession()
  const state=session.apply(insertClip('solid',0,0))
  const rev=session.revision
  assert.throws(()=>session.apply([editClip(activeSequence(state).clips[0].id,c=>({...c,x:30})),p=>{
    activeSequence(p).clips[0].text.color='#ffffff'
    return p
  }]))
  assert.equal(session.read(),state)
  assert.equal(session.revision,rev)
  assert.equal(activeSequence(state).clips[0].x,960)
})
