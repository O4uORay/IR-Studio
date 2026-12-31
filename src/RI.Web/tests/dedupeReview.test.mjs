import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyCopies, assign, canShow, firstKind, folder, groupLimit, memberLimit,
  omit, pageCount, pixels, reviewLimit, selectionPaths, toggle
} from '../src/dedupe/reviewModel.ts'

const photo=(id,path='D:\\旅行\\'+id+'.png')=>({id,path,width:1200,height:900})
const group=(kind,keep)=>({kind,keep:photo(keep)})
const exact=group('exact',1), other=group('exact',101), visual=group('visual',201)

test('manual picks track the keeper and kind without mutating previous selections',()=>{
  const source=new Map()
  const keep=toggle(source,exact,1)
  const both=toggle(keep,visual,202)
  assert.equal(source.size,0)
  assert.deepEqual([...keep],[[1,{kind:'exact',keep:true}]])
  assert.deepEqual(both.get(202),{kind:'visual',keep:false})
  assert.deepEqual(toggle(both,exact,1),new Map([[202,{kind:'visual',keep:false}]]))
  assert.equal(both.size,2)
})

test('group action drops its keeper, retains unrelated groups and includes off-page copies once',()=>{
  let manual=toggle(new Map(),exact,1)
  manual=toggle(manual,other,101)
  manual=toggle(manual,visual,201)
  const copies=Array.from({length:memberLimit+2},(_,i)=>i+2)
  const result=applyCopies(manual,'exact',[1,...copies,2],exact)
  assert.equal(result.has(1),false)
  assert.deepEqual(result.get(101),manual.get(101))
  assert.deepEqual(result.get(201),manual.get(201))
  assert.deepEqual([...result.keys()],[101,201,...copies])
  assert.deepEqual(result.get(copies.at(-1)),{kind:'exact'})
  assert.deepEqual([...manual.keys()],[1,101,201])
})

test('kind action replaces that entire scope and review removals survive page boundaries',()=>{
  let manual=toggle(new Map(),exact,1)
  manual=toggle(manual,other,101)
  manual=toggle(manual,exact,99)
  manual=toggle(manual,visual,201)
  const copies=Array.from({length:reviewLimit+3},(_,i)=>i+2)
  const all=applyCopies(manual,'exact',copies)
  assert.deepEqual([...all.keys()],[201,...copies])
  const trimmed=omit(all,new Set([copies[0],copies[reviewLimit],-1]))
  assert.equal(trimmed.size,all.size-2)
  assert.equal(trimmed.has(copies[reviewLimit]),false)
  assert.equal(all.has(copies[reviewLimit]),true)
  assert.deepEqual([...applyCopies(trimmed,'exact',[]).keys()],[201])
  assert.deepEqual([...applyCopies(trimmed,'visual',[202]).keys()],[...trimmed.keys()].slice(1).concat(202))
})

test('path and ID must agree, and unavailable or protected originals are never exposed',()=>{
  const a=photo(1,'C:\\旅行\\照片.jpg'),b=photo(2,'E:\\旅行\\照片.jpg')
  const hidden={...photo(3),hidden:true},protectedFile=photo(4)
  const assets=new Map([a,b,hidden,protectedFile].map(item=>[item.path,item]))
  const excluded=new Set([4])
  assert.equal(canShow(a,assets,excluded),a)
  assert.equal(canShow(b,assets,excluded),b)
  for(const bad of [photo(1,b.path),photo(1,'C:\\其他\\照片.jpg'),hidden,protectedFile])
    assert.equal(canShow(bad,assets,excluded),undefined)
  assert.deepEqual(selectionPaths(new Set([1,2,3,4,999]),assets,excluded),new Set([a.path,b.path]))
  assert.deepEqual(selectionPaths(new Set([2]),assets,excluded),new Set([b.path]))
})

test('folder labels preserve the drive root and handle mixed separators',()=>{
  assert.equal(folder(photo(1,'C:\\照片.jpg')),'C:\\')
  assert.equal(folder(photo(1,'E:/旅行\\夜晚/照片.jpg')),'E:/旅行\\夜晚')
  assert.equal(folder(photo(1,'照片.jpg')),'')
  assert.equal(pixels(photo(1)),1080000)
})

test('group, member and review pagination retain a first page and count partial pages',()=>{
  assert.deepEqual([groupLimit,memberLimit,reviewLimit],[16,32,40])
  for(const limit of [groupLimit,memberLimit,reviewLimit]){
    assert.equal(pageCount(0,limit),1)
    assert.equal(pageCount(limit,limit),1)
    assert.equal(pageCount(limit+1,limit),2)
    assert.equal(pageCount(2*limit,limit),2)
    assert.equal(pageCount(2*limit+1,limit),3)
  }
})

test('prefer the active group kind until only the other kind remains',()=>{
  const both={groups:7,exact:5,visual:2}
  assert.equal(firstKind(both),'exact')
  assert.equal(firstKind(both,'visual'),'visual')
  assert.equal(firstKind({groups:2,exact:0,visual:2}),'visual')
  assert.equal(firstKind({groups:5,exact:5,visual:0},'visual'),'exact')
  assert.equal(firstKind({groups:0,exact:0,visual:0},'visual'),'visual')
})

test('comparison swaps opposite picks without duplicate frames and preserves the off-page side',()=>{
  const a=photo(1),b=photo(2),c=photo(memberLimit+1)
  const pair=Object.freeze([a,b])
  assert.equal(assign(pair,0,{...a}),pair)
  assert.equal(assign(pair,1,{...b}),pair)
  assert.deepEqual(assign(pair,0,b),[b,a])
  assert.deepEqual(assign(pair,1,a),[b,a])
  assert.deepEqual(assign(pair,0,c),[c,b])
  assert.deepEqual(assign(pair,1,c),[a,c])
  assert.deepEqual(pair,[a,b])
})
