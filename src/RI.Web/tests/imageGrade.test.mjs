import assert from 'node:assert/strict'
import test from 'node:test'
import {tables,curveTable,level,bins,processPixels,validGrade,identityGrade} from '../src/utils/imageGrade.ts'
import {originalRecipe,recipesMatch,imageEditGeometry} from '../src/utils/imageEditing.ts'
test('legacy and neutral V2 match, independent nested values',()=>{
 const g=identityGrade(),a={...originalRecipe,grade:g},b=structuredClone(a)
 assert.ok(recipesMatch(originalRecipe,a)&&recipesMatch(a,b))
 b.grade.curves[2][0][1]=12
 assert.ok(!recipesMatch(a,b)); assert.equal(tables(g),null)
 assert.deepEqual([...curveTable(g.curves[0])],Array.from({length:256},(_,i)=>i))
})
test('black white, midtones, clipping and endpoints',()=>{
 for(const gamma of [.1,1,2.2,10])for(const x of [0,1,127,128,254,255])
 assert.equal(level(x,[1,gamma,254,4,213]),4+209*Math.pow(Math.min(1,Math.max(0,(x-1)/253)),1/gamma))
})
test('S curve and reversals are monotone within each segment',()=>{
 for(const p of [[[0,0],[64,34],[185,226],[255,255]],[[0,255],[1,2],[128,235],[130,235],[255,0]]]){
 const t=curveTable(p)
 p.forEach(([x,y],i)=>{assert.equal(t[x],y);if(i)for(let j=p[i-1][0]+1;j<=x;j++)assert.ok((t[j]-t[j-1])*Math.sign(y-p[i-1][1])>=0&&t[j]>=Math.min(y,p[i-1][1])&&t[j]<=Math.max(y,p[i-1][1]))})
 }
})
test('input order, gamma, point count and finite values validated',()=>{
 for(const bad of [g=>g.levels[2][1]=NaN,g=>g.levels[3][1]=11,g=>g.levels[1][0]=255,g=>g.curves[1].splice(1,0,[0,8]),g=>g.curves[0].pop(),g=>g.levels.pop(),g=>g.curves[2][0][1]=-1]){
 const g=identityGrade();bad(g);assert.equal(validGrade(g),false);assert.throws(()=>tables(g))}
})
test('master then channel levels followed by master and individual curves',()=>{
 const g=identityGrade();g.levels[0]=[0,1,255,5,215];g.levels[1]=[0,2,255,0,255];g.curves[0]=[[0,255],[255,0]];g.curves[2]=[[0,20],[255,20]]
 const [r,b,c]=tables(g)
 for(let x=0;x<256;x++){const m=5+210*(x/255);assert.equal(r[x],255-Math.round(255*Math.sqrt(m/255)));assert.equal(b[x],20);assert.equal(c[x],255-Math.round(m))}
})
test('weighted histogram ignores transparent RGB, preserves alpha and source',()=>{
 const g=identityGrade();g.curves[3]=[[0,255],[255,0]]
 const src=new Uint8ClampedArray([42,60,90,0,1,127,254,128,255,255,255,255]),out=src.slice(),h=bins()
 processPixels(src,out,tables(g),h)
 assert.deepEqual([...out],[42,60,90,0,1,127,1,128,255,255,0,255]);assert.equal(src[6],254)
 for(const a of h)assert.equal(a.reduce((a,v)=>a+v,0),383)
 assert.equal(h[3][1],128);assert.equal(h[0][237],255)
})
test('rotation before crop and no geometry change from grade',()=>{
 const a={...originalRecipe,angle:1,flipX:true,left:10,bottom:25}
 const r=imageEditGeometry(a,256,100);assert.equal(r.width,90);assert.equal(r.height,192)
 assert.deepEqual(imageEditGeometry({...a,grade:identityGrade()},256,100),r)
})
import { createPreview, previewTones } from '../src/utils/imageEditing.ts'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

test('live tone changes reuse one read, restore the native frame and invalidate on source changes',()=>{
  let reads=0, writes=0, buffers=0
  const data=(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4).fill(255)})
  const ctx={scale(){},rotate(){},translate(){},drawImage(){},
    getImageData(x,y,w,h){reads++;return data(w,h)},
    createImageData(w,h){buffers++;return data(w,h)},putImageData(){writes++}}
  const canvas={getContext:()=>ctx},source={naturalWidth:4,naturalHeight:3}
  const paint=createPreview()
  const recipe={...originalRecipe,brightness:5,grade:identityGrade()}
  recipe.grade.levels[0][4]=201
  for(let i=1;i<=36;i++) {
    const hist=paint(canvas,source,{...recipe,brightness:i},840,true)
    assert.equal(hist[1][201],12*255)
  }
  assert.deepEqual([reads,writes,buffers],[1,36,1])
  paint(canvas,source,recipe,1400)
  assert.equal(reads,2)
  assert.ok(ctx.filter.includes('105%'))
  paint(canvas,{...source},recipe,1400)
  assert.equal(reads,3)
})
test('live saturation, clipping, alpha and immutable input',()=>{
  const src=new Uint8ClampedArray([255,0,0,1,0,255,0,0,12,34,56,123])
  const out=src.slice(),table=new Float64Array(256)
  previewTones(src,out,originalRecipe,table)
  assert.deepEqual(src,out)
  previewTones(src,out,{...originalRecipe,saturation:-100},table)
  assert.deepEqual([...out.slice(0,8)],[54,54,54,1,182,182,182,0])
  assert.equal(out[11],123)
  assert.equal(src[0],255)
})
test('editor history caps at 50, undo and branch, cancel and dirty baseline',()=>{
  const code=readFileSync(new URL('../src/components/canvas/ImageEditor.tsx',import.meta.url),'utf8')
  const reducer=stripTypeScriptTypes(code.slice(code.indexOf('function editHistory('),code.indexOf('const tones =')))
  const apply=Function('recipesMatch',reducer+';return editHistory')(recipesMatch)
  let state=apply({}, {type:'load',recipe:originalRecipe})
  for(let i=1;i<=80;i++){
    state=apply(state,{type:'draft',patch:{brightness:i}})
    state=apply(state,{type:'commit'})
  }
  assert.equal(state.past.length,50)
  const saved=state.current
  for(let i=0;i<55;i++)state=apply(state,{type:'undo'})
  assert.equal(state.current.brightness,30)
  assert.equal(recipesMatch(saved,state.current),false)
  for(let i=0;i<50;i++)state=apply(state,{type:'redo'})
  assert.equal(recipesMatch(saved,state.current),true)
  state=apply(state,{type:'undo'})
  state=apply(apply(state,{type:'draft',patch:{brightness:-3}}),{type:'cancel'})
  assert.equal(state.current.brightness,79)
  state=apply(state,{type:'replace',recipe:originalRecipe})
  assert.equal(state.future.length,0)
})
