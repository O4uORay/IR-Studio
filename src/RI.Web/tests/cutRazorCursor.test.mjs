import assert from 'node:assert/strict'
import test from 'node:test'
import {razorCursor} from '../src/components/canvas/cut/razorCursor.ts'
import {razorTarget} from '../src/components/canvas/cut/TimelineEdit.ts'
import {sequence,newClip} from '../src/components/canvas/cut/project.ts'

test('Cut · razor cursor is local to a valid hovered target',()=>{
  const unexpected=()=>assert.fail('no layout read for invalid targets')
  assert.equal(razorCursor(undefined,undefined,48,unexpected),undefined)
  assert.equal(razorCursor(90,undefined,48,unexpected).cursor,'not-allowed')
})

test('Cut · SVG razor tip follows the frame line, including snapping and horizontal scroll',()=>{
  for(const fps of [23.976,24,25,29.97,30,50,60,120])for(const px of [21,48,200,2000]){
    const seq=sequence(1,1920,1080,fps)
    const clip=newClip(seq,'solid',4,undefined,1)
    seq.clips=[clip];seq.markers=[{id:'marker',name:'beat',time:6}]
    const target=razorTarget(seq)
    const head=184,scroll=4.8*px,secondsAt=x=>(x-head+scroll)/px
    for(const delta of [-.45*px/fps,-5,0,6,.45*px/fps])for(const snap of [true,false]){
      const x=Math.round(head-scroll+6*px+delta)
      const at=target(clip,secondsAt(x),0,snap?7/px:0)
      const {cursor}=razorCursor(x,at,px,secondsAt)
      const match=cursor.match(/^url\("data:image\/svg\+xml,([^"]+)"\) (\d+) (\d+), default$/)
      assert.ok(match)
      const svg=decodeURIComponent(match[1]),hotX=+match[2],hotY=+match[3]
      const [width,height]=svg.match(/width="(\d+)" height="(\d+)"/).slice(1).map(Number)
      const [tipX,tipY]=svg.match(/translate\(([\d.]+) ([\d.]+)\)/).slice(1).map(Number)
      assert.ok(width<=128&&height<=128&&hotX<width&&hotY<height)
      const lineX=head-scroll+at*px
      assert.ok(Math.abs((x-hotX+tipX)-(lineX+.5))<=.500001)
      assert.equal(tipY-hotY,.5)
    }
  }
})

