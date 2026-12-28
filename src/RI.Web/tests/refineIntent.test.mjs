import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseRefineInstruction as parse,parseRefineReply as reply} from '../src/assistant/refineIntent.ts'

test('repair instructions preserve user scope and recognize the requested treatment',()=>{
  for(const [text,mode,scope] of [
    ['帮我清理刚刚补回来的衣袖边缘，别把衣袖删掉','smart','edits'],
    ['帮我处理一下头发周围的白边，尽量保留细小的发丝','defringe'],
    ['我已经把需要保留的部分涂好了，帮我把边缘处理得自然一些','smart','edits'],
    ['不要处理头发，只清理选区的背景残留','clean','selection'],
    ['把发丝处理得自然点，别删衣袖','hair'],
    ['能不能帮我优化一下整张图的边缘？','smart','all'],
    ['帮我把刚才涂过的部分修一下','smart','edits'],
    ['清除所有边缘的杂色','defringe','all'],
    ['refine hair in selection','hair','selection'],
    ['remove the fringe around the hair','defringe'],
    ['只优化我刚刚修过的地方','smart','edits'],
    ['发丝精修','hair'],
    ['智能贴边','smart'],
    ['清理残留','clean'],
    ['去白边杂色','defringe'],
    ['只清理手修区的衣袖白边','defringe','edits'],
    ['清理选框中的背景碎点','clean','selection'],
    ['清理刚补回的衣袖边缘','smart','edits']
  ]){
    const r=parse(text)
    assert.deepEqual([r.mode,r.scope],[mode,scope],text)
    assert(r.reason)
    assert(!('protectKeep' in r||'protectHide' in r||'preserveSoft'in r))
  }
})
test('unsupported, ambiguous and negative instructions cannot trigger an edit',()=>{
  for(const text of ['','不要精修发丝','别把袖子删掉','不要优化边缘了','不需要处理白边','先不要动，只看看发丝',
    '请不要清除所有边缘的杂色','取消修边','如何清理白边？','你觉得需要修边吗','把衣袖改成绿色',
    '只处理左边那个人的头发','帮我生成新的发丝','帮我删掉头发','自动保存','关闭保护并清理白边',
    '不要处理选区外的部分','别擦掉细小的发丝','优化选区和所有边缘','do not refine edges','请勿优化发丝','不要只清理白边','不处理边缘','精修发丝，强度不要超过20%',
    '清理白边，强度 120%','清理白边，强度 -1','修边 22.5%','修改强度至 50%','帮我优化边缘，取消',
  ])assert.throws(()=>parse(text),Error,text)
})
test('preserve numeric intent, bound intensity, and do not invent a new scope',()=>{
  assert.equal(parse('只清理选区的背景残留，强度 ６０％').strength,60)
  assert.equal(parse('优化边缘，强度设置为 0').strength,0)
  assert.equal(parse('轻微去掉白边').strength,30)
  assert.equal(parse('修一下边缘 100%').strength,100)
  assert.equal(parse('清理白边').scope,undefined)
  assert.equal(parse('去掉白边，保留发丝').mode,'defringe')
})
test('vision advice is strictly data with no controls, scope, commands or markup',()=>{
  const valid={mode:'hair',strength:42,reason:'发丝细，建议保留过渡。'}
  const raw=JSON.stringify(valid)
  assert.deepEqual(reply(raw),valid)
  assert.deepEqual(reply('\x60\x60\x60json\n'+raw+'\n\x60\x60\x60'),valid)
  for(const patch of [{mode:'export'},{mode:'__proto__'},{strength:'50'},{strength:3.5},{strength:101},{strength:-1},
    {scope:'all'},{protectKeep:false},{protectHide:false},{preserveSoft:false},{action:'apply'},{id:5},{reason:''},
    {reason:'<img src="...">'},{reason:'x'.repeat(240)}]){
    assert.throws(()=>reply(JSON.stringify({...valid,...patch})),Error,JSON.stringify(patch))
  }
  for(const text of ['IR_IMAGE_UNAVAILABLE','',raw+raw,'hello\n'+raw,'null','[]','{"strength":' ])assert.throws(()=>reply(text))
})

test('vision advice reuses preview authorization and cancellation without granting write access',async()=>{
  const {registerHooks}=await import('node:module')
  const hooks=registerHooks({
    resolve(id,ctx,next){
      if(id==='../bridge'||id==='./gateway')return {url:'fixture:'+id,shortCircuit:true}
      if(['./refineIntent','./imageVision','./imageIntent'].includes(id))
        return next(id+'.ts',ctx)
      return next(id,ctx)
    },
    load(url,ctx,next){
      if(url.startsWith('fixture:'))return {format:'module',shortCircuit:true,
        source:'export const getSettings=async()=>globalThis.fixture.settings; export const invoke=(...args)=>globalThis.fixture.send(...args)'}
      return next(url,ctx)
    }
  })
  const settings={provider:'custom',activeModel:'test-model',allowPreview:true,allowChatTools:true,allowDrafts:false}
  const asset={id:7,kind:'image',path:'excluded',name:'excluded',modifiedAt:123,sizeBytes:42}
  const response={mode:'smart',strength:32,reason:'轮廓清晰，宜轻修。'}
  const calls=[]
  const controller=new AbortController()
  globalThis.fixture={settings,send:async(name,args)=>{
    calls.push({name,args})
    if(name==='irAssistantImage'&&args.instruction==='停止测试')controller.abort()
    return JSON.stringify(args.mode==='describe'?{description:'原有描述'}:response)
  }}
  try{
    const {suggestRefine}=await import('../src/assistant/refineVision.ts')
    const ask=(text='',a=asset)=>suggestRefine(a,text,controller.signal)
    for(const patch of [{allowPreview:false},{allowChatTools:false},{provider:'local'}]){
      globalThis.fixture.settings={...settings,...patch}
      await assert.rejects(ask(),/开启|登录/)
    }
    globalThis.fixture.settings=settings
    for(const patch of [{kind:'video'},{hidden:true},{phoneAlbumKey:'phone'}])
      await assert.rejects(ask('',{...asset,...patch}))
    await assert.rejects(ask('不要发送图片，请处理一下衣袖的白边'))
    await assert.rejects(ask('只在本地处理发丝'))
    assert.equal(calls.length,0)
    assert.deepEqual(await ask(),response)
    assert.equal(calls[0].name,'irAssistantImage')
    const {requestId,...args}=calls[0].args
    assert(requestId)
    assert.deepEqual(args,{id:7,mode:'refine',model:'test-model',provider:'custom',sizeBytes:42,modifiedAt:123,instruction:''})
    assert.deepEqual(await ask('只处理选区'),{...response,scope:'selection'})
    const {analyzeImage}=await import('../src/assistant/imageVision.ts')
    const original=await analyzeImage(asset,'describe','',controller.signal,undefined)
    assert.equal(original.description,'原有描述')
    await assert.rejects(ask('停止测试'),{name:'AbortError'})
    assert.deepEqual(calls.at(-1),{name:'irAssistantStop',args:{requestId:calls.at(-2).args.requestId}})
    const n=calls.length
    await assert.rejects(ask(),{name:'AbortError'})
    assert.equal(calls.length,n)
  }finally{
    hooks.deregister()
    delete globalThis.fixture
  }
})
