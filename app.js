/* Window Seat Interactive • visitor state stays within this page. */
(() => {
'use strict'
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],body=document.body,root=document.documentElement
const hero=$('#atelier'),journey=$('#journey'),dialog=$('#viewer'),content=$('#content'),audio=$('#sound'),links=window.IR_LINKS
const i18n=window.IR_I18N
const motion=matchMedia('(prefers-reduced-motion: reduce)')
let lang=i18n.detectInitialLang()
const initialSkip=motion.matches||!!location.hash||scrollY>20
const state={portal:0,skip:initialSkip,reduce:motion.matches,night:false,progress:0,music:false,playing:false,playhead:0,track:0}
let room,petCount=0,hover='',msgTimer,originFocus=null,mediaSerial=0,delayCat,portalTimer=0,staggerTimer=0

// 错峰显现时序（仅动画 transform 与 opacity）
const STAGGER_SETTLE_MS=760
const copy=k=>i18n.copy(lang,k)

const otherIcons={
 github:'<path fill="currentColor" stroke="none" d="M12 .9a11.3 11.3 0 0 0-3.57 22.02c.57.11.78-.25.78-.55v-2.1c-3.17.7-3.84-1.36-3.84-1.36-.52-1.32-1.27-1.67-1.27-1.67-1.04-.71.08-.69.08-.69 1.15.08 1.75 1.18 1.75 1.18 1.02 1.75 2.68 1.24 3.34.95.1-.75.4-1.25.73-1.54-2.53-.29-5.19-1.27-5.19-5.65 0-1.24.45-2.27 1.17-3.07-.12-.29-.5-1.45.11-3.03 0 0 .96-.3 3.13 1.17a10.86 10.86 0 0 1 5.72 0c2.17-1.47 3.13-1.17 3.13-1.17.61 1.58.23 2.74.11 3.03a4.45 4.45 0 0 1 1.17 3.07c0 4.4-2.67 5.35-5.2 5.64.42.36.78 1.05.78 2.12v3.12c0 .3.2.66.79.55A11.3 11.3 0 0 0 12 .9Z"/>',
 windows:'<path fill="currentColor" stroke="none" d="M2 2h9v9H2zm11 0h9v9h-9zM2 13h9v9H2zm11 0h9v9h-9z"/>',
 lamp:'<path d="M9 18h6m-5 4h4M9 15c-1-3-4-3-4-8a7 7 0 0 1 14 0c0 5-3 5-4 8Z"/>',
 cat:'<path d="M3 10 4 3l5.4 3.5a10 10 0 0 1 5.2 0L20 3l1 7c2 6-2 11-9 11s-11-5-9-11Zm5 2v1m8-1v1m-5 3 1 1 1-1"/>',
 check:'<path d="M5 12.5 9.5 17 19 7.5"/>',
}
const ico=window.ico=(k,size=19)=>'<svg viewBox="0 0 24 24" width="'+size+'" height="'+size+'" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(otherIcons[k]||symbols[k]||'')+'</svg>'
const mark=(el,tip)=>{if(!el)return;el.title=tip;el.setAttribute('aria-label',tip)}
const tracks=[{name:'Window Seat',file:'seat',cover:'rail'},{name:'Sunbound',file:'sun',cover:'sun'}]
const playButtons=all('[data-act="play"]')
const pins=['music','gallery','lamp','book','cat','prism']
$('#pins').innerHTML=pins.map(k=>'<button class="pin" data-anchor="'+k+'" data-act="'+k+'" data-label="'+k+'"><span></span><b data-copy="'+k+'"></b></button>').join('')
const pin=k=>$('[data-anchor="'+k+'"]')
all('[data-icon]').forEach(el=>el.innerHTML=ico(el.dataset.icon,({github:20,Play:16,SkipBack:22,SkipForward:22,Download:16,RotateCcw:14})[el.dataset.icon]||18))
$('.eq').innerHTML=[4,7,1,6,3,8,2].map(n=>'<i style="animation-delay:-'+(n*.18)+'s"></i>').join('')
$('#contact').href='mailto:'+links.contact

// 四语言轻菜单控制
function setLangMenu(open){
 const btn=$('#lang'),panel=$('#lang-menu')
 if(!btn||!panel)return
 body.classList.toggle('lang-open',open)
 panel.hidden=!open
 btn.setAttribute('aria-expanded',String(open))
}
function renderLangMenu(){
 const panel=$('#lang-menu')
 if(!panel)return
 panel.innerHTML=i18n.SUPPORTED_LANGS.map(item=>{
  const active=item.code===lang
  return '<button type="button" class="lang-opt" role="menuitemradio" aria-checked="'+active+'" data-act="set-lang" data-lang="'+item.code+'"><span>'+item.label+'</span>'+(active?ico('check',15):'')+'</button>'
 }).join('')
}

function updateMiniTrackTitle(){
 const o=tracks[state.track]
 const full=o.name+' · '+copy('score')
 const titleBtn=$('.minititle')
 mark(titleBtn,full)
 const b=titleBtn?.querySelector('b')
 if(b)b.title=o.name
}

function language(){
 root.lang=i18n.getHtmlLang(lang)
 root.dataset.lang=lang
 const guideFile=lang==='zh'?'zh-CN':lang
 for(const link of all('[data-guide]')){
   link.href=links.github+'/blob/main/docs/USER-GUIDE.'+guideFile+'.md'+link.hash
 }
 all('[data-copy]').forEach(el=>el.textContent=copy(el.dataset.copy))
 all('[data-label]').forEach(el=>mark(el,copy(el.dataset.label)))
 const meta=i18n.getLangMeta(lang)
 $('#lang').innerHTML=ico('Languages',17)+'<span class="lang-short">'+meta.short+'</span>'+ico('ChevronDown',13)
 mark($('#lang'),copy('langSwitchAria')+' · '+meta.label)
 renderLangMenu()
 $('#release-note').textContent=links.releasePublic?'':copy('unavailable')
 const watchButton=$('.welcome .actions .glass')
 watchButton.dataset.act=links.windowSeat?'film0':'cinema'
 watchButton.querySelector('[data-copy]').textContent=links.windowSeat?copy('watchShort'):copy('cinema')
 watchButton.querySelector('.solid').innerHTML=links.windowSeat?ico('Play',16):ico('Film',16)
 watchButton.querySelector('.solid').classList.toggle('lineIcon',!links.windowSeat)
 if(!links.releasePublic){
   $('#nav [data-copy=download]').textContent=copy('downloadInfo')
   mark($('[data-act=get]'),copy('unavailable'))
 }
 if(!links.repositoryPublic)all('[data-act=github]').forEach(el=>mark(el,copy('githubPrivateAria')))
 if(body.classList.contains('fallback'))$('.hints').lastElementChild.textContent=copy('hintFallback')

 renderGallery($('#workspace'),lang)
 $('.down span:last-child').textContent=copy('scroll')
 for(let [i,el] of all('.movieplay').entries()){
  const available=i?links.sunbound:links.windowSeat
  el.innerHTML=ico(available?'Play':'Info',26)
  el.classList.toggle('solid',!!available)
  const btn=el.closest('button')
  mark(btn,(i?'Sunbound':'Window Seat')+' · '+(available?copy(i?'feature':'trailer'):copy('nofilm')))
  if(!available)btn.querySelector('time').textContent=copy('nofilm')
 }
 updateMiniTrackTitle()
 updateButtons();updateMode()
}

function updateMode(){
 root.classList.toggle('still',state.reduce);body.classList.toggle('night',state.night)
 const motionButton=$('[data-act=motion]');motionButton.innerHTML=ico(state.reduce?'Play':'Pause',17)
 mark(motionButton,state.reduce?copy('motionOn'):copy('motion'))
 motionButton.setAttribute('aria-pressed',String(state.reduce))
 $('.lamp').innerHTML=ico(state.night?'Sun':'Moon',19)
 mark($('.lamp'),state.night?copy('lampToDay'):copy('lampToNight'))
 document.querySelector('meta[name=theme-color]').content=state.night?'#28244b':'#ede8fd'
 room?.wake()
}

function updateButtons(){
 const k=state.playing?'Pause':'Play'
 for(const btn of playButtons){
  mark(btn,copy(k.toLowerCase()))
  if(!btn.classList.contains('sleeve'))btn.innerHTML=ico(k,btn.classList.contains('mainplay')?25:16)
 }
 body.classList.toggle('playing',state.playing)
 const m=$('[data-act=mute]'),r=$('[data-act=repeat]')
 m.innerHTML=ico(audio.muted?'VolumeX':'Volume2',19)
 mark(m,audio.muted?copy('unmute'):copy('mute'));m.setAttribute('aria-pressed',String(audio.muted))
 r.classList.toggle('on',audio.loop);r.setAttribute('aria-pressed',String(audio.loop))
 room?.wake()
}

const fmt=n=>'0:'+String(Math.floor(n||0)).padStart(2,'0')
function tick(){
 const n=audio.currentTime||0,d=audio.duration||50
 state.playhead=n/d
 $('#time').value=n;$('#time').style.setProperty('--played',state.playhead*100+'%')
 $('#elapsed').textContent=fmt(n)
}
function selectTrack(i,animate=true){
 const o=tracks[i];state.track=i
 const p=$('.sleeve')
 $('#art').src='media/'+o.cover+'.webp'
 $('.sleeve-tag').textContent=(i?'B':'A')+' / 33'
 if(animate&&!state.reduce)p.animate([{transform:'perspective(750px) translateY(10px) rotateY(-76deg) rotateZ(-12deg)',opacity:.3},{transform:'perspective(750px) translateY(-9px) rotateY(6deg) rotateZ(2deg)',opacity:1,offset:.66},{transform:getComputedStyle(p).transform}],{duration:540,easing:'ease-out'})
 all('.song').forEach(el=>el.textContent=o.name)
 $('.mini-disc span').style.backgroundImage='url(media/'+o.cover+'.webp)'
 audio.src='media/'+o.file+'.mp3';state.playhead=0;tick();updateMiniTrackTitle();room?.wake()
}
function toast(msg){$('#toast').textContent=msg;$('#toast').classList.add('on');clearTimeout(msgTimer);msgTimer=setTimeout(()=>$('#toast').classList.remove('on'),2500)}
function play(){
 const s=++mediaSerial
 audio.play().catch(e=>{if(s===mediaSerial&&e.name!=='AbortError')toast(copy('audioRetry'))})
}
function toggle(){if(audio.paused)play();else audio.pause()}
function next(){selectTrack(1-state.track);play()}
audio.addEventListener('playing',()=>{state.playing=true;updateButtons()})
audio.addEventListener('pause',()=>{state.playing=false;updateButtons()})
audio.addEventListener('timeupdate',tick)
audio.addEventListener('ended',()=>{if(!audio.loop)next()})
$('#time').oninput=e=>{const pos=Number(e.target.value);if(audio.readyState===0){audio.addEventListener('loadedmetadata',()=>{audio.currentTime=pos;tick()},{once:true});audio.load()}else{audio.currentTime=pos;tick()}}
audio.volume=.65
selectTrack(0,false)

function move(y,instant=false){window.scrollTo({top:y,behavior:instant||state.reduce?'instant':'smooth'})}
function enterScreen(){
 if(state.portal)return
 showGalleryScene('gallery')
 if(!room||state.reduce||body.classList.contains('fallback')||room.stats().cpu){go('#workspace');return}
 state.portal=performance.now();body.classList.add('portal');room.wake()
 portalTimer=setTimeout(()=>{
   state.portal=0
   move($('#workspace').offsetTop-$('#nav').offsetHeight+1,true)
   room.wake();body.classList.remove('portal');body.classList.add('arrived')
   setTimeout(()=>body.classList.remove('arrived'),420)
 },740)
}
function go(section){
 music(false);const spot=$(section);move(spot.offsetTop-$('#nav').offsetHeight+1)
}
function depth(){return Math.max(1,journey.offsetHeight-hero.offsetHeight)}
function music(value){
 if(value===state.music)return
 state.music=value;body.classList.toggle('listening',value);hoverItem('')
 if(value){
  originFocus=document.activeElement
  if(scrollY>depth())move(depth(),true)
  room?.reset()
  void $('#listen')?.offsetWidth
  $('#listen .back')?.focus({preventScroll:true})
  requestAnimationFrame(()=>{if(state.music)$('#listen .back')?.focus({preventScroll:true})})
 }else if(visibleHero()&&originFocus?.isConnected&&originFocus!==body)originFocus.focus({preventScroll:true})
 room?.wake()
}
function hoverItem(k){
 if(hover)pin(hover)?.classList.remove('hover')
 hover=k;if(k)pin(k)?.classList.add('hover')
}

// 围绕真实 reveal() 的轻量错峰显现（不叠加定时器，跳过/低动态/回退态即时显现）
function clearStagger(){
 clearTimeout(staggerTimer);staggerTimer=0
 body.classList.remove('stagger-in')
}
function reveal(){
 clearStagger()
 const shouldStagger=!state.skip&&!state.reduce&&!body.classList.contains('fallback')&&scrollY<24
 if(shouldStagger)body.classList.add('stagger-in')
 body.classList.add('present')
 $('#skip').hidden=true
 updateScroll()
 if(shouldStagger){
  staggerTimer=setTimeout(()=>{
   staggerTimer=0
   body.classList.remove('stagger-in')
  },STAGGER_SETTLE_MS)
 }
}
function skip(){
 state.skip=true
 clearStagger()
 if(!room)body.classList.add('waiting')
 room?.skip()
 reveal()
}
function visibleHero(){return scrollY<journey.offsetHeight-hero.offsetHeight*.3}
function fallback(){
 body.classList.add('fallback');body.classList.remove('ready','waiting')
 let positions={gallery:[47,46],lamp:[23,35],music:[26,76],book:[78,74],prism:[66,61],cat:[71.5,55]}
 function place(){
  let box=$('#still img').getBoundingClientRect(),base=hero.getBoundingClientRect()
  for(let [k,[x,y]] of Object.entries(positions))pin(k).style.transform='translate('+(box.x-base.x+x*.01*box.width)+'px,'+(box.y-base.y+y*.01*box.height)+'px)'
 }
 $('#still img').onload=place;window.addEventListener('resize',place);window.addEventListener('scroll',place,{passive:true});place()
 $('.hints').lastElementChild.textContent=copy('hintFallback')
 skip()
}
function updateScroll(){
 let y=scrollY,dep=depth(),v=Math.max(0,Math.min(1,y/dep))
 state.progress=v;hero.style.setProperty('--reveal',v);hero.style.setProperty('--copy',Math.max(0,1-v*1.8))
 body.classList.toggle('inside',v>.52&&y<dep+65);body.classList.toggle('hero-current',y<dep+60)
 body.classList.toggle('scrolled',y>dep+25)
 if(y>dep+75&&state.music)music(false)
 if(!state.skip&&y>70){state.skip=true;clearStagger();room?.skip();body.classList.add('present');$('#skip').hidden=true}
 let active=y>$('#cinema').offsetTop-innerHeight*.36?'cinema':y>$('#workspace').offsetTop-innerHeight*.4?'gallery':'enter'
 for(let b of all('.navigation button'))b.classList.toggle('active',b.dataset.act===active)
 $('.welcome').inert=v>.52||state.music;$('.corner').inert=state.music;$('#pins').inert=state.music||(!body.classList.contains('present'))||y>dep+65
 $('.mini').inert=state.music||(!state.playing&&(y>dep+58||v>.52))||!body.classList.contains('present')
 $('.dock').inert=state.music||v<=.52||y>dep+65
 room?.wake()
}
function notice(title,message,detail){
 content.innerHTML='<div class="notice"><h2></h2><p></p></div>'
 $('.notice h2').textContent=title;$('.notice p').textContent=message
 if(detail){let code=document.createElement('code');code.textContent=detail;$('.notice').append(code)}
 modal(title)
}
function modal(title){
 dialog.setAttribute('aria-label',title);if(!dialog.open)dialog.showModal()
}
function visit(url){
 let a=new URL(url);if(a.protocol!=='https:')return
 window.open(a.href,'_blank','noopener,noreferrer')
}
function movie(i){
 const name=i?'Sunbound':'Window Seat',url=i?links.sunbound:links.windowSeat
 if(!url){
  content.innerHTML='<div class="stillfilm"><img src="media/'+(i?'gallery':'studio')+'.webp" alt=""><div><h2>'+name+'</h2><p>'+copy(i?'feature':'trailer')+' · 0:50</p><p>'+copy('later')+'</p></div></div>'
  return modal(name)
 }
 audio.pause()
 if(/^https:\/\//i.test(url))return visit(url)
 if(!/^[a-z0-9/_-]+\.mp4$/i.test(url))return notice(name,copy('later'))
 content.innerHTML='<video controls autoplay playsinline preload="none" controlslist="nodownload" poster="media/'+(i?'gallery':'studio')+'.webp"></video><div class="movie-label">'+name+' · '+copy(i?'feature':'trailer')+'</div>'
 const v=$('#content video');v.volume=.72
 v.onerror=()=>{if(dialog.open&&v.isConnected)notice(name,copy('videoError'))}
 const outro=document.createElement('div')
 outro.className='outro';outro.hidden=true
 outro.innerHTML='<img src="media/mark.svg" alt=""><div>'+copy('slogan')+'</div><div class="actions"><button class="pill primary">'+copy('enter')+ico('ArrowRight')+'</button><button class="pill glass">'+ico('RotateCcw',16)+copy('replayFilm')+'</button></div>'
 content.append(outro)
 outro.querySelector('.primary').onclick=()=>{
  dialog.close();room?.reset();music(false);move(depth(),true)
  if(!state.reduce)hero.animate([{opacity:.25,transform:'scale(.97)'},{opacity:1,transform:'none'}],{duration:640,easing:'ease-out'})
 }
 outro.querySelector('.glass').onclick=()=>{v.currentTime=0;v.play().catch(()=>{})}
 v.addEventListener('ended',()=>{outro.hidden=false;outro.querySelector('.primary').focus({preventScroll:true})})
 v.addEventListener('play',()=>{outro.hidden=true})
 v.src=url;modal(name);v.play().catch(()=>{})
}
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()})
dialog.addEventListener('close',()=>{
 const v=dialog.querySelector('video')
 if(v){v.onerror=null;v.pause();v.removeAttribute('src');v.load()}
 content.replaceChildren();room?.wake()
})

