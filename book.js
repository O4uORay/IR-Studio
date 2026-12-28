/* Window Seat. Opening a new notebook is the first point at which it requests artwork. */
(() => {
  const stories = [
    {
      image: 'rail', time: '08:24', tape: '#fdc576', colors: ['#2b82b5','#bbbada','#ca5032','#694f94'],
      zh:['白猫坐上了车顶','一只白猫坐在海边电车顶，仰望蓝天。','海岸电车','在海边等车，碰见一只白猫。它比我更会挑座位，整片海都是它的窗景。','收进素材库，标上「海岸」和「列车」。下次想起这段路，随便搜哪个词都能找到它。','素材库'],
      en:['A seat by the sea','A white cat sits atop a train beside the sea.','Morning train','I met a white cat at the station. It picked the best seat on the train, with the whole sea for a window.','I saved the picture in IR Studio and tagged it “coast” and “train”. Either word will take me back.','Library']
    },
    {
      image:'poppy', time:'13:06', tape:'#8ac5ba', colors:['#f69720','#d44124','#c9b469','#267266'],
      zh:['记住这一点橙','暖阳下开放的橙色虞美人。','午后花田','绕过山坡，花开得正好。橙色的花瓣很薄，阳光穿过去，边缘就亮了起来。','把照片贴进笔记。明天再试试用画册里的笔刷，画出花瓣透光的样子。','笔记本与画册'],
      en:['A shade of orange','Orange poppies glowing in the afternoon sun.','Poppy field','Just beyond the bend, a field of orange poppies. The sun caught the edge of each petal and lit it up.','I put this picture in a note for tomorrow. Try a brush in the sketchbook and see if I can paint that light.','Notes & sketches']
    },
    {
      image:'sun', time:'18:32', tape:'#adb2ed', colors:['#dc3e1c','#e3b87c','#497da9','#263858'],
      zh:['给海风选一首歌','红日下的小帆船与蓝色海浪。','日落唱片','傍晚，列车的声音远了。潮水一下接一下拍着岸，正好合上了耳机里的节拍。','给这首曲子画一个红太阳，就叫它 Sunbound 吧。回到桌前，再用黑胶模式听一遍。','音乐'],
      en:['A song for sunset','A tiny sailboat between a red sun and blue waves.','Sunbound','The train faded into the distance. For a few bars, the waves were keeping time with the song in my headphones.','I drew a red sun for the cover and called the track Sunbound. Back at my desk, I’ll play it again in vinyl mode.','Music']
    },
    {
      image:'night', time:'21:17', tape:'#dda0b4', colors:['#bcd5e6','#7778cb','#444a8d','#1d2d51'],
      zh:['回程的最后一帧','月光和星空倒映在深蓝色的湖面。','星夜归途','天黑以后，窗外只剩月光和水面上的星星。我把这片深蓝留给了片尾。','从视频里截下这一帧，在 Prism 调好颜色，再到 Cut 里剪出回程的几秒钟。今天的故事就停在这里。','IR Prism 与 IR Cut'],
      en:['The last frame','Moonlight and stars reflected in a dark blue lake.','Night crossing','After dark, all I could see through the window was moonlight and a lake full of stars. I kept that blue for the ending.','I took a frame from the video, adjusted its color in Prism and trimmed the ride home in Cut. This is where the story ends.','IR Prism & IR Cut']
    }
  ]
  const doodles = [
    '<path d="M19 47Q14 43 16 34L20 13Q21 10 24 13L34 23Q44 20 55 23L64 11Q68 6 68 13L72 34Q77 56 45 58Q29 59 19 47Z M30 35Q33 40 37 35M51 35Q55 40 58 35M42 39L46 39L44 41Z M44 41Q41 46 38 44M44 41Q46 46 50 44M22 40L8 38M21 44L6 47M65 38L79 35M67 42L81 44M18 59Q12 63 19 65Q39 68 61 64 M78 15L90 11M82 20L94 21"/>',
    '<path d="M21 65Q42 57 49 32 M33 58Q5 56 11 46Q21 36 33 58M39 51Q53 33 69 41Q60 54 39 51M48 31Q30 39 24 24Q20 12 39 18Q32 1 49 6Q63 8 57 22Q73 6 77 20Q80 36 59 30Q74 40 59 41Q49 41 48 31ZM50 25a3 3 0 1 0 .1 0"/>',
    '<path d="M32 51L32 17L69 8V44M33 25L69 16 M32 49C21 40 4 57 15 61Q29 64 32 49 M69 42C57 34 41 53 53 55Q68 58 69 42M78 13Q88 17 83 26M84 6Q99 13 90 28"/>',
    '<path d="M54 9Q34 40 74 49C42 75 6 28 54 9Z M72 13L74 22L81 24L74 26L72 36L69 26L61 24L69 22ZM13 33L15 41L23 43L15 45L13 53L11 45L5 43L11 41Z M89 40l1 6 5 2-5 1-1 6-1-6-4-1 4-2Z"/>'
  ]
  const icon = (name, path) => window.ico?.(name,20) ||
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="'+path+'"/></svg>'
  const num = index => String(index+1).padStart(2,'0')

  function sheet(index,lang) {
    const {time, image, tape, colors}=stories[index]
    const [title,alt,caption,body,end,label]=stories[index][lang]
    return '<div class="wsb-pages" style="--paper-tape:'+tape+'">' +
      '<div class="wsb-leaf wsb-l"><div class="wsb-picture"><img draggable="false" src="media/'+image+'.webp" alt="'+alt+'">'+
      '<div class="wsb-caption"><span>'+caption+'</span><div class="wsb-swatches">'+colors.map(c=>'<i style="background:'+c+'"></i>').join('')+'</div></div></div></div>'+
      '<div class="wsb-leaf wsb-r"><div class="wsb-text">'+
        '<div class="wsb-time"><i></i> Window Seat <span></span><time>'+time+'</time></div>'+
        '<h2>'+title+'</h2><p>'+body+'</p><p>'+end+'</p>'+
        '<div class="wsb-foot"><div>'+label+'</div><svg width="88" height="62" viewBox="0 0 100 70" stroke="currentColor" fill="none" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+doodles[index]+'</svg></div></div></div></div>'
  }

  let active=null
  window.openBook = language => {
    if (active) return
    const lang=language==='en'?'en':'zh'
    const t=(zh,en)=>lang==='en'?en:zh
    const dialog=document.createElement('dialog')
    active=dialog
    dialog.className='wsb-dialog'
    dialog.lang=lang
    dialog.setAttribute('aria-label',t('Window Seat 创作手帐','Window Seat journal'))
    const prev=t('上一页','Previous page'), next=t('下一页','Next page')
    dialog.innerHTML='<div class="wsb-head"><span>'+t('创作手帐','Studio journal')+'</span><button class="wsb-close" aria-label="'+t('关闭手帐','Close journal')+'" autofocus>'+icon('X','M5 5L19 19M5 19L19 5')+'</button></div>'+
      '<div class="wsb-cover"><div class="wsb-bookmark"></div><div class="wsb-stack"></div>'+
      '<div class="wsb-viewport">'+sheet(0,lang)+'</div></div>'+
      '<div class="wsb-nav"><button class="wsb-prev" aria-label="'+prev+'">'+icon('ChevronLeft','M14 6L8 12L14 18')+'</button>'+
      '<span role="status" aria-live="polite" class="wsb-index"></span>'+
      '<button class="wsb-next" aria-label="'+next+'">'+icon('ChevronRight','M10 6L16 12L10 18')+'</button></div>'
    document.body.append(dialog)
    const $=q=>dialog.querySelector('.wsb-'+q)
    const viewport=$('viewport')
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    const mobile=matchMedia('(max-aspect-ratio: 1/1)')
    const oldScroll=document.documentElement.style.overflow
    document.documentElement.style.overflow='hidden'
    let current=0, animating=false, frame=0, pointer=null
    function refresh(){
      $('prev').disabled = current===0
      $('next').disabled = current===stories.length-1
      $('index').innerHTML='<b>'+num(current)+'</b> <i>/</i> '+num(stories.length-1)
      viewport.dataset.first=String(current===0)
      viewport.dataset.last=String(current===stories.length-1)
      // Prefetch just the next illustration after the reader has opened the book.
      if (stories[current+1]) {
        const preview=new Image()
        preview.fetchPriority="low"
        preview.src="media/"+stories[current+1].image+".webp"
      }
    }
    function turn(dir) {
      const target=current+dir
      if (animating || !stories[target]) return
      const old=viewport.firstElementChild
      current=target
      viewport.insertAdjacentHTML('beforeend',sheet(current,lang))
      const incoming=viewport.lastElementChild
      refresh()
      if(reduced.matches||document.documentElement.classList.contains('still')) { old.remove();return }
      animating=true
      const narrow=mobile.matches
      // Rotate one intact sheet about the binding. The visible side changes
      // only when edge-on, so no independently antialiased seams can appear.
      const stage=document.createElement('div')
      stage.className='wsb-turn'
      stage.ariaHidden='true'
      const oldSide=old.children[dir===1?1:0]
      const newSide=incoming.children[dir===1?0:1]
      const front=narrow?(dir===1?old:incoming):oldSide
      const back=narrow?null:newSide
      function side(template, onRight) {
        const piece=document.createElement('div')
        piece.className='wsb-sheet '+(onRight?'wsb-from-right':'wsb-from-left')
        piece.style.setProperty('--paper-tape',template.closest('.wsb-pages').style.getPropertyValue('--paper-tape'))
        const page=template.cloneNode(true)
        page.style.inset='0'
        page.style.width='100%'
        page.style.boxShadow='none'
        piece.append(page)
        stage.append(piece)
        return piece
      }
      const recto=side(front,narrow||dir===1)
      const verso=back?side(back,dir===-1):null
      if(!narrow){
        oldSide.style.visibility='hidden'
        newSide.style.visibility='hidden'
      }else if(dir===1)old.style.visibility='hidden'
      else incoming.style.visibility='hidden'
      old.ariaHidden='true'
      viewport.append(stage)
      const start=performance.now()
      function render(now){
        const t=Math.min(1,Math.max(0,(now-start)/(narrow?490:700)))
        const eased=.5-.5*Math.cos(Math.PI*t)
        const u=narrow&&dir<0?1-eased:eased
        const angle=narrow?u*90:u*180
        const bend=Math.sin(Math.PI*u)
        const showingFront=angle<=90
        recto.hidden=!showingFront
        if(verso)verso.hidden=showingFront
        const sheet=showingFront?recto:verso
        if(sheet){
          const right=narrow||dir===1
          const tilt=(showingFront?-angle:180-angle)*(right?1:-1)
          const d=Math.abs(tilt)/90
          sheet.style.transform='rotateY('+tilt+'deg) skewY('+(d*bend*(tilt<0?-1.4:1.4))+'deg)'
          sheet.style.setProperty('--fold',d.toFixed(4))
          sheet.style.setProperty('--roll',(21+d*56)+'%')
          sheet.style.opacity=Math.min(1,(90-Math.abs(tilt))/2.4)
        }
        stage.style.setProperty('--rise',bend.toFixed(4))
        if(t<1)frame=requestAnimationFrame(render)
        else{
          if(!narrow)newSide.style.visibility=''
          incoming.style.visibility=''
          old.remove();stage.remove()
          animating=false
        }
      }
      render(start)
    }
    $('prev').onclick=()=>turn(-1)
    $('next').onclick=()=>turn(1)
    $('close').onclick=()=>dialog.close()
    dialog.onclick=e=>{ if(e.target===dialog)dialog.close() }
    dialog.onkeydown=e=>{
      e.stopPropagation()
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
        e.preventDefault()
        turn(e.key==='ArrowRight'?1:-1)
      }
    }
    viewport.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0||animating)return
      pointer={x:e.clientX,y:e.clientY,id:e.pointerId}
      viewport.setPointerCapture(e.pointerId)
    }
    viewport.onpointercancel=()=>{pointer=null}
    viewport.onpointerup=e=>{
      if(pointer?.id!==e.pointerId)return
      const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y
      pointer=null
      if(Math.abs(dy)>Math.max(12,Math.abs(dx)))return
      const box=viewport.getBoundingClientRect()
      if(Math.abs(dx)>24)turn(dx<0?1:-1)
      else turn(e.clientX<box.left+box.width/2?-1:1)
    }
    dialog.onclose=()=>{
      cancelAnimationFrame(frame)
      document.documentElement.style.overflow=oldScroll
      dialog.remove()
      active=null
    }
    refresh()
    dialog.showModal()
  }
})()
