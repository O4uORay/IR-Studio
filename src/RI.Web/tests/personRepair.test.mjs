import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyMask } from '../src/utils/penPath.ts'
import { applyMatte, prepareMatte, validMatte, withRepair, repairHistory } from '../src/utils/personMatte.ts'

const original={maskUrl:'data:image/png;base64,iVBORw0KGgoAAAANS',enabled:true,edge:3,softness:0.5}
const pen=(show,x)=>({show,radius:.04,opacity:1,hardness:1,points:[{x,y:.5,p:1}]})
const repair={...emptyMask(),strokes:[pen(true,.4),pen(false,.7)],invert:true,opacity:85}

test('Person repair keeps the original AI matte, edge controls and editable history on reopen',()=>{
 const saved=JSON.parse(JSON.stringify(withRepair(Object.freeze(original),repair)))
 assert.ok(validMatte(original))
 assert.ok(validMatte(saved))
 assert.deepEqual(saved,{...original,repair})
 assert.deepEqual(withRepair(saved,emptyMask()),original)
 assert.deepEqual(withRepair(original,{...emptyMask(),invert:true}).repair.invert,true)
 const past=repairHistory(saved.repair)
 assert.deepEqual(past.map(m=>m.strokes.length),[0,1])
 assert.deepEqual(past[1].strokes,[repair.strokes[0]])
 assert.equal(past[1].invert,true)
 assert.equal(repairHistory({...repair,strokes:Array(180).fill(pen(true,.1))}).length,60)
 assert.equal(repair.strokes.length,2)
})

test('Person repair rejects invalid strokes and never revives a disabled mask by itself',()=>{
 for(const bad of [null,{}, {...repair,strokes:[null]}, {...repair,strokes:[{...pen(false,.2),radius:NaN}]}, {...repair,opacity:-1}]){
   assert.equal(validMatte({...original,repair:bad}),false)
 }
 const disabled={...withRepair(original,repair),enabled:false}
 assert.doesNotThrow(()=>applyMatte({},disabled,0,0,40,50))
})

test('Export replays both brush directions at source scale and releases temporary alpha',async t=>{
 const events=[]
 const oldDocument=globalThis.document, oldImage=globalThis.Image
 t.after(()=>{globalThis.document=oldDocument;globalThis.Image=oldImage})
 globalThis.Image=class {width=320;height=240;async decode(){}}
 function context(){
   return {save(){},restore(){},drawImage(...args){events.push(['draw',this.globalCompositeOperation,this.globalAlpha,...args])},
     fillRect(){events.push(['fill',this.globalCompositeOperation])},beginPath(){},arc(...args){events.push(['arc',this.globalCompositeOperation,...args])},fill(){}}
 }
 globalThis.document={createElement:()=>({getContext:context})}
 const matte=withRepair({...original,edge:0},repair)
 await prepareMatte(matte)
 applyMatte(context(),matte,0,0,4000,3000)
 const strokes=events.filter(e=>e[0]==='arc')
 assert.deepEqual(strokes.map(e=>e.slice(1,5)),[['source-over',1600,1500,120],['destination-out',2800,1500,120]])
 assert.ok(events.some(e=>e[0]==='fill'&&e[1]==='source-out'))
 const last=events.at(-1)
 assert.deepEqual(last.slice(0,3),['draw','destination-in',.85])
 assert.equal(last[3].width,0)
 assert.equal(last[3].height,0)
})