// 保留原有小猫连点三次隐藏彩蛋（四语同步、保持原有计数与热区）
function pet(){
 hoverItem('')
 room?.pet();let p=pin('cat')
 p.querySelector('i')?.remove()
 clearTimeout(delayCat);p.classList.remove('hover')
 if(++petCount%3===0){
  content.innerHTML='<div class="surprise"><img src="media/rail.webp" alt="Window Seat"><strong>'+copy('cat3')+'</strong></div>'
  modal(copy('cat'));return
 }
 const i=document.createElement('i');i.className='cat-speech';i.textContent=copy(petCount%3===1?'cat1':'cat2')
 p.append(i);delayCat=setTimeout(()=>i.remove(),1700)
}
function prism(){
 content.innerHTML='<div class="prism"><figure><img src="media/rail.webp" alt="Window Seat"></figure><aside><h2>'+copy('tone')+'</h2><p>'+copy('toneHint')+'</p>'+['exposure','chroma','warm'].map((n,i)=>'<label>'+copy(n)+'<output>0</output><input type="range" value="0" min="'+(i===2?0:-70)+'" max="70"></label>').join('')+'<button>'+ico('RotateCcw',15)+' '+copy('zero')+'</button></aside></div>'
 const sliders=all('.prism input')
 function change(){
  const [a,b,c]=sliders.map(el=>{el.previousElementSibling.textContent=el.value;return Number(el.value)})
  $('.prism img').style.filter='brightness('+(100+a)+'%) saturate('+(100+b)+'%) sepia('+c+'%)'
 }
 for(let el of sliders)el.oninput=change
 $('.prism button').onclick=()=>{sliders.forEach(el=>el.value=0);change()};modal(copy('tone'))
}
function menu(on){body.classList.toggle('menu-open',on);$('.burger').setAttribute('aria-expanded',String(on))}
function act(k,el){
 if(state.portal)return
 if(k!=='menu')menu(false)
 if(k!=='lang-menu'&&k!=='set-lang')setLangMenu(false)
 if(!body.classList.contains('present')&&k!=='replay'&&k!=='lang-menu'&&k!=='set-lang')skip()
 switch(k){
  case 'lang-menu':
   setLangMenu(!body.classList.contains('lang-open'))
   if(body.classList.contains('lang-open'))$('#lang-menu .lang-opt[aria-checked="true"]')?.focus({preventScroll:true})
   break
  case 'set-lang':
   lang=i18n.normalizeLang(el?.dataset.lang||lang)
   if(location.protocol==='https:'||location.protocol==='http:'){
     const url=new URL(location.href)
     url.searchParams.set('lang',lang)
     history.replaceState(null,'',url)
   }
   setLangMenu(false)
   language()
   $('#lang')?.focus({preventScroll:true})
   break
  case 'menu':menu(!body.classList.contains('menu-open'));break
  case 'top':music(false);move(0);room?.reset();break
  case 'enter':music(false);room?.reset();move(depth());break
  case 'reset':room?.reset();break
  case 'gallery':go('#workspace');break
  case 'monitor':enterScreen();break
  case 'sun':
   if(state.track!==1)selectTrack(1,false)
   music(true);if(audio.paused)play()
   if(!state.reduce){
    const box=$('.sleeve').getBoundingClientRect(),p=pin('gallery').getBoundingClientRect(),dx=p.x+innerWidth*.066-box.x-box.width*.5,dy=p.y-box.y-box.height*.5
    $('.sleeve').animate([{transform:'translate('+dx+'px,'+dy+'px) scale(.22) rotateY(-24deg)'},{transform:'translateY(-15px) rotateZ(-4deg)',offset:.78},{transform:'perspective(800px) rotateY(-8deg) rotateX(4deg) rotateZ(4deg)'}],{duration:750,easing:'cubic-bezier(.25,.66,.22,1)'})
   }
   break
  case 'cinema':go('#cinema');break
  case 'preview':go('#preview-12');break
  case 'download':go('#download');break
  case 'film0':movie(0);break
  case 'film1':movie(1);break
  case 'github':if(links.repositoryPublic)visit(links.github);else notice('GitHub',copy('githubPrivateBody'),links.github);break
  case 'get':if(links.releasePublic)visit(links.latest);else notice(copy('unavailable'),copy('releasePrivateBody'),links.latest);break
  case 'skip':skip();break
  case 'replay':
   if(state.reduce||!room||body.classList.contains('fallback'))return toast(copy('replayNeedWebgl'))
   clearStagger()
   state.skip=false
   move(0,true);room.reset();body.classList.remove('present');$('#skip').hidden=false;room.replay();break
  case 'music':if(!state.music){music(true);if(!state.playing)play()}else toggle();break
  case 'back':music(false);break
  case 'play':toggle();break
  case 'repeat':audio.loop=!audio.loop;updateButtons();break
  case 'mute':audio.muted=!audio.muted;updateButtons();break
  case 'next':case 'prev':next();break
  case 'cat':pet();break
  case 'lamp':state.night=!state.night;updateMode();break
  case 'motion':state.reduce=!state.reduce;updateMode();toast(state.reduce?copy('toastMotionReduced'):copy('toastMotionOn'));break
  case 'down':move(depth());break
  case 'book':window.openBook(lang);break
  case 'prism':prism();break
  case 'dismiss':dialog.close();break
 }
 updateScroll()
}
document.addEventListener('click',e=>{
 const btn=e.target.closest('[data-act]')
 if(btn){act(btn.dataset.act,btn);return}
 if(!e.target.closest('.navigation'))menu(false)
 if(!e.target.closest('.lang-picker'))setLangMenu(false)
})
document.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]')||(e.key!=='Escape'&&e.target.closest('input,textarea'))||e.ctrlKey||e.altKey||e.metaKey)return
 // 语言菜单内支持上下方向键导航
 if(body.classList.contains('lang-open')&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
  const items=all('#lang-menu .lang-opt')
  if(items.length){
   e.preventDefault()
   const idx=items.indexOf(document.activeElement)
   const nextIdx=(idx+(e.key==='ArrowDown'?1:-1)+items.length)%items.length
   items[nextIdx].focus({preventScroll:true})
   return
  }
 }
 if(e.key==='Escape'&&state.portal){clearTimeout(portalTimer);state.portal=0;body.classList.remove('portal');room?.wake();return}
 if(e.key==='Escape'){
  if(body.classList.contains('lang-open')){setLangMenu(false);$('#lang')?.focus({preventScroll:true});return}
  if(body.classList.contains('menu-open')){menu(false);$('.burger')?.focus({preventScroll:true});return}
  if(state.music)music(false)
  else if(!body.classList.contains('present'))skip()
  else if(visibleHero())act('top')
  return
 }
 // 严格保留音乐视图下的空格播放逻辑，不新增全局 Space 跳过
 if(state.music){
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();next()}
  if(e.code==='Space'&&!e.target.matches('button:not(.back)')){e.preventDefault();toggle()}
 }
})
window.addEventListener('scroll',updateScroll,{passive:true});window.addEventListener('resize',updateScroll)
motion.addEventListener('change',e=>{state.reduce=e.matches;updateMode()})
language();updateScroll()

const callbacks={ready(){body.classList.remove('waiting');body.classList.add('ready')},reveal,fallback,select:act,hover:hoverItem}
const engine=document.createElement('script')
engine.src='room.js?v=ws12p1'
engine.onload=async()=>{
 try{room=await window.startRoom($('#scene'),state,callbacks);window.atelier=room}
 catch(e){console.warn('3D scene unavailable',e);fallback()}
}
engine.onerror=fallback
if(new URLSearchParams(location.search).get('mode')==='lite')fallback()
else document.head.append(engine)
setTimeout(()=>{if(!body.classList.contains('present')&&!body.classList.contains('ready')){body.classList.add('waiting');skip()}},3700)
})()
