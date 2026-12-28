import test from 'node:test'
import assert from 'node:assert/strict'
import {palette,skins} from '../src/widgets/skin.ts'
import {islandDay} from '../src/widgets/island/islandDay.ts'
import {islandPanel} from '../src/widgets/island/islandPanel.ts'
import {kinds} from '../src/widgets/data.ts'
const day='2026-12-28'
const e={id:'e',rev:1,kind:'event',day,title:'Work',body:'private body',photos:[],skip:[],repeat:'daily',until:'',start:'09:00',end:'10:00',since:0,lead:-1,fired:0}
for(const skin of skins)test(skin+' light, dark and automatic tones across all cards',()=>{
  for(const kind of kinds){
    const color=(tone,dark)=>palette({skin,kind,tone,island:{tone}},dark)
    const light=color('light',true),dark=color('dark',false)
    assert.equal(light.night,false)
    assert.notEqual(light.paper,dark.paper)
    assert.notEqual(light.ink,dark.ink)
    assert.deepEqual(color('auto',false),light)
    assert.deepEqual(color('auto',true),dark)
  }
})
test('silent starts skip completed events, all-day and already armed on-time alerts',()=>{
  const items=[e,{...e,id:'f',lead:0},{...e,id:'g',finished:{[day]:50}},{...e,id:'h',allDay:true}]
  const feed=options=>islandDay(items,[],day,false,options,[],1)
  assert.deepEqual(feed({view:'todo'}).starts.map(x=>x.event),['e'])
  assert.deepEqual(feed({atStart:false}).starts,[])
  assert.equal(JSON.stringify(feed({})).includes('private body'),false)
})
test('clock reads hidden island-only configurations and handles a deleted link',()=>{
  const dates=[{kind:'anniversary',visible:false,sourceId:e.id},{kind:'countdown'}]
  const panel=entries=>islandPanel({kind:'anniversary',step:3},dates,entries,[],day,0,true)
  assert.equal(panel([{...e,repeat:'once'}]).linked.title,e.title)
  assert.equal(panel([]).linked,null)
  assert.equal(panel([]).dates.length,1)
})
test('only public notes and tasks appear in the island',()=>{
  const notes=[{id:'1',title:'No',content:'secret',private:true,todos:[{text:'secret'}]}]
  for(const kind of ['notes','todo'])assert.equal(islandPanel({kind,step:0},[],[],notes,day,0,false).rows.length,0)
})

import {look,unpack} from '../src/widgets/skinPreset.ts'
import {parsePlan} from '../src/journal/quickPlan.ts'
test('retired kitten layouts and saved presets select IR Mellow',()=>{
  assert.equal(skins.length,9)
  assert.deepEqual(palette({skin:'kitten'},false),palette({skin:'irMellow'},false))
  assert.equal(look({skin:'kitten'}).skin,'irMellow')
})
test('no journal or path metadata in external presets',()=>{
  const raw={title:'PRIVATE',sourceId:'SECRET',note:'BODY',date:day,kind:'countdown',
    decor:{fontFamily:'C:/Private/face',image:'A'.repeat(64),sticker:'B'.repeat(64),folder:'ADDRESS',zoom:9999}}
  const v=look(raw,true)
  assert.equal(v.decor.image,undefined)
  assert.equal(v.decor.sticker,undefined)
  assert.equal(v.decor.zoom,250)
  assert.equal(v.decor.fontFamily,undefined)
  assert.doesNotMatch(JSON.stringify(v),/PRIVATE|SECRET|BODY|ADDRESS/)
})
test('preset import permits only bounded local PNG content',()=>{
  const input={format:'ir.widget.v1',name:'Demo',look:{skin:'milk',decor:{paper:'url(example)'}}}
  const read=image=>unpack(JSON.stringify({...input,pixels:{image}}))
  assert.equal(read().preset.look.decor.paper,undefined)
  for(const s of ['file:///image.png','https://host/img','data:image/svg+xml,test'])assert.throws(()=>read(s))
})
test('specific day keeps events and timed tasks only and reports calendar distance',()=>{
  const date='2027-01-06'
  const view=islandPanel({kind:'month',step:0,day:date},[],[e],[],day,0,false)
  assert.equal(view.relative,'还有 9 天')
  assert.equal(view.rows.length,1)
  assert.equal(view.rows[0].origin,date)
  assert.ok(!JSON.stringify(view).includes('private body'))
})
test('date marker can disable both sound and silent start card',()=>{
  const quiet={...e,quietStart:true}
  assert.equal(islandDay([quiet],[],day,false,{},[],1).starts.length,0)
  assert.equal(islandDay([{...quiet,lead:15}],[],day,false,{},[],1).starts.length,1)
})
test('date context applies only to implicit dates, never to explicit relative requests',()=>{
  const now=new Date(2026,11,28,15,0)
  assert.equal(parsePlan('上午9点喝水',now,'2027-01-06')[0].day,'2027-01-06')
  assert.equal(parsePlan('明天上午9点喝水',now,'2027-01-06')[0].day,'2026-12-29')
})
