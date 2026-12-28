import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'

const [playwrightModule, edgeOrPort, scratchArg, phase = 'exercise'] = process.argv.slice(2)
const scratch = resolve(scratchArg)
const scratchRoot = resolve('../../.tmp-test')
if (!scratch.startsWith(scratchRoot + '\\')) throw Error('Use a fresh project .tmp-test subdirectory')
await mkdir(scratch, { recursive: true })
const { chromium } = await import(pathToFileURL(playwrightModule).href)
let server, browser, page
const packaged = /^\d+$/.test(edgeOrPort)
const prefix = 'IR-E2E-'
const A = prefix + 'A', B = prefix + 'B'
const imageGroup = prefix + '图集'
const sample = ['ir-e2e-ai.png','ir-e2e-plain.png','ir-e2e-video.mp4','ir-e2e-audio.wav']
const card = i => page.locator('.cs-gallery-card[data-asset-path$="' + sample[i] + '"]')
const button = name => page.getByRole('button', { name, exact: true })
const dialog = () => page.getByRole('dialog').filter({has:page.locator('h2')}).last()
const currentFolder = () => page.locator('.cs-folder-row[role="button"]').filter({hasText:'ir-e2e-folder'})
const activeMenu = () => page.locator('.cs-context-menu:not(.cs-context-submenu)').last()
async function selectCard(i, additive = false) {
  await card(i).dispatchEvent('click',{ctrlKey:additive,detail:1})
}
async function contextCard(i) {
  await card(i).evaluate(el=>{
    const r=el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,button:2,clientX:r.left+30,clientY:r.top+30}))
  })
}
async function addTo(i, target, media = false) {
  await contextCard(i)
  await page.getByRole('menuitem',{name:media?'添加到子分类':'添加到分类相册',exact:true}).hover()
  await page.locator('.cs-context-submenu button').filter({has:page.locator('.cs-menu-label-ellipsis').filter({hasText:new RegExp('(?:^| / )'+target+'$')})}).click()
}
async function createGroup(name, parent) {
  if (parent) {
    await side(parent).hover()
    await button('在'+parent+'下新建子分类').click()
  }
  else await page.locator('button[aria-label="新建分类相册"]').click()
  await dialog().locator('input').fill(name)
  await dialog().getByRole('button',{name:parent?'创建分类':'创建相册',exact:true}).click()
  await side(name).waitFor()
}
async function checkNames(indices) {
  await count(indices.length)
  for(const i of indices) assert.equal(await card(i).count(),1,sample[i])
}
async function checkCounter(name, n) {
  assert.equal(await side(name).locator('.cs-side-count').innerText(),String(n),name)
}
async function exercise() {
  await side('全部素材').click()
  await checkNames([0,1,2,3])
  for (const [root, i] of [['图像',0],['视频',2],['音频',3]]) {
    const name=prefix+root
    await createGroup(name,root)
    await side(name).click({button:'right'})
    await activeMenu().getByText('重命名子分类',{exact:true}).click()
    await dialog().locator('input').fill(name+'组')
    await dialog().getByText('保存名称',{exact:true}).click()
    const group=name+'组'
    await side(root).click()
    await addTo(i,group,true)
    await checkNames(root==='图像'?[0,1]:[i])
    await checkCounter(group,1)
    await side(group).click()
    await checkNames([i])
    await contextCard(i)
    await page.getByText('从此分类移除',{exact:true}).click()
    await checkNames([])
    await side(group).click({button:'right'})
    await activeMenu().getByText('删除子分类',{exact:true}).click()
    await dialog().getByRole('button',{name:'删除子分类',exact:true}).click()
    assert.equal(await side(group).count(),0)
    await side(root).click()
    await checkNames(root==='图像'?[0,1]:[i])
  }
  await createGroup(imageGroup,'图像')
  await createGroup(prefix+'嵌套',imageGroup)
  await currentFolder().click()
  await checkNames([0,1,2,3])
  await selectCard(0)
  await selectCard(1,true)
  await selectCard(2,true)
  await addTo(0,imageGroup,true)
  await checkNames([0,1,2,3])
  await checkCounter(imageGroup,2)
  await side(imageGroup).click()
  await checkNames([0,1])
  await selectCard(0)
  await selectCard(1,true)
  await contextCard(0)
  await page.getByText('从此分类移除',{exact:true}).click()
  await checkNames([])
  await currentFolder().click()
  await addTo(0,imageGroup,true)
  await createGroup(A)
  await createGroup(B)
  await currentFolder().click()
  await selectCard(0)
  await selectCard(1,true)
  await addTo(0,A)
  await checkNames([0,1,2,3])
  await side(A).click()
  await checkNames([0,1])
  await contextCard(0)
  await page.getByRole('menuitem',{name:'添加到分类相册',exact:true}).hover()
  await page.getByText('新建分类相册并添加…',{exact:true}).click()
  await dialog().locator('input').fill(prefix+'新相册')
  await dialog().getByText('创建相册',{exact:true}).click()
  await checkNames([0,1])
  await checkCounter(prefix+'新相册',1)
  const started=performance.now()
  await addTo(0,B)
  await checkCounter(B,1)
  console.log('ALBUM_ADD_MS',Math.round(performance.now()-started))
  await checkNames([0,1])
  await selectCard(0)
  await selectCard(1,true)
  await addTo(0,B)
  await checkCounter(B,2)
  await checkNames([0,1])
  await side(B).click()
  await checkNames([0,1])
  await contextCard(1)
  await page.getByText('从此分类相册移除',{exact:true}).click()
  await checkNames([0])
  await side(A).click()
  await checkNames([0,1])
  await currentFolder().click()
  await checkNames([0,1,2,3])
  const lock=page.locator('.cs-sidebar-bottom button[aria-label="私密相册"]')
  assert.equal(await lock.innerText(),'')
  assert.equal(await side('私密相册').count(),0)
  assert.equal(await page.locator('.cs-sidebar').getByText('AI 创作库',{exact:true}).count(),0)
  await contextCard(3)
  await activeMenu().getByText('隐藏到私密相册',{exact:true}).click()
  await side('全部素材').click()
  await checkNames([0,1,2])
  for (const cancel of ['取消','Escape','shade','确定']) {
    await lock.click()
    await dialog().getByText('确认要切换至私密相册吗？',{exact:true}).waitFor()
    await checkNames([0,1,2])
    if(cancel==='Escape') await page.keyboard.press('Escape')
    else if(cancel==='shade') await dialog().click({position:{x:4,y:4}})
    else await dialog().getByRole('button',{name:cancel,exact:true}).click()
    await dialog().waitFor({state:'hidden'})
    await checkNames(cancel==='确定'?[3]:[0,1,2])
  }
  await contextCard(3)
  await activeMenu().getByText('从私密相册恢复',{exact:true}).click()
  await side('全部素材').click()
  await checkNames([0,1,2,3])
  await button('更多工具操作').click()
  await page.getByRole('menuitem',{name:'仅看 AI 素材'}).click()
  await checkNames([0])
  await selectCard(0)
  const copy=page.locator('button[title*="一键复制"]').filter({hasText:'双拼'})
  await copy.click()
  await page.getByText('已复制',{exact:true}).filter({visible:true}).first().waitFor()
  await page.getByText('已复制 双拼 Prompt',{exact:true}).first().waitFor({state:'attached'})
  if(!packaged) assert.match(await page.evaluate(()=>window.lastCopied),/portrait, studio light/)
  await button('更多工具操作').click()
  await page.getByRole('menuitem',{name:'显示全部素材'}).click()
  await checkNames([0,1,2,3])
  await selectCard(1)
  await page.waitForFunction(()=>![...document.querySelectorAll('.cs-section-head-left')].some(el=>el.textContent.includes('ComfyUI 生成信息')))
  await button('收起图像').click()
  await button('展开图像').waitFor()
  await page.waitForTimeout(650)
  console.log('CATEGORY_EXERCISE_PASS')
}
async function verify() {
  await button('展开图像').waitFor()
  await button('展开图像').click()
  await side(imageGroup).click()
  await checkNames([0])
  await side(prefix+'嵌套').waitFor()
  await side(A).click()
  await checkNames([0,1])
  await side(B).click()
  await checkNames([0])
  await currentFolder().click()
  await checkNames([0,1,2,3])
  console.log('CATEGORY_RESTART_PASS')
}
const side = label => page.locator('button.cs-side-item').filter({ has: page.getByText(label, { exact: true }) })
const cards = () => page.locator('.cs-gallery-card')
async function openDrawer() {
  const toggle = page.getByRole('button', { name: '切换左侧抽屉' })
  if (!(await page.locator('.cs-drawer-shell.left.open').count())) await toggle.click()
}
async function count(n) {
  await page.waitForFunction(n => document.querySelectorAll('.cs-gallery-card').length === n, n)
}
async function compareAlbumWorkflow() {
  const old = phase==='baseline'
  const action = old ? '移动至分类相册' : '添加到分类相册'
  const assign = async name => {
    await card(0).click({button:'right'})
    await page.getByRole('menuitem',{name:action,exact:true}).hover()
    await page.getByRole('menuitem',{name:new RegExp(name)}).click()
  }
  await side(A).click()
  await checkNames([0])
  const started=performance.now()
  await assign(B)
  await checkCounter(B,1)
  if (old) {
    await checkNames([])
    await side('全部素材').click()
    await assign(A)
  }
  await checkCounter(A,1)
  await checkCounter(B,1)
  console.log('ALBUM_WORKFLOW',JSON.stringify({phase,actions:old?7:3,elapsedMs:Math.round(performance.now()-started)}))
}

