import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  entryState,nextPickerOrder,countSelected,emptyChoice,changeChoice,coveredByFolder,folderState,planExclusions,replaceOmissions,
  updateExclusions,quickDirectoryReason,currentCount,isAddMode,selectionRange,IMPORT_PAGE_SIZE,knownSelectionCount,mixedSources
} from '../src/utils/importSelection.ts'

const travel={id:'p',name:'旅行',kind:'folder'}
const media=(id,name,ancestorIds)=>({id,name,ancestorIds,kind:name.endsWith('.mp4')?'video':'image'})
const wave=media('v','浪.mp4',['sea','p'])
const outside=media('out','封面.jpg',['q'])
const source=[media('trip','封面.jpg',['p']),media('voice','旁白.mp3',['p']),wave,media('sea-photo','封面.jpg',['sea','p']),outside]
const active=c=>source.filter(e=>!c.omitted.has(e.id)&&(c.sources.has(e.id)||coveredByFolder(c,e))).map(e=>e.id)
test('five distinct candidates with either input order, pin survives turning off recursion and unchecking travel',()=>{
 const first=changeChoice(changeChoice(emptyChoice(),[travel],'toggle'),[wave,outside],'pin')
 const second=changeChoice(changeChoice(emptyChoice(),[wave,outside],'toggle'),[travel],'toggle')
 for(const item of [first,second]){
  assert.deepEqual(active(item),['trip','voice','v','sea-photo','out'])
  const direct={...item,recursive:false}
  assert.deepEqual(active(direct),['trip','voice','v','out'])
  const detached=changeChoice(direct,[travel],'toggle')
  assert.deepEqual(active(detached),['v','out'])
  assert.equal(folderState(detached,travel),'mixed')
 }
})
test('exclusions survive a new index order, filtering never reinstates the removed movie',()=>{
 const selected=changeChoice(emptyChoice(),[travel,wave,outside],'select')
 const omit=replaceOmissions(selected.omitted,active(selected),new Set([2]))
 const otherOrder=['v','voice','sea-photo','out','trip']
 assert.deepEqual([...planExclusions(otherOrder,omit)],[0])
 assert.equal(countSelected([0,1,2,3,4],planExclusions(otherOrder,omit)),4)
 assert.equal(countSelected([0],planExclusions(otherOrder,omit)),0)
 const choice={...selected,omitted:omit}
 assert.deepEqual(active(choice),['trip','voice','sea-photo','out'])
 assert.equal(active(changeChoice(choice,[wave],'toggle')).length,5)
})
test('36 item preview page and filter actions span the complete ordered selection',()=>{
 const rows=Array.from({length:44},(_,i)=>i)
 assert.equal(IMPORT_PAGE_SIZE,36)
 const pictures=rows.slice(0,40)
 const range=selectionRange(pictures,38,34)
 assert.deepEqual(range,[34,35,36,37,38])
 assert.deepEqual(selectionRange(pictures,93,5),[5])
 const excluded=updateExclusions(new Set(),pictures,'invert')
 assert.equal(countSelected(rows,excluded),4)
 assert.equal(countSelected(rows,updateExclusions(excluded,pictures,'yes')),44)
})
test('a folder or a file is immediately actionable and the request only carries issued IDs',()=>{
 const entry={...travel,path:'C:/not-a-input',url:'display-only'}
 const choice=changeChoice(emptyChoice(),[entry],'toggle')
 assert.equal(knownSelectionCount(choice),undefined)
 assert.deepEqual(mixedSources(choice,false),{ids:['p'],current:false,omitted:[]})
 const withOmission=changeChoice(changeChoice(choice,[wave],'uncheck'),[outside],'select')
 assert.deepEqual(mixedSources(withOmission,false),{ids:['p','out'],current:false,omitted:['v']})
 assert.deepEqual(mixedSources(choice,true),{ids:['p'],current:true,omitted:[]})
 assert.equal(knownSelectionCount(changeChoice(withOmission,[travel],'remove')),1)
 assert.equal(knownSelectionCount(changeChoice(emptyChoice(),[wave,outside],'select')),2)
})
test('ordinary folders do not wait for a recursive probe, regardless of search results',()=>{
 const base={hasFolders:true,hasMedia:false,entries:[travel],errors:0}
 for(const reason of ['root','recent','denied','empty','changed'])assert.equal(quickDirectoryReason({...base,reason},true),reason)
 assert.equal(quickDirectoryReason(base,true),undefined)
 assert.equal(quickDirectoryReason(base,false),'empty')
 assert.equal(quickDirectoryReason({...base,hasFolders:false},true),'empty')
 assert.equal(quickDirectoryReason({...base,hasMedia:true},false),undefined)
 const page={...base,hasMedia:true,entries:[outside,travel]}
 assert.equal(currentCount(page,true,new Map(),true),undefined)
 assert.equal(currentCount(page,true,new Map([['p',{count:4,hasChildren:false}]]),true),5)
 assert.equal(currentCount(page,false,new Map(),true),1)
 assert.equal(currentCount(page,false,new Map(),false),undefined)
})
test('existing preference values remain valid, mixed is additive, unknown values are not modes',()=>{
 for(const mode of ['files','dialog','direct','mixed'])assert.ok(isAddMode(mode))
 for(const input of ['folder','drop',false,{},null,undefined])assert.equal(isAddMode(input),false)
})


test('changing column starts ascending, repeated header reverses even after paging',()=>{
 let order={sort:'name',descending:false,offset:36}
 for(const column of ['modified','type','size','name']){
  order=nextPickerOrder(order,column)
  assert.deepEqual(order,{sort:column,descending:false})
  order=nextPickerOrder(order,column)
  assert.deepEqual(order,{sort:column,descending:true})
 }
})

test('Shift from a folder to media follows the rendered order in both directions',()=>{
 const ordered=[travel,outside,wave]
 const from=selectionRange(ordered,wave,travel)
 assert.deepEqual(from,ordered)
 const picked=changeChoice(emptyChoice(),from,'select')
 for(const entry of ordered)assert.equal(entryState(picked,entry),true)
 const removed=changeChoice(picked,[wave],'uncheck')
 assert.equal(entryState(removed,wave),false)
 assert.equal(entryState(removed,travel),true)
 assert.equal(entryState(removed,outside),true)
 const restored=changeChoice(removed,[wave],'select')
 assert.equal(entryState({...restored,recursive:false},wave),true)
 assert.equal(changeChoice(restored,ordered,'uncheck').sources.size,0)
})

test('consecutive body clicks are additive and clearing the current page respects parent scope',()=>{
 let choice=emptyChoice()
 for(const row of [travel,outside,outside])choice=changeChoice(choice,[row],'toggle')
 assert.equal(entryState(choice,outside),false)
 assert.equal(entryState(choice,wave),true)
 assert.equal(entryState(changeChoice(choice,[wave],'uncheck'),wave),false)
})
