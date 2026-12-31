import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createServer} from 'vite'
const [modulePath,edge,tmp]=process.argv.slice(2)
assert.ok(resolve(tmp).startsWith(resolve('../../.tmp-test')+'\\'))
const {chromium}=await import(pathToFileURL(modulePath).href)
const server=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react/jsx-dev-runtime','lucide-react']},cacheDir:join(tmp,'dd-vite'),oxc:{jsx:{runtime:'automatic'}},
  server:{host:'127.0.0.1',port:0},plugins:[{name:'fixture',configureServer(s){
    s.middlewares.use('/sample',(_,res)=>{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div>')})
  }}]})
let browser
try {
 await server.listen()
 browser=await chromium.launchPersistentContext(join(tmp,'dd-edge'),{executablePath:edge,headless:true,chromiumSandbox:true,viewport:{width:1080,height:768}})
 const page=await browser.newPage()
 page.setDefaultTimeout(30000)
 page.on('pageerror',console.error)
 await page.route(/\/(thumb|hd)\/\d+$/,route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="180"><rect width="300" height="180" fill="tan"/><circle cx="120" cy="90" r="65" fill="teal"/></svg>'}))
 await page.goto(server.resolvedUrls.local[0]+'sample',{waitUntil:'domcontentloaded'})
 await page.evaluate(async()=>{
   let listener
   const photo=id=>({id,name:'图像 '+id+'.jpg',path:'synthetic/'+id,bytes:128000,width:640,height:480,ai:id===1?'ComfyUI':'未发现',
     thumb:'/thumb/'+id,preview:'/hd/'+id})
   const groups=Array.from({length:18},(_,index)=>{
     const members=Array.from({length:index===0?35:2},(_,j)=>photo(1+index*100+j))
     return {id:'g'+index,keep:members[0],kind:index===17?'visual':'exact',count:members.length,
       bytes:128000*members.length,maxPixels:640*480,score:index===17?97:100,members}
   })
   window.calls=[]
   const summary={count:51,revision:1,groups:groups.length,exact:17,visual:1,ignored:0,stats:{failed:0}}
   const respond=(method,args={})=>{
     window.calls.push(method)
     const paged=rows=>rows.slice(args.offset,args.offset+args.limit)
     const groupsInScope=groups.filter(g=>g.kind===args.kind&&(!args.groupId||g.id===args.groupId))
     switch(method){
       case 'dedupeRun':return summary
       case 'dedupeGroups':return paged(groupsInScope).map(({members,...row})=>row)
       case 'dedupeMembers':return paged(groups.find(g=>g.id===args.groupId).members)
       case 'dedupeSelect':return groupsInScope.flatMap(g=>g.members.slice(1).map(p=>p.id))
       case 'dedupeReview':return {items:paged(args.ids).map(photo),ticket:'fixture',bytes:128000*args.ids.length,count:args.ids.length}
       case 'dedupeProgress':return {done:0,total:0}
       case 'dedupeCancel':return true
       default:throw Error(method)
     }
   }
   window.chrome.webview={addEventListener:(_,cb)=>listener=cb,postMessage:({id,method,args})=>{
     const result=respond(method,args)
     queueMicrotask(()=>listener({data:{id,result}}))
   }}
   await import('/src/styles.css')
   const {Dedupe}=await import('/src/dedupe/Dedupe.tsx')
   const {applyAccentThemeToRoot}=await import('/src/utils/accentTheme.ts')
   window.accent=applyAccentThemeToRoot
   const {React,dom}=await import('/tests/dedupeFixture.ts')
   const assets=new Map(groups.flatMap(g=>g.members.map(p=>[p.path,p])))
   dom.createRoot(document.querySelector('#root')).render(React.createElement(Dedupe,{
     seed:0,assets,excluded:new Set(),close:()=>document.querySelector('dialog').close()
   }))
 })
 const find=selector=>page.locator(selector)
 const click=selector=>find(selector).click()
 const expectCount=async(selector,count)=>page.waitForFunction(([s,n])=>document.querySelectorAll(s).length===n,[selector,count])
 await expectCount('[data-dd-group]',16)
 await expectCount('[data-dd-member]',32)
 await expectCount('.dd-original-image',0)
 for(const theme of ['dark','light']){
   await page.evaluate(t=>{document.documentElement.dataset.theme=t;window.accent({mode:t==='light'?'solid':'gradient',primary:'#cb9952',secondary:'#be7362'},t)},theme)
   assert.ok(await find('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth))
   await page.screenshot({path:join(tmp,theme+'.png')})
 }
 await click('[data-dd-plus]')
 await expectCount('.dd-original-image[data-ready=true]',2)
 await click('.dd-candidates .dd-pages button:last-child')
 await click('[data-dd-member="35"]')
 await expectCount('[data-dd-asset="35"]',1)
 assert.equal(await find('[data-dd-reset]').innerText(),'100%')
 await click('[data-dd-pick-group]')
 await page.waitForFunction(()=>document.querySelector('[data-dd-review]').textContent.includes('(34)'))
 await click('.dd-rail .dd-pages button:last-child')
 await expectCount('[data-dd-group]',1)
 await click('[data-dd-pick-kind]')
 await page.waitForFunction(()=>document.querySelector('[data-dd-review]').textContent.includes('(50)'))
 await click('[data-dd-tab=visual]')
 await click('[data-dd-mark="1702"]')
 await click('[data-dd-review]')
 await expectCount('.dd-review-items img',40)
 await click('.dd-review footer .dd-pages button:last-child')
 await expectCount('.dd-review-items img',11)
 await click('.dd-review footer > button:first-child')
 assert.equal((await find('textarea').inputValue()).split('\n').length,11)
 await click('[data-dd-dismiss]')
 assert.ok(!await page.evaluate(()=>window.calls.includes('dedupeTrash')))
 const inside=await find('dialog h2').boundingBox()
 await page.mouse.move(inside.x+6,inside.y+6)
 await page.mouse.down()
 await page.mouse.move(2,2)
 await page.mouse.up()
 assert.equal(await find('[data-dd-dismiss]').count(),0)
 await page.mouse.click(2,2)
 await click('[data-dd-dismiss]')
 await click('[data-dd-clear]')
 await find('select').selectOption('strict')
 await expectCount('[data-dd-group]',16)
 assert.equal(await page.evaluate(()=>window.calls.filter(m=>m==='dedupeRun').length),2)
 console.log('DEDUPE_UI_OK: 18 groups, 35 members, 51 reviews, no unconfirmed write')
}finally{await browser?.close();await server.close()}
