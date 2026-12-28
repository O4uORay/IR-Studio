import {test} from 'node:test'
import assert from 'node:assert/strict'
import {localImageIntent as route,parseImageReply} from '../src/assistant/imageIntent.ts'
test('per-picture local intent never needs a model for cutout and palette',()=>{
 for(const s of ['帮我把这个人物抠出来，背景透明，尽量保留头发和帽子的细节','把人物抠出来，请保留头发细节','背景透明','把背景去掉','把这张图的背景变透明','把里面的人物单独提取出来','抠图','请帮我去掉背景','能不能帮我抠图？','remove the background']){
  assert.deepEqual([route(s).cutout,route(s).vision],[true,false],s)
 }
 assert.deepEqual([route('提取主色').palette,route('提取主色').vision],[true,false])
})
test('questions, refusal and selective-object requests',()=>{
 for(const s of ['描述这幅图，不要抠图','你觉得适合抠图吗？','为什么要抠图','抠图怎么操作','不用去掉背景，分析画风'])assert(!route(s).cutout,s)
 for(const s of ['不要抠图','不用去掉背景','不用提取主色'])assert(!route(s).vision&&!route(s).cutout,s)
 for(const s of ['只抠帽子','只抠出帽子','帮我把猫抠出来','只保留左边的人，去掉背景','cut out only the hat'])assert(route(s).unsupported,s)
 for(const s of ['帮我分析并抠图','抠出人物并给她生成标签','先抠图，顺便识别下角色'])assert(route(s).cutout&&route(s).vision,s)
})
test('structured AI proposals never bring back a command or an id',()=>{
 const r=parseImageReply('模型结果\n'+JSON.stringify({id:123,path:'not-a-target',action:'cutout',tags:[' 雪 ','雪',1],characters:[{name:'未知'},{name:'R',work:'W'}]}))
 assert.deepEqual(r.tags,['雪']);assert.deepEqual(r.characters,[{name:'R',work:'W'}])
 assert(!('action'in r||'id'in r||'path'in r))
 assert.throws(()=>parseImageReply('IR_IMAGE_UNAVAILABLE'))
 assert.throws(()=>parseImageReply('{"tags":'))
 assert.equal(parseImageReply('**普通文本**').answer,'**普通文本**')
})
