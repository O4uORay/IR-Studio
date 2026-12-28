// Window Seat Interactive · static, reviewed captures from IR Studio 1.0.0.
(() => {
  'use strict';
  const pages = [
    ['gallery', '素材库', 'Library',
      '按文件夹、分类相册或收藏浏览素材，让横图和竖图各自保留原来的比例。',
      'Browse by folder, album or favorite. Landscapes and portraits keep their proportions.'],
    ['inspector', '检视', 'Inspector',
      '选中一张图，在右侧查看配色、尺寸与标签，记下它让你想到的画面。',
      'Select an image to see its palette, dimensions and tags, then jot down an idea.'],
    ['search', '搜索', 'Search',
      '搜一搜「海岸」，把不同文件夹里的列车、海浪与旅行海报放在一起看。',
      'Search for “Coast” to bring trains, waves and travel posters together across folders.'],
    ['prism', 'IR Prism', 'IR Prism',
      '在同一张画布上裁剪、调色，叠加文字与图层。保存工程，随时接着画。',
      'Crop, adjust colors and layer text over an image. Save the project to pick up later.'],
    ['cut', 'IR Cut', 'IR Cut',
      '把选中的片段送到时间线，切分镜头、调整音量，再给画面配上字幕。',
      'Send a selection to the timeline. Split clips, adjust the sound and add captions.'],
    ['music', '音乐', 'Music',
      '翻看本地专辑，排好播放队列，切换到黑胶模式，跟着歌词听完一首歌。',
      'Queue tracks from local albums and follow the lyrics in the turntable player.'],
    ['bookshelf', '书架', 'Bookshelf',
      '把旅途中的照片与文字编成一本书，选一张喜欢的封面，放回书架。',
      'Turn travel photos and stories into a book, choose a cover and put it on the shelf.'],
    ['notebook', '笔记', 'Notes',
      '把参考图、创作思路与待办放在同一页，给下一次动手留个起点。',
      'Keep references, sketches of an idea and a checklist together on one page.']
  ];
  const paths = {
    prev: 'm15 5-7 7 7 7', next: 'm9 5 7 7-7 7',
    open: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
    close: 'M6 6l12 12M6 18 18 6',
    plus: 'M12 5v14M5 12h14', minus: 'M5 12h14'
  };
  const icon = key => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
  const wrap = i => (i + pages.length) % pages.length;
  let current = 0, destroy, go;

  window.showGalleryScene = id => {
    const index = pages.findIndex(row => row[0] === id);
    if (index < 0) return;
    if (go) go(index);
    else current = index;
  };

  window.renderGallery = (host, lang = 'zh') => {
    destroy?.();
    const en = lang === 'en';
    const tr = (zh,eng) => en ? eng : zh;
    const label = i => pages[i][en ? 2 : 1];
    const description = i => pages[i][en ? 4 : 3];
    const source = i => 'media/ui/' + pages[i][0] + (en ? '-en.webp' : '-zh.webp');
    const previous = tr('上一张','Previous');
    const next = tr('下一张','Next');
    const expand = tr('放大查看','View larger');
    const zoomIn = tr('放大','Zoom in');
    const zoomOut = tr('适应窗口','Fit to screen');
    const closeLabel = tr('关闭','Close');
    const title = tr('从收藏到创作','From collection to creation');
    const tools = (action, text) => '<button class="ws-key ws-'+action+'" type="button" data-ws="'+action+'" aria-label="'+text+'" title="'+text+'">'+icon(action)+'</button>';
    const back = tools('prev',previous), fwd = tools('next',next);
    host.innerHTML =
      '<div class="ws-stage">'+
        '<h2 class="ws-heading">'+title+'</h2>'+
        '<div class="ws-toggles" role="group" aria-label="'+tr('工作台实拍','Workspace screenshots')+'">'+
        pages.map((_,i)=>'<button type="button" class="ws-toggle" aria-pressed="false" data-page="'+i+'">'+label(i)+'</button>').join('')+'</div>'+
        '<p class="ws-legend" aria-live="polite" aria-atomic="true"></p>'+
        '<div class="ws-view">'+back+
          '<button type="button" class="ws-paper" aria-haspopup="dialog"><img class="ws-image" decoding="async" loading="lazy" alt=""></button>'+
        fwd+'</div>'+
        '<div class="ws-footer">'+back+'<button type="button" class="ws-expand" aria-haspopup="dialog">'+icon('open')+expand+'</button>'+fwd+'</div>'+
      '</div>'+
      '<dialog class="ws-zoom" aria-label="'+tr('IR Studio 界面实拍','IR Studio screenshots')+'">'+
        '<div class="ws-modalbar"><span class="ws-current" aria-live="polite"></span>'+
          '<div class="ws-actions">'+back+fwd+tools('plus',zoomIn)+tools('close',closeLabel)+'</div>'+
        '</div>'+
        '<div class="ws-pan"><button type="button" class="ws-focus" aria-label="'+zoomIn+'"><img alt="" draggable="false"></button></div>'+
      '</dialog>';
    const $ = selector => host.querySelector(selector);
    const tabs = [...host.querySelectorAll('.ws-toggle')];
    const sheet = $('.ws-paper'), image = $('.ws-image'), dialog = $('.ws-zoom');
    const focus = $('.ws-focus'), full = $('.ws-focus img'), pan = $('.ws-pan');
    const zoomKey = $('.ws-plus');
    let zoomed = false, transition, observer, available = false, revision = 0;
    let lastOpener;
    function resetZoom() {
      zoomed = false;
      pan.classList.remove('ws-enlarged');
      focus.style.width = '';
      focus.style.height = '';
      pan.scrollTop = pan.scrollLeft = 0;
      zoomKey.innerHTML = icon('plus');
      zoomKey.title = zoomIn;
      zoomKey.setAttribute('aria-label',zoomIn);
      focus.setAttribute('aria-label',zoomIn);
    }
    function toggleZoom(event) {
      if (zoomed) return resetZoom();
      if (!full.naturalWidth) return;
      const rect = focus.getBoundingClientRect();
      const fw = Math.min(rect.width, rect.height * full.naturalWidth / full.naturalHeight);
      const fh = fw * full.naturalHeight / full.naturalWidth;
      const clamp = v => Math.max(0,Math.min(1,v));
      const anchorX = (event?.detail || event?.pointerType) ? clamp(.5+(event.clientX-rect.left-rect.width/2)/fw) : .5;
      const anchorY = (event?.detail || event?.pointerType) ? clamp(.5+(event.clientY-rect.top-rect.height/2)/fh) : .5;
      const scale = Math.max(2, Math.min(3.5, full.naturalWidth/fw));
      zoomed = true;
      pan.classList.add('ws-enlarged');
      focus.style.width = Math.round(fw*scale)+'px';
      focus.style.height = Math.round(fh*scale)+'px';
      pan.scrollLeft = anchorX*pan.scrollWidth - pan.clientWidth/2;
      pan.scrollTop = anchorY*pan.scrollHeight - pan.clientHeight/2;
      zoomKey.innerHTML = icon('minus');
      zoomKey.title = zoomOut;
      zoomKey.setAttribute('aria-label',zoomOut);
      focus.setAttribute('aria-label',zoomOut);
    }
    function modalContent() {
      resetZoom();
      full.alt = image.alt;
      full.src = source(current);
      $('.ws-current').textContent = label(current);
    }
    function open(event) {
      lastOpener = event.currentTarget;
      modalContent();
      dialog.showModal();
      $('.ws-actions .ws-close').focus({preventScroll:true});
    }
    function change(index, animate = true) {
      const previous = current;
      const dest = wrap(index);
      const ticket = ++revision;
      const sign = dest===wrap(previous+1) ? 1 : dest===wrap(previous-1) ? -1 : Math.sign(dest-previous);
      current = dest;
      tabs.forEach((el,i)=>el.setAttribute('aria-pressed',String(i===dest)));
      $('.ws-legend').textContent = description(dest);
      sheet.setAttribute('aria-label',expand+' · '+label(dest));
      image.alt = 'IR Studio · '+label(dest);
      if (dialog.open) modalContent();
      if (!available) return;
      const apply = () => {
        if (ticket !== revision) return;
        transition?.cancel();
        image.src = source(dest);
        if (sign && animate && !dialog.open && image.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          transition = image.animate([
            { opacity:.48, transform:'translate3d('+(sign*2.2)+'%,0,0) scale(.992)'},
            { opacity:1, transform:'translate3d(0,0,0)' }
          ],{duration:340,easing:'cubic-bezier(.16,1,.3,1)'});
        }
      };
      if (animate && image.hasAttribute('src')) {
        const preload = new Image();
        preload.onload = apply;
        preload.onerror = apply;
        preload.src = source(dest);
      } else apply();
    }
    function action(event) {
      switch(event.currentTarget.dataset.ws) {
        case 'prev': change(current-1); break;
        case 'next': change(current+1); break;
        case 'plus': toggleZoom(); break;
        case 'close': dialog.close(); break;
      }
    }
    function navigate(event) {
      if(dialog.open) event.stopPropagation();
      if (zoomed || event.ctrlKey || event.altKey || event.metaKey) return;
      const delta = event.key==='ArrowLeft' ? -1 : event.key==='ArrowRight' ? 1 : 0;
      if(!delta) return;
      event.preventDefault();
      event.stopPropagation();
      change(current+delta);
      if(tabs.includes(event.target)) tabs[current].focus({preventScroll:true});
    }
    // Vertical scrolling stays native. When enlarged, leave both axes to the viewport.
    function gestures(el, tap) {
      let start, consumed = false;
      el.addEventListener('pointerdown', e => {
        consumed = false;
        start = !zoomed && e.isPrimary ? [e.clientX,e.clientY] : null;
        if (start) el.setPointerCapture(e.pointerId);
      });
      el.addEventListener('pointercancel', () => start=null);
      el.addEventListener('pointerup', e => {
        if(!start || !e.isPrimary) return;
        const dx=e.clientX-start[0],dy=e.clientY-start[1];
        start=null;
        if(Math.abs(dx)>38 && Math.abs(dx)>1.4*Math.abs(dy)){
          consumed=true;
          change(current-Math.sign(dx));
        } else if(e.pointerType==='touch' && Math.hypot(dx,dy)<10) {
          // Some touch browsers suppress the synthetic click after horizontal swipes.
          consumed=true;
          tap(e);
        }
      });
      // Avoid dispatching the same tap again to a newly opened image.
      el.addEventListener('touchend',event=>{
        if(consumed && event.cancelable) event.preventDefault();
      }, {passive:false});
      el.addEventListener('click',event=>{
        if(!consumed || !event.detail) tap(event);
        consumed = false;
      });
    }
    tabs.forEach((el,i)=>el.addEventListener('click',()=>change(i)));
    host.querySelectorAll('[data-ws]').forEach(el=>el.addEventListener('click',action));
    $('.ws-expand').addEventListener('click', open);
    gestures(sheet,open);
    gestures(focus,toggleZoom);
    $('.ws-stage').addEventListener('keydown',navigate);
    dialog.addEventListener('keydown',navigate);
    dialog.addEventListener('close',()=>{
      resetZoom();
      if(lastOpener?.isConnected) lastOpener.focus({preventScroll:true});
    });
    dialog.addEventListener('click', e=>{if(e.target===dialog) dialog.close()});
    go=change;
    change(current,false);
    const load = () => {
      observer?.disconnect();
      available=true;
      change(current,false);
    };
    if(typeof IntersectionObserver==='function'){
      observer = new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))load()},{rootMargin:'420px'});
      observer.observe(host);
    } else load();
    destroy = () => {
      revision++;
      if(dialog.open)dialog.close();
      transition?.cancel();
      observer?.disconnect();
    };
  };
})();


