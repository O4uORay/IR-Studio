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
   window.chrome.webview={addEventListener:(_,cb)=>listener=cb,postMessage:({id,method,args})=>{
     const result=method==='dedupeRun'?{count:13,revision:1,groups:1,stats:{failed:0}}:method==='dedupePage'?
       Array.from({length:args.offset?1:12},(_,i)=>({keep:photo(1),copy:photo(i+2+args.offset),score:99})):true
     queueMicrotask(()=>listener({data:{id,result}}))
   }}
   await import('/src/styles.css')
   
   const {Dedupe}=await import('/src/dedupe/Dedupe.tsx')
   const {applyAccentThemeToRoot}=await import('/src/utils/accentTheme.ts')
   window.accent=applyAccentThemeToRoot
   const React=(await import('/tests/dedupeFixture.ts')).React
   const dom=(await import('/tests/dedupeFixture.ts')).dom
   dom.createRoot(document.querySelector('#root')).render(React.createElement(Dedupe,{seed:0,excluded:new Set(),close:()=>document.querySelector('dialog').close()}))
 })
 const button=name=>page.getByRole('button',{name}).first()
 await button('99% 对比').waitFor()
 assert.equal(await page.locator('img').count(),13)
 assert.equal(await page.locator('img[src^="/hd"]').count(),0)
 for(const theme of ['dark','light']){
   await page.evaluate(t=>{document.documentElement.dataset.theme=t;window.accent({mode:t==='light'?'solid':'gradient',primary:'#cb9952',secondary:'#be7362'},t)},theme)
   assert.equal(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth),true)
   await page.screenshot({path:join(tmp,theme+'.png')})
 }
 await button('99% 对比').click()
 assert.equal(await page.locator('img[src^="/hd"]').count(),2)
 await button('并排').click()
 assert.equal(await page.locator('img').count(),1)
 await button('返回结果').click()
 await button('勾选本页可信副本').click()
 await button('下一页').click()
 await page.getByText('图像 14.jpg').waitFor()
 assert.equal(await page.locator('img').count(),2)
 await button('复核清单').click()
 await button('确认生成清单').click()
 assert.equal((await page.locator('textarea').inputValue()).split('\n').length,13)
 await button('返回结果').click()
 const inside=await page.locator('dialog h2').boundingBox()
 await page.mouse.move(inside.x+6,inside.y+6)
 await page.mouse.down()
 await page.mouse.move(2,2)
 await page.mouse.up()
 assert.equal(await button('继续查看').count(),0)
 await page.mouse.click(2,2)
 await button('继续查看').click()
 await button('清空').click()
 await page.locator('input[type=range]').fill('97')
 await button('应用阈值').click()
 await page.getByText(/已应用 97%/).waitFor()
 console.log('DEDUPE_UI_OK')
}finally{await browser?.close();await server.close()}
