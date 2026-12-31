import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canDownload, day, preferences, releaseNotes, releaseSession, shouldNotify } from '../src/components/canvas/releaseSession.ts'

const release={
  state:'update', version:'1.2.1',channel:'preview',bytes:2048,sha256:'af'.repeat(32),verified:true,canInstall:true,
  notes:'changelog',localizedNotes:{zh:'简体',en:'English','zh-Hant':'繁體',ja:'日本語'}
}
const now=1754000000000
const progress=(state,reason)=>({state,reason,total:2048,received:state==='downloading'?1024:2048})
function fixture(storage=new Map(),channel='preview'){
  const calls=[]
  const values={
    releaseInfo:{channel},checkStableRelease:{...release,channel},
    startReleaseDownload:progress('downloading'),releaseDownloadStatus:progress('ready'),
    cancelReleaseDownload:progress('cancelled'),applyReleaseUpdate:progress('installing')
  }
  const bridge=async(method,args)=>{
    calls.push({method,args})
    assert.ok(Object.hasOwn(values,method),method)
    const value=values[method]
    if(value instanceof Error)throw value
    return value
  }
  const session=releaseSession(bridge,()=>({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}),()=>now)
  return {session,values,calls,storage}
}
test('The host selects a channel once and previous stable preferences stay isolated from preview',async()=>{
  const previous=JSON.stringify({auto:true,last:now-2*day,later:0,skip:'1.2.1',latest:release})
  const storage=new Map([['ir-stable-release-v1',previous]])
  const {session,calls}=fixture(storage)
  await Promise.all([session.identify(),session.identify()])
  assert.equal(calls.length,1)
  assert.equal(session.read().auto,false)
  await session.check(false)
  assert.equal(calls.length,1)
  session.automatic(true)
  await session.check(false)
  assert.equal(session.read().notice,true)
  session.remind(true)
  assert.equal(storage.get('ir-stable-release-v1'),previous)
  const stable=fixture(storage,'stable').session
  await stable.identify()
  assert.equal(stable.read().skip,'1.2.1')
  assert.equal(stable.read().auto,true)
  assert.equal(stable.read().latest,undefined)
  assert.deepEqual(preferences('broken'),{auto:false,last:0,later:0})
})
test('Skipping survives restart. A manual check can still reveal the skipped release',async()=>{
  const {session,storage}=fixture()
  await session.identify()
  session.automatic(true)
  await session.check(true)
  session.remind(true)
  const restored=fixture(storage)
  await restored.session.identify()
  assert.equal(restored.session.read().skip,'1.2.1')
  await restored.session.check(false)
  assert.equal(restored.session.read().notice,false)
  await restored.session.check(true)
  assert.equal(restored.session.read().manual,true)
  restored.values.checkStableRelease={...release,version:'1.2.2'}
  await restored.session.check(false)
  assert.equal(restored.session.read().notice,true)
  assert.deepEqual(Object.keys(JSON.parse(storage.get('ir-preview-release-v1'))).sort(),['auto','last','later','skip'])
})
test('Later defers only the selected release for a day, silent failures never show an alert',async()=>{
  const {session,values}=fixture()
  await session.identify()
  session.automatic(true)
  await session.check(true)
  session.remind(false)
  assert.equal(shouldNotify(session.read(),'1.2.1',now+day-1),false)
  assert.equal(shouldNotify(session.read(),'1.2.1',now+day),true)
  assert.equal(shouldNotify(session.read(),'1.2.2',now+1),true)
  values.checkStableRelease=new Error('offline')
  await session.check(false)
  assert.equal(session.read().notice,false)
  assert.equal(session.read().latest.state,'offline')
  assert.equal(session.read().checking,false)
})
test('Localized notes keep the language fallback order and do not change the signed fields',()=>{
  for(const [locale,note] of Object.entries(release.localizedNotes))assert.equal(releaseNotes(release,locale),note)
  const minimal={...release,localizedNotes:{zh:'说明',en:'Notes'}}
  assert.equal(releaseNotes(minimal,'ja'),'Notes')
  assert.equal(releaseNotes(minimal,'zh-Hant'),'说明')
  assert.equal(releaseNotes({...release,localizedNotes:undefined},'en'),'changelog')
})
test('Bad signature, channel, checksum or package description cannot start a download',async()=>{
  assert.equal(canDownload(release,'preview'),true)
  for(const changes of [{verified:false},{canInstall:false},{channel:'stable'},{sha256:'x'.repeat(64)},{sha256:'a'},
    {bytes:-8},{bytes:0},{version:''},{state:'invalid'},{state:'unconfigured'}]){
    const {session,values,calls}=fixture()
    await session.identify()
    values.checkStableRelease={...release,...changes}
    await session.check(true)
    await session.command('download')
    await session.command('install',async()=>true)
    assert.deepEqual(calls.map(c=>c.method),['releaseInfo','checkStableRelease'])
  }
})
test('A delayed progress response cannot undo cancellation. Retry requests only the checked version',async()=>{
  const {session,values,calls}=fixture()
  await session.identify()
  await session.check(true)
  await session.command('download')
  let resolve
  values.releaseDownloadStatus=new Promise(done=>{resolve=done})
  const old=session.refresh()
  await session.command('cancel')
  resolve(progress('ready'))
  await old
  assert.equal(session.read().progress.state,'cancelled')
  await session.command('download')
  assert.equal(calls.filter(x=>x.method==='startReleaseDownload').length,2)
  assert.deepEqual(calls.at(-1).args,{version:release.version})
})
test('Corrupted download stays blocked. Only a verified retry and successful flush can request restart',async()=>{
  const {session,values,calls}=fixture()
  await session.identify()
  await session.check(true)
  await Promise.all([session.command('download'),session.command('download')])
  assert.equal(calls.filter(x=>x.method==='startReleaseDownload').length,1)
  values.releaseDownloadStatus=progress('failed','integrity')
  await session.refresh()
  await session.command('install',async()=>true)
  assert.equal(session.read().progress.reason,'integrity')
  assert.equal(calls.some(x=>x.method==='applyReleaseUpdate'),false)
  values.startReleaseDownload=progress('ready')
  await session.command('download')
  await session.command('install',async()=>false)
  assert.equal(session.read().progress.reason,'busy')
  assert.equal(calls.some(x=>x.method==='applyReleaseUpdate'),false)
  await session.command('install',async()=>{calls.push({method:'flush'});return true})
  assert.deepEqual(calls.slice(-2),[{method:'flush'},{method:'applyReleaseUpdate',args:{version:release.version}}])
  assert.equal(session.read().progress.state,'installing')
})
