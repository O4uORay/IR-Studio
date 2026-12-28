import test from 'node:test'
import assert from 'node:assert/strict'
import {fitToolbar,readBarPosition} from '../src/utils/toolbarPosition.ts'
import {changeCharacters,readCharacters,matchImages,terms} from '../src/utils/imageCharacters.ts'
test('expanded toolbar avoids captions, falls below narrow titlebar and clamps',()=>{
 const a={width:1024,height:600,left:12,right:902,below:42}
 assert.deepEqual(fitToolbar(a,820),{x:82,y:22})
 assert.equal(fitToolbar(a,940).y,42)
 assert.deepEqual(fitToolbar(a,500,{x:9999,y:9999}),{x:512,y:546})
 assert.equal(fitToolbar(a,500,{x:500,y:5}).y,42)
 assert.equal(readBarPosition({x:Infinity,y:-1}),undefined)
 assert.equal(readBarPosition(null),undefined)
})
const ray={name:'Ray',work:'海风',id:'a',aliases:terms('阿蕾，蕾、阿蕾'),tags:['夏天'],source:'manual',status:'confirmed'}
test('characters, namesakes, combinations, manual tags and exclusions',async()=>{
 const data=readCharacters({1:[ray,{...ray,id:'b',name:'林',aliases:[],tags:[]}],2:[{...ray,work:'天空',aliases:[],tags:[]}],3:[{...ray,status:'candidate'}],4:[{...ray,status:'rejected'}]})
 const query=async word=>[...await matchImages(word,data,async q=>q==='蓝色'?[1]:[])]
 assert.deepEqual(await query('Ｒａｙ'),[1,2])
 for(const q of ['蕾','阿蕾 夏天','林 Ray','Ray + 蓝色'])assert.deepEqual(await query(q),[1])
 assert.deepEqual(await query('天空 Ray'),[2])
 assert.deepEqual(await query('未知'),[])
})
test('character edits validate all rows before publish and expose one undo',()=>{
 const data={1:[ray]}
 assert.throws(()=>changeCharacters(data,[{id:1,rows:[]},{id:2,rows:[ray,ray]}]))
 assert.deepEqual(data,{1:[ray]})
 const batch=changeCharacters(data,[{id:1,rows:[]},{id:2,rows:[ray]}])
 assert.deepEqual(batch.next,{2:[ray]})
 assert.equal(batch.undo,data)
 assert.throws(()=>readCharacters({a:[]}))
})
