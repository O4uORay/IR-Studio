import assert from 'node:assert/strict'
import {test} from 'node:test'
import {availableWeights,buildCatalog,chooseWeight,emptyChoices,findFamily,previewSample,visibleFamilies,weightPatch} from '../src/utils/fontCatalog.ts'
import {canvasFont,weightOf,fontStack,primaryFamily,builtins,resolveBundledFamily} from '../src/utils/fontRender.ts'
import {fresh,newClip,serialize,parseProject,addCaption} from '../src/components/canvas/cut/project.ts'
const face=(family,name,weights=[400,700],cjk=false)=>({family,name,weights,aliases:[name,family],italic:false,cjk,latin:true})
const ui=face('Microsoft YaHei UI','Microsoft YaHei UI',[290,400,700],true)
const actual=[ui,face('SimSun','宋体',[400],true),face('Georgia','Georgia'),face('Source Han Sans VF','源ノ角ゴシック VF')]
const rows=buildCatalog(actual)

test('editor font list starts unfiltered, combines duplicate bundled and local families',()=>{
  assert.equal(rows.length,5)
  assert.equal(visibleFamilies(rows,'all','',emptyChoices).length,5)
  assert.equal(rows.filter(f=>f.bundled).length,2)
  assert.ok(visibleFamilies(rows,'cjk','',emptyChoices).every(f=>f.cjk))
  assert.equal(visibleFamilies(rows,'latin','',emptyChoices).length,5)
  assert.equal(visibleFamilies(rows,'all','missing font',emptyChoices).length,0)
})
test('matches Chinese, English, localized aliases and multi-term names',()=>{
  assert.equal(visibleFamilies(rows,'all','微软雅黑 ui',emptyChoices)[0].family,ui.family)
  assert.equal(visibleFamilies(rows,'all','微 软 雅 黑',emptyChoices)[0].family,ui.family)
  assert.equal(visibleFamilies(rows,'all','Microsoft yaHEI',emptyChoices)[0].family,ui.family)
  assert.equal(findFamily(rows,'宋体').family,'SimSun')
  assert.equal(findFamily(rows,'源ノ角ゴシック VF').family,'Source Han Sans VF')
  assert.equal(findFamily(rows,'Uninstalled family 01'),undefined)
})
test('recents and favorites preserve requested order without fabricating missing fonts',()=>{
  const prefs={favorites:['Missing','Georgia'],recent:['SimSun','Georgia','Missing'],revision:1}
  assert.deepEqual(visibleFamilies(rows,'favorites','',prefs).map(x=>x.family),['Georgia'])
  assert.deepEqual(visibleFamilies(rows,'recent','',prefs).map(x=>x.family),['SimSun','Georgia'])
  assert.equal(visibleFamilies(rows,'recent','Georgia',prefs).length,1)
})
test('different preview strings when font lacks Han text coverage',()=>{
  assert.equal(previewSample(ui,'传统的故事'),'传统的故事')
  assert.equal(previewSample(actual[2],'传统的故事'),'Aa Bb 0123')
  assert.equal(previewSample(actual[2],'Look at me'),'Look at me')
})
test('weights honor real faces, variable ranges and arbitrary valid weight',()=>{
  assert.deepEqual(availableWeights(ui),[290,400,700])
  assert.equal(chooseWeight(ui,295),290)
  const vf=findFamily(rows,'Source Han Sans SC VF')
  assert.deepEqual(vf.variable,[250,900])
  assert.equal(chooseWeight(vf,636),636)
  assert.equal(chooseWeight(vf,100),250)
  assert.equal(chooseWeight(vf,1000),900)
  assert.deepEqual(weightPatch('SimSun',400),{fontFamily:'SimSun',fontWeight:400,bold:false})
  assert.equal(weightPatch('Georgia',700).bold,true)
})
test('old bold flag still resolves and CSS stacks preserve fallback order',()=>{
  assert.equal(weightOf({bold:true}),700)
  assert.equal(weightOf({bold:false}),400)
  assert.equal(weightOf({bold:true,fontWeight:440}),440)
  assert.equal(primaryFamily('Georgia, "Noto Serif SC", serif'),'Georgia')
  assert.equal(fontStack('Georgia, "Noto Serif SC", serif'),'"Georgia", "Noto Serif SC", serif')
  assert.equal(canvasFont({fontFamily:'Microsoft YaHei UI',italic:true,fontWeight:625},42),'italic 625 42px "Microsoft YaHei UI", sans-serif')
})
test('title and subtitle remain independent after load; a missing face is preserved',()=>{
 const p=fresh(),s=p.sequences[0]
 const c=newClip(s,'text',0)
 s.clips=[c];s.subtitles=[addCaption(s,0)]
 assert.equal(weightOf(parseProject(serialize(p)).sequences[0].clips[0].text),c.text.bold?700:400)
 Object.assign(c.text,weightPatch('Missing family',632))
 Object.assign(s.subStyle,weightPatch('Georgia',400))
 const loaded=parseProject(serialize(p)).sequences[0]
 assert.equal(loaded.clips[0].text.fontFamily,'Missing family')
 assert.equal(loaded.clips[0].text.fontWeight,632)
 assert.equal(loaded.subStyle.fontFamily,'Georgia')
 assert.equal(loaded.subStyle.fontWeight,400)
 for(const bad of [0,1001,-1,755.5,'bold',null]){
   c.text.fontWeight=bad
   assert.throws(()=>parseProject(serialize(p)))
   c.text.fontWeight=400;s.subStyle.fontWeight=bad
   assert.throws(()=>parseProject(serialize(p)))
   s.subStyle.fontWeight=700
 }
})

test('Two offline fonts, with a read-only alias for regional sans in archived projects',()=>{
  const old='Source Han Sans SC VF'
  const canonical='Source Han Sans VF'
  assert.deepEqual(builtins.map(f=>f.file),['SourceHanSans-VF.ttf','SourceHanSerif-VF.otf'])
  assert.equal(resolveBundledFamily('SourceHanSansSC-VF'),canonical)
  assert.equal(resolveBundledFamily('思源黑体 简体 VF'),canonical)
  assert.equal(resolveBundledFamily('Source Han Sans SC'),'Source Han Sans SC')
  assert.equal(primaryFamily(old),canonical)
  assert.equal(fontStack('"'+old+'", Georgia, serif'),'"'+canonical+'", "Georgia", serif')
  assert.equal(findFamily(rows,old).family,canonical)
  const pref={...emptyChoices,favorites:[old,canonical,'Georgia']}
  assert.deepEqual(visibleFamilies(rows,'favorites','',pref).map(f=>f.family),[canonical,'Georgia'])
  assert.equal(pref.favorites[0],old)
  const p=fresh(),s=p.sequences[0]
  s.clips=[newClip(s,'text',0)]
  s.clips[0].text.fontFamily=old
  const loaded = parseProject(serialize(p)).sequences[0].clips[0].text
  assert.ok(canvasFont(loaded,26).includes('"'+canonical+'"'))
  assert.equal(loaded.fontFamily,old)
})
