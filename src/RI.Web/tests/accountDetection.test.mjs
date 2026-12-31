import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'

const url=new URL('../src/assistant/AccountControls.tsx', import.meta.url)
const {code}=await transformWithOxc(readFileSync(url,'utf8'),fileURLToPath(url),{jsx:{runtime:'automatic'}})
const hooks=registerHooks({
  resolve(name,ctx,next){
    if(name==='./AccountLogos') return next(name+'.ts',ctx)
    if(['./gateway','../utils/uiLanguage','../bridge'].includes(name))
      return {url:'test-ui:'+name,shortCircuit:true}
    return next(name,ctx)
  },
  load(name,ctx,next){
    if(name===url.href)return {format:'module',source:code,shortCircuit:true}
    if(name.startsWith('test-ui:'))return {format:'module',shortCircuit:true,source:
      'export const tr=s=>s; export const useInterfaceLanguage=()=>globalThis.fixture.lang; export const useAssistant=()=>({signingIn:false}); export const account=()=>{throw Error("unexpected")}; export const invoke=(...args)=>globalThis.fixture.send(...args)'}
    return next(name,ctx)
  }
})
const {AccountControls}=await import(url)
const {account}=await import('../src/assistant/gateway.ts')
hooks.deregister()
const ids=['codex','antigravity','claude']
const settings={provider:'local',activeModel:'',activeAccount:'',accounts:ids.map(id=>({id,available:false,connected:false,availabilityState:'missing'})),models:[]}
function render(accounts,lang='zh',dirty=false){
  globalThis.fixture={lang}
  return renderToStaticMarkup(createElement(AccountControls,{current:{...settings,accounts},pending:false,dirty,perform:()=>{}}))
}

test('missing clients have separate official site and host file picker actions without a login button',()=>{
  const html=render(settings.accounts)
  for(const id of ids){
    assert(html.includes('data-ai-install="'+id+'"'))
    assert(html.includes('data-ai-locate="'+id+'"'))
    assert(html.includes('data-client-logo="'+id+'"'))
  }
  for(const badge of ['CX','AG','CC'])assert.ok(html.includes('%3E'+badge+'%3C'))
  assert.doesNotMatch(html,/data:image\/svg\+xml;base64,/)
  assert.match(html,/刷新检测/)
  assert.match(html,/前往官网/)
  assert.doesNotMatch(html,/data-ai-login|data-ai-auto|反重力|type="file"|href="https?:/)
})
test('discovery shows CLI, desktop-only and invalid manual install states independently',()=>{
  const list=[{...settings.accounts[0],available:true,availabilityState:'ready'},
    {...settings.accounts[1],availabilityState:'desktop'},
    {...settings.accounts[2],manual:true,availabilityState:'invalid'}]
  const html=render(list)
  assert.match(html,/data-ai-login="codex"/)
  assert.match(html,/未找到 agy.exe/)
  assert.match(html,/程序未通过验证/)
  assert.match(html,/data-ai-auto="claude"/)
  assert.doesNotMatch(html,/data-ai-login="antigravity"|data-ai-install="codex"/)
  assert.match(render(list,'en'),/Desktop app detected. Missing agy.exe/)
  assert.match(render(list,'zh',true),/data-ai-locate="codex" disabled/)
})
test('signed-in clients require disconnect before changing the executable',()=>{
  const html=render(settings.accounts.map(a=>({...a,available:true,connected:true,manual:true})))
  assert.match(html,/data-ai-logout="claude"/)
  assert.doesNotMatch(html,/data-ai-locate|data-ai-auto|data-ai-install/)
})
test('locate and auto are routed only by client id and never send a path to the host',async()=>{
  const calls=[]
  globalThis.fixture={send:async (method,args)=>{if(method==='irAssistantAccount')calls.push(args);return settings}}
  for(const id of ids)for(const action of ['locate','auto']){
    await account(action,id,'ignored.exe')
    assert.deepEqual(calls.at(-1),{action,id})
  }
  await account('refresh')
  assert.deepEqual(calls.at(-1),{action:'refresh'})
  await account('model','codex','chosen')
  assert.deepEqual(calls.at(-1),{action:'model',id:'codex',model:'chosen'})
})