try {
  if (packaged) {
    browser = await chromium.connectOverCDP('http://127.0.0.1:' + edgeOrPort)
    page = browser.contexts()[0].pages()[0]
  } else {
    server = await createServer({ configFile: false, cacheDir: join(scratch,'vite-cache'), logLevel:'error',
      oxc:{ jsx:{runtime:'automatic'} }, server:{host:'127.0.0.1',port:0,open:false} })
    await server.listen(); console.log('VITE_READY',server.resolvedUrls.local[0])
    const profile = join(scratch,'edge-profile')
    const context = await chromium.launchPersistentContext(profile,{timeout:20000,executablePath:edgeOrPort,headless:true,chromiumSandbox:true,viewport:{width:1400,height:920}, env:{...process.env,TEMP:scratch,TMP:scratch}})
    console.log('EDGE_READY'); browser = context
    page = context.pages()[0]
    await page.addInitScript(({phase,A,B}) => {
      const kinds = ['image','image','video','audio']
      const names = ['ir-e2e-ai.png','ir-e2e-plain.png','ir-e2e-video.mp4','ir-e2e-audio.wav']
      const assets = kinds.map((kind,i)=>({id:i+1,path:'X:\\ir-e2e-folder\\'+names[i],name:names[i],kind,extension:names[i].slice(names[i].lastIndexOf('.')),width:64,height:64,sizeBytes:1000,folderId:1,tags:[],timeCalibrated:true,hasAi:i===0, favorite:false,hidden:false,modifiedAt:1700000000000,thumbUrl:'https://ir-media.local/asset?path='+i}))
      const snapshot = {assets,folders:[{id:1,path:'X:\\ir-e2e-folder',name:'ir-e2e-folder',count:4,linkedFolderId:1}],promptGroups:[],prompts:[],models:[],workflows:[],comfyAssetPaths:[],recentAssetPaths:[],counts:{all:4,image:2,video:1,audio:1,favorite:0,trash:0,untagged:4},theme:'dark',uiPreferences:{thumbnailSize:160}}
      if (phase==='baseline' || phase==='compare') localStorage.setItem('ir-studio-category-albums-v1',JSON.stringify({albums:[{id:'old-a',name:A,assetIds:[1]},{id:'old-b',name:B,assetIds:[]}]}))
      const handlers=[]
      window.chrome.webview={addEventListener(_,fn){handlers.push(fn)},postMessage({id,method,args:payload}){
        const asset=assets.find(a=>a.path===payload?.path)
        let result=null
        if(method==='getSnapshot'||method==='refreshSnapshot') result=snapshot
        if(method==='getAsset' && asset) result={...asset, prompt:asset.hasAi?'portrait, studio light':undefined}
        if(method==='getComfyAnalysis') result={isValidApiPrompt:false,warnings:[],prompts:[],samplers:[],models:[],loras:[]}
        if(method==='recordView') result={lastViewedAt:Date.now()}
        if(method==='copyText') window.lastCopied=payload.text
        if(method==='getUiSettings') result=JSON.parse(localStorage.getItem('test-host')??'{}')
        if(method==='saveUiSettings') localStorage.setItem('test-host', JSON.stringify({...JSON.parse(localStorage.getItem('test-host')??'{}'),...payload}))
        if(id)queueMicrotask(()=>handlers.forEach(fn=>fn({data:{id,result}})))
      }}
    },{phase,A,B})
    await page.route('https://ir-media.local/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="orange"/></svg>'}))
    if(phase==='baseline' || phase==='compare') {
      const html=await readFile(process.argv[6], 'utf8')
      await page.route(server.resolvedUrls.local[0],route=>route.fulfill({contentType:'text/html',body:html}))
    }
    await page.goto(server.resolvedUrls.local[0],{timeout:15000,waitUntil:'domcontentloaded'}); console.log('PAGE_READY')
  }
  page.setDefaultTimeout(8000)
  page.on('pageerror',err=>console.error('PAGE_ERROR',err.message))
  await openDrawer()
  if(phase==='baseline' || phase==='compare') await compareAlbumWorkflow()
  else if(phase==='exercise') {
    await exercise()
    if(!packaged) {await page.reload();await openDrawer();await verify()}
  } else if(phase==='verify') await verify()
  else if (phase==='verify-missing') {
    if(await button('展开图像').isVisible()) await button('展开图像').click()
    for(const [name,expected] of [[A,[1]],[B,[]],[imageGroup,[]]]) {
      await checkCounter(name,expected.length)
      await side(name).click()
      await checkNames(expected)
    }
    console.log('MISSING_REFERENCE_FILTER_PASS')
  }
  else throw Error('Unknown test phase '+phase)
} catch(error) {
  if (page) console.error((await page.locator('body').innerText()).slice(0,2100))
  throw error
} finally {
  if(packaged && phase!=='baseline' && page && !page.isClosed()) {
    await page.evaluate(()=>window.chrome.webview.postMessage({id:'e2e-close',method:'windowClose',args:{}})).catch(()=>{})
  }
  await browser?.close()
  await server?.close(); console.log('CLOSED')
}

