import {useReaderIndex} from './useReaderIndex'
import { uiLanguages } from '../../utils/i18n/languages'
import {ManualLanguage, useManualLocale, useReadingBlocks} from './ManualLanguage'
import {manualId} from '../../utils/notebookBookshelfModel'
import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {ExportBook} from './NotebookProjects'
import {BookContents} from './BookContents'
import {contentsFor,remapContents} from '../../utils/bookContents'
import {readPlace,type Place} from '../../utils/bookshelfStore'
import {BookPageControls} from './BookPageControls'
import {BookJournal,type JournalHandle} from './BookJournal'
import {Paintbrush} from 'lucide-react'
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {useBookPagination} from "./useBookPagination"
import {defaults,getPaperSettings,savePaper,paperSound} from '../../utils/bookSound'
import {Check,SlidersHorizontal,BookmarkPlus,Volume2,VolumeX,List,ArrowLeft,ArrowUp,ArrowDown,Search,X} from 'lucide-react'
import {insert,move,paragraph,updateImage,type Book,type Block,type Photo} from '../../utils/notebookBookshelfModel'
import {rememberPlace,writeShelf,useShelf} from '../../utils/bookshelfStore'
import {importPhoto,type BookMedia} from './bookMedia'
import {BookDiagram} from './BookDiagram'

// Append the same mounted paragraphs over several paints while the jacket
// moves. Skipping the animation still reveals the whole book immediately.
function ReadingBlocks({opening,children}:{opening:boolean;children:ReactNode[]}) {
  const [ready,setReady]=useState(0)
  const length=children.length
  useEffect(()=>{
    if(!opening || !length)return
    const batch=Math.max(8,Math.ceil(length/12))
    let n=0,frame=requestAnimationFrame(append)
    function append(){
      n+=batch
      setReady(n)
      if(n<length)frame=requestAnimationFrame(append)
    }
    return ()=>cancelAnimationFrame(frame)
  },[opening,length])
  return opening?children.slice(0,ready):children
}

export function BookPages({book,phase,cover,save,media,rename,back,toast}:{
  phase:'opening'|'closing'|null;cover:ReactNode;book:Book;save:(b:Book)=>void;media:BookMedia;rename:()=>void;back:()=>void;toast:(s:string)=>void
}) {
  const locale = useUiLocale()

  const {shelf,status}=useShelf()
  const [brush,setBrush]=useState(false)
  const [inline,asBlock]=useState(false)
  const journal=useRef<JournalHandle>(null)
  const [edit,editing]=useState(!book.artwork?.length && book.blocks.length===1 && book.blocks[0].kind==='text' && !book.blocks[0].text)
  const [sound,changeSound]=useState(getPaperSettings)
  const mode=book.mode??'spread'
  const scroll=mode==='scroll'
  const [prefs,settings]=useState(false)
  useEffect(()=>{
    if(!prefs)return
    const dismiss=(e:PointerEvent)=>{
      if(!(e.target as Element).closest('.bk-options,[data-reading-options]'))settings(false)
    }
    document.addEventListener('pointerdown',dismiss)
    return ()=>document.removeEventListener('pointerdown',dismiss)
  },[prefs])
  const sidebar=useReaderIndex()
  const [contents,showContents]=useState(()=>{
    const last=readPlace(book.id)
    const hasPlace=last?.id&&book.blocks.some(b=>b.id===last.id)
    return !edit && !hasPlace && (book.id===manualId||!!book.showContents)
  })

  const t=(zh:string,en:string)=>locale==='en'?en:ui(zh)
  const opening=phase==='opening'
  const closing=phase==='closing'
  const updateSound=(next:typeof sound)=>{changeSound(next);savePaper(next)}
  function leave(){
    sidebar.dismiss()
    settings(false)
    back()
  }
  const [menu,openMenu]=useState(false)
  const [search,showFind]=useState(false)
  const full=contents&&!edit&&!brush&&!search&&!prefs&&!menu
  const closed=!sidebar.visible||full
  const [query,find]=useState('')
  const [index,go]=useState(0)
  const [preview,zoom]=useState<ReactNode>()
  const [busy,loading]=useState(false)
  const input=useRef<HTMLInputElement>(null)
  const pane=useRef<HTMLDivElement>(null)
  // Only project the exact shipped guide at read time. Never feed translated blocks to save().
  const [manualLocale,setManualLocale] = useManualLocale(locale)
  const guide = book.id === manualId && !edit
  const guideLabels = guide ? uiLanguages[manualLocale].catalog() : undefined
  const bookTitle = guideLabels && book.title === 'IR Studio 产品说明书' ? guideLabels[book.title] ?? book.title : book.title
  const subtitle = guideLabels && book.subtitle === '使用指南  ·  V1.0' ? guideLabels[book.subtitle] ?? book.subtitle : book.subtitle
  const readingBlocks = useReadingBlocks(book,guide,manualLocale)
  const hasRead=useRef(false)
  const hasJournal=useRef(false)
  const reserve=guide&&full&&!hasRead.current
  const needsJournal=hasJournal.current||edit||brush||!!book.artwork?.length
  const page=useBookPagination(pane,book.id,edit,!!preview||!!phase||brush||menu||full||sidebar.popup,
    search?query:"",sidebar.compact&&mode==='spread'?'single':mode,readingBlocks,opening,scroll&&needsJournal)
  useLayoutEffect(()=>{
    if(!full)hasRead.current=true
    if(needsJournal)hasJournal.current=true
    // A contents jump can prepare the opposite face before React commits
    // the artwork. Refresh just that face if it copied a reserved rectangle.
    if(!reserve && pane.current?.parentElement?.querySelector(':scope > .bk-sheet [data-guide-reserved]'))
      page.locate(page.place.current,null,false)
  },[full,needsJournal,reserve])
  const locate=useRef<HTMLInputElement>(null)
  const caret=useRef({id:book.blocks.find(b=>b.kind==='text')?.id??'',offset:0})
  const latest=useRef({book,save})
  latest.current={book,save}
  const live=useRef(true)
  useEffect(()=>{live.current=true;return ()=>{live.current=false}},[])
  const blocks=book.blocks
  const replace=(next:Block[])=>{
    function relocate(mark:{id:string;offset:number}){
    const before=blocks.find(x=>x.id===mark.id)
    const after=next.find(x=>x.id===mark.id)
    if(!after)return {...mark,id:next[Math.min(blocks.indexOf(before!),next.length-1)]?.id??'',offset:0}
    if(before?.kind!=='text'||after.kind!=='text'||before===after)return mark
    let prefix=0
    const a=before.text,b=after.text
    while(prefix<Math.min(a.length,b.length)&&a[prefix]===b[prefix])prefix++
    return mark.offset<=prefix?mark:{...mark,offset:Math.min(b.length,Math.max(prefix,mark.offset+b.length-a.length))}
    }
    save({...book,blocks:next,toc:remapContents(book.toc,blocks,next),marks:book.marks?.map(mark=>({...mark,...relocate(mark)})),
      artwork:book.artwork?.map(a=>({...a,anchor:relocate(a.anchor)}))})
  }
  function add(photos:Photo[],pos=caret.current) {
    if(!photos.length || !live.current)return
    if(!inline){journal.current?.add(photos);return}
    const {book:b,save:commit}=latest.current
    const next=insert(b.blocks,pos.id,pos.offset,photos)
    const last=next.findIndex(x=>x.kind==='image'&&x.source===photos.at(-1))
    caret.current={id:next[last+1].id,offset:0}
    const shift=<T extends Place>(entry:T)=>entry.id===pos.id&&entry.offset>=pos.offset?
      {...entry,id:next[last+1].id,offset:entry.offset-pos.offset}:entry
    commit({...b,blocks:next,toc:b.toc?.map(shift),artwork:b.artwork?.map(a=>a.anchor.id===pos.id&&a.anchor.offset>pos.offset?
      {...a,anchor:{id:next[last+1].id,offset:a.anchor.offset-pos.offset}}:a),marks:b.marks?.map(m=>m.id===pos.id && m.offset>pos.offset?
      {...m,id:next[last+1].id,offset:m.offset-pos.offset}:m)})
  }
  async function importFiles(files:FileList) {
    const pos={...caret.current}
    const photos:Photo[]=[]
    loading(true)
    try {for(const file of Array.from(files)) photos.push(await importPhoto(file))}
    catch(err){toast(String(err))}
    finally{add(photos,pos);loading(false)}
  }
  const outline=useMemo(()=>contentsFor(readingBlocks,book.toc),[readingBlocks,book.toc])
  const hits=useMemo(()=>{
    const list:{id:string;start:number}[]=[]
    const word=query.toLowerCase()
    if(search && word) for(const b of readingBlocks) {
      const value=(b.kind==='text'?b.text:b.caption).toLowerCase()
      for(let i=value.indexOf(word);i>=0;i=value.indexOf(word,i+word.length))list.push({id:b.id,start:i})
    }
    return list
  },[readingBlocks,search,query])
  const active=hits[index%hits.length]
  const jump=(id:string,offset:number,length:number)=>{
    sidebar.dismiss(!edit)
    showContents(false)
    page.locate({id,offset})
    if(!edit||search&&!scroll)return
    const block=document.getElementById('book-'+id)
    const field=block?.querySelector('textarea,input') as HTMLTextAreaElement|HTMLInputElement|null
    if(field) {
      field.focus({preventScroll:true})
      field.setSelectionRange(offset,offset+length)
      if(!scroll)return
      const before=field.value.slice(0,offset)
      const mirror=document.createElement('div')
      Object.assign(mirror.style,{position:'fixed',visibility:'hidden',width:field.clientWidth+'px',whiteSpace:'pre-wrap',
        font:getComputedStyle(field).font,lineHeight:getComputedStyle(field).lineHeight,overflowWrap:'anywhere'})
      mirror.style.letterSpacing=getComputedStyle(field).letterSpacing
      mirror.textContent=before+'|'
      document.body.append(mirror)
      if(pane.current)page.scrollToAnchor(pane.current.scrollTop+field.getBoundingClientRect().top-pane.current.getBoundingClientRect().top+mirror.offsetHeight-pane.current.clientHeight*.33)
      mirror.remove()
    } else (block?.querySelector('[data-line="'+offset+'"]')??block)?.scrollIntoView({block:'start'})
  }
  useLayoutEffect(()=>{
    if(!active)return
    if(edit&&scroll) {
      const typing=document.activeElement===locate.current
      jump(active.id,active.start,query.length)
      if(typing)locate.current?.focus({preventScroll:true})
    } else page.locate({id:active.id,offset:active.start},pane.current?.querySelector('mark.current'))
  },[active?.id,active?.start,edit,query,index])
  useEffect(()=>{
    function key(e:KeyboardEvent) {
      if(brush||preview&&e.key!=='Escape')return
      if(sidebar.popup&&(e.ctrlKey||e.metaKey)&&['g','f'].includes(e.key.toLowerCase()))sidebar.dismiss()
      if(full&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();showContents(false);return}
      if((e.ctrlKey||e.metaKey)&&['g','f'].includes(e.key.toLowerCase()))showContents(false)
      if(menu&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();openMenu(false);return}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='g'&&!scroll){
        e.preventDefault();e.stopImmediatePropagation();settings(false);showFind(false);openMenu(true);return
      }
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){
        e.preventDefault();e.stopImmediatePropagation();openMenu(false);settings(false);showFind(true)
        requestAnimationFrame(()=>locate.current?.select())
      } else if(e.key==='Escape'&&prefs) {
        e.preventDefault();e.stopImmediatePropagation();settings(false)
      } else if(e.key==='Escape'&&(search||preview)) {
        e.preventDefault();e.stopImmediatePropagation()
        if(preview)zoom(undefined);else showFind(false)
      }
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  },[search,preview,prefs,brush,menu,scroll,full,sidebar.popup])
  function highlight(text:string,id:string,start=0) {
    if(!search||!query)return text
    const nodes:ReactNode[]=[]
    let cursor=0
    const str=text.toLowerCase(),word=query.toLowerCase()
    for(let i=str.indexOf(word);i>=0;i=str.indexOf(word,cursor)){
      nodes.push(text.slice(cursor,i),<mark key={i} className={active?.id===id&&active.start===start+i?'current':''}>{text.slice(i,i+word.length)}</mark>)
      cursor=i+word.length
    }
    return [...nodes,text.slice(cursor)]
  }
  function textBlock(b:Extract<Block,{kind:'text'}>){
    const field=edit&&!(search&&!scroll)&&<textarea aria-label={ui("书本正文")} rows={1} placeholder={ui("开始写作，输入 # 空格创建章节")}
      value={b.text} onFocus={e=>{page.caretActive.current=true;caret.current={id:b.id,offset:e.currentTarget.selectionStart}}}
      onBlur={e=>caret.current={id:b.id,offset:e.currentTarget.selectionStart}}
      onSelect={e=>{page.caretActive.current=true;caret.current={id:b.id,offset:e.currentTarget.selectionStart}}}
      onChange={e=>{
        caret.current={id:b.id,offset:e.currentTarget.selectionStart}
        replace(blocks.map(x=>x.id===b.id?{...b,text:e.target.value}:x))
      }}
      onDrop={e=>{if(e.dataTransfer.files.length)caret.current={id:b.id,offset:e.currentTarget.selectionStart}}}/>
    if(scroll&&edit)return field
    let offset=0
    const lines=b.text.split('\n').map((line,i)=>{
      const start=offset
      offset+=line.length+1
      const prefix=line.match(/^#{1,3}\s+/)?.[0]??''
      return prefix?<h2 key={i} data-line={start}>{highlight(line.slice(prefix.length),b.id,start+prefix.length)}</h2>
        :<p key={i} data-line={start}>{highlight(line,b.id,start)}</p>
    })
    return <><div className="bk-typeset" aria-hidden={edit&&!search||undefined}>{lines}</div>{field}</>
  }
  // Reuse the static paragraphs across page turns and position updates.
  // Editors and search marks always receive fresh handlers and offsets.
  const staticText = useMemo(() => {
    if (edit || search) return null
    return readingBlocks.map(b => b.kind === 'text'
      ? <div id={'book-'+b.id} data-sheet-id={b.sheet} key={b.id}>{textBlock(b)}</div>
      : null)
  }, [readingBlocks, edit, search])

  function picture(b:Extract<Block,{kind:'image'}>,i:number) {
    const src='diagram' in b.source?undefined:media.url(b.source)
    const art='diagram' in b.source?<BookDiagram reserve={reserve} index={b.source.diagram} language={guide?manualLocale:locale} alt={b.caption}/>:
      src?<img src={src} alt={b.caption||ui("书中插图")} loading="lazy"/>:<span>{ui("图片暂不可用")}</span>
    const rotation=b.rotation??0
    const controls=edit&&inline&&!search
    const setSize=(percent:number)=>replace(updateImage(blocks,b.id,{percent}))
    if(edit&&!search&&!inline&&src&&!('diagram' in b.source))return <figure data-size={b.width} style={b.percent?{width:b.percent+'%'}:undefined}>
      <button className="bk-photo card-source" aria-label={ui("选择插图")} draggable={false}
        onDragStart={e=>e.preventDefault()} onPointerDown={e=>journal.current?.lift(e,b.id)}>
        <span className="bk-rotate" style={{transform:'rotate('+rotation+'deg)'}}>{art}</span>
      </button>
      <figcaption>{b.caption}</figcaption>
    </figure>
    return <figure data-size={b.width} style={b.percent?{width:b.percent+'%'}:undefined}>
      <button className="bk-photo" aria-label={ui("放大插图")}
        onMouseDown={e=>{if(!edit)e.preventDefault()}}
        onClick={()=>{
          if(!edit)page.locate({id:b.id,offset:0})
          zoom(<span style={{display:'block',transform:'rotate('+rotation+'deg)'}}>{art}</span>)
        }}><span className="bk-rotate" style={{transform:'rotate('+rotation+'deg)'}}>{art}</span></button>
      {controls&&<button type="button" className="bk-handle" aria-label={ui("拖动调整图片大小")} title={ui("左右拖动调整图片大小")}
        onPointerDown={e=>{
          e.preventDefault()
          const grip=e.currentTarget,fig=grip.parentElement!,box=fig.getBoundingClientRect()
          const container=fig.parentElement!.clientWidth
          grip.setPointerCapture(e.pointerId)
          let value=b.percent??Math.round(box.width/container*100)
          grip.onpointermove=m=>{
            value=Math.max(18,Math.min(100,Math.round((box.width+2*(m.clientX-e.clientX))*100/container)))
            fig.style.width=value+'%'
          }
          grip.onlostpointercapture=()=>{grip.onpointermove=null;grip.onlostpointercapture=null;setSize(value)}
        }}>↘</button>}
      {controls?<><figcaption>{b.caption}</figcaption><input aria-label={ui("图注")} placeholder={ui("添加图注")} value={b.caption}
        onChange={e=>replace(updateImage(blocks,b.id,{caption:e.target.value}))}/>
        <div className="bk-image-actions">{([ui("紧凑小图"),ui("适中居中"),ui("通栏大图")] as const).map((name,w)=>
          <button key={name} aria-pressed={!b.percent&&b.width===w} onClick={()=>replace(updateImage(blocks,b.id,{percent:undefined,width:w as 0|1|2}))}>{name}</button>)}
          <button aria-label={ui("向左旋转")} onClick={()=>replace(updateImage(blocks,b.id,{rotation:(rotation+270)%360}))}>↶</button>
          <button aria-label={ui("向右旋转")} onClick={()=>replace(updateImage(blocks,b.id,{rotation:(rotation+90)%360}))}>↷</button>
          <input type="number" min="18" max="100" aria-label={ui("图片宽度")} value={b.percent??[42,78,100][b.width]} onChange={e=>setSize(+e.target.value)}/>
          {!('diagram' in b.source)&&<button onClick={e=>{
            const rect=e.currentTarget.getBoundingClientRect()
            journal.current?.target(rect.left,rect.top)
            if(!('diagram' in b.source))journal.current?.add([b.source],b.id)
          }}>{ui("转为自由贴图")}</button>}
          {!book.toc?.some(e=>e.id===b.id)&&<button data-toc-image onClick={()=>{
            save({...book,toc:[...book.toc??[],{id:b.id,offset:0,level:1,label:b.caption.trim().slice(0,160)||t('插图','Illustration')}]})
            sidebar.setVisible(true)
            page.locate({id:b.id,offset:0})
          }}>{t('加入目录','Add to contents')}</button>}
          <button aria-label={ui("上移图片")}   disabled={!i||blocks[i-1]?.sheet!==b.sheet} onClick={()=>replace(move(blocks,i,i-1))}><ArrowUp size={14}/></button>
          <button aria-label={ui("下移图片")} disabled={i===blocks.length-1||blocks[i+1]?.sheet!==b.sheet} onClick={()=>replace(move(blocks,i,i+1))}><ArrowDown size={14}/></button>
          <button onClick={()=>replace([...blocks.slice(0,i+1),{...paragraph(),sheet:b.sheet},...blocks.slice(i+1)])}>{ui("下方加段")}</button>
          <button onClick={()=>replace(updateImage(blocks,b.id,null))}>{ui("移除")}</button>
        </div></>:<figcaption>{highlight(b.caption,b.id)}</figcaption>}
    </figure>
  }
  function directoryTarget():Place{
    const selected=caret.current
    if(edit&&page.caretActive.current&&blocks.some(b=>b.id===selected.id))return selected
    return page.place.current
  }
  function jumpFromContents(pos:Place){
    if(search)showFind(false)
    jump(pos.id,pos.offset,0)
  }
  const directory={book,index:outline,page,active:page.focused,title:bookTitle,save,jump:jumpFromContents,target:directoryTarget}
  return <section className="bk-page" data-transition={phase??undefined} inert={!!phase} onPaste={e=>{
    if(edit&&!brush&&e.clipboardData.files.length){
      e.preventDefault()
      if(e.target instanceof HTMLTextAreaElement) caret.current.offset=e.target.selectionStart
      if(!busy)void importFiles(e.clipboardData.files)
    }
  }} onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}}
    onDrop={e=>{if(e.dataTransfer.files.length){e.preventDefault();e.stopPropagation();if(edit&&!brush&&!busy){journal.current?.target(e.clientX,e.clientY);void importFiles(e.dataTransfer.files)}}}}>
    <header className="bk-reader-tools"><button disabled={busy} onClick={leave}><ArrowLeft size={15}/>{ui("书架")}</button>
      <button ref={sidebar.trigger} disabled={brush} data-book-index aria-label={ui("切换目录")} title={ui("切换目录")}
        aria-expanded={full||!closed} onClick={()=>{showContents(false);sidebar.setVisible(!full&&closed)}}><List size={16}/></button>
      <button className="bk-title" title={bookTitle} data-tip={ui("编辑书名与封面")} onClick={rename}><span>{bookTitle}</span></button>
      {book.id===manualId&&!edit&&<ManualLanguage value={manualLocale} onChange={setManualLocale}/>}
      <button disabled={!status.includes('失败')} onClick={()=>shelf&&writeShelf(shelf)}
        className={!busy&&status==='已保存'?'bk-saved':undefined}
        title={busy?ui("导入中…"):ui(status)} aria-label={busy?ui("导入中…"):ui(status)}>
        {!busy&&status==='已保存'&&<Check size={15} aria-hidden/>}
        <span>{busy?ui("导入中…"):ui(status)}</span>
      </button>
      {edit&&!brush&&!search&&<><button className="bk-legacy-switch" title={ui("当前插图模式 · 点击切换自由贴图或段落插图")} onClick={()=>asBlock(!inline)}>{inline?ui("段落插图"):ui("自由贴图")}</button><button disabled={busy} onClick={()=>input.current?.click()}>{ui("插入本地图")}</button>
        <input hidden type="file" multiple accept="image/png,image/jpeg,image/webp" ref={input} onChange={e=>{
          if(e.target.files)void importFiles(e.target.files)
          e.target.value=''
        }}/>
        <button onClick={()=>media.pick(photos=>add(photos))}>{ui("图库选图")}</button></>}
      <button aria-pressed={brush} title={ui("画笔 · Esc 退出")} onClick={()=>{
        showContents(false);settings(false);showFind(false)
        if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
        setBrush(!brush)
      }}><Paintbrush size={15}/>{ui("画笔")}</button>
      <div className="bk-sound">
        <button title={sound.enabled?ui("关闭翻书音效"):ui("开启翻书音效")} aria-label={ui("翻书音效")} aria-pressed={sound.enabled}
          onClick={()=>{updateSound({...sound,enabled:!sound.enabled});if(!sound.enabled)paperSound('brush')}}>
          {sound.enabled?<Volume2 size={16}/>:<VolumeX size={16}/>}</button>
        <input type="range" min="0" max="100" aria-label={ui("翻书音量")} value={sound.volume} title={ui("翻书音量 ")+sound.volume+'%'}
          onChange={e=>updateSound({...sound,volume:Number(e.target.value)})} onPointerUp={()=>paperSound('brush')}/>
      </div>
      <button aria-label={ui("添加书签")} title={ui("收藏当前阅读位置")} onClick={()=>{
        const pos=edit?caret.current:page.place.current
        const marks=book.marks??[]
        const block=blocks.find(b=>b.id===pos.id)
        if(!marks.some(x=>x.id===pos.id&&x.offset===pos.offset))
          save({...book,marks:[...marks,{...pos,label:(block?.kind==='text'?block.text.slice(pos.offset,pos.offset+18):block?.caption)||book.title}]})
        showContents(false);sidebar.setVisible(true)
      }}><BookmarkPlus size={16}/></button>
      {book.id!==manualId&&<ExportBook book={book} toast={toast} disabled={busy}/>}
      <button disabled={brush} data-reading-options aria-label={ui("阅读设置")} title={ui("阅读设置")} onClick={()=>{showContents(false);settings(!prefs)}}><SlidersHorizontal size={16}/></button>
      <button disabled={brush} aria-label={ui("搜索书本")}   onClick={()=>{showContents(false);showFind(!search)}}><Search size={15}/></button>
      <button onClick={()=>{
        if(edit){
          if(page.caretActive.current&&!scroll)page.locate(caret.current)
          else rememberPlace(book.id,page.place.current)
        }else caret.current={...page.place.current}
        page.caretActive.current=false
        settings(false)
        setBrush(false)
        showContents(false)
        editing(!edit)
      }}>{edit?ui("阅读"):ui("编辑")}</button>
    </header>
    {prefs&&<div className="bk-options">
      <div>{ui("阅读模式")} {(['spread','single','scroll'] as const).map((value,i)=><button key={value} aria-pressed={mode===value}
        onClick={()=>{save({...book,mode:value})}}>{[ui("双页"),ui("单页"),ui("连续滚动")][i]}</button>)}</div>
      {book.id!==manualId&&<label><input type="checkbox" data-toc-pref checked={!!book.showContents}
        onChange={e=>save({...book,showContents:e.target.checked})}/>{t('从首页阅读时先显示目录页','Show contents before the first page')}</label>}
      <div>{ui("翻页效果")} {(['curl','light','none'] as const).map((effect,i)=><button key={effect} aria-pressed={sound.effect===effect}
        onClick={()=>updateSound({...sound,effect})}>{[ui("仿真卷页"),ui("轻量"),ui("无动画")][i]}</button>)}</div>
      <label>{ui("动画速率")} <input aria-label={ui("动画速率")} type="range" min=".5" max="2.5" step=".25" value={sound.speed} onChange={e=>updateSound({...sound,speed:+e.target.value})}/>{sound.speed}×</label>
      <label><input type="checkbox" checked={sound.covers} onChange={e=>updateSound({...sound,covers:e.target.checked})}/> {ui("开书与收书动画")}</label>
      <div><button onClick={()=>{save({...book,mode:'spread'});updateSound(defaults)}}>{ui("恢复默认设置")}</button><button onClick={()=>settings(false)}>{ui("完成")}</button></div>
    </div>}
    {search&&<div className="bk-find"><input autoFocus ref={locate} placeholder={ui("搜索本书")} value={query}
      onChange={e=>{find(e.target.value);go(0)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)go((index+(e.shiftKey?-1:1)+hits.length)%(hits.length||1))}}/>
      <span>{query&&!hits.length?ui("没有匹配项"):(hits.length?index%hits.length+1:0)+' / '+hits.length}</span>
      <button disabled={!hits.length} onClick={()=>go((index+hits.length-1)%hits.length)}>{ui("上一处")}</button>
      <button disabled={!hits.length} onClick={()=>go((index+1)%hits.length)}>{ui("下一处")}</button>
      <button onClick={()=>showFind(false)}><X size={16}/></button></div>}
    <div ref={sidebar.spread} className={(!sidebar.visible||sidebar.compact)?'bk-spread bk-no-index':'bk-spread'}
      data-contents={full||undefined} data-compact={sidebar.compact||undefined}>
      {sidebar.popup&&!full&&<div className="bk-index-scrim" aria-hidden="true" onPointerDown={e=>e.preventDefault()}/>}
      <nav ref={sidebar.nav} tabIndex={-1} aria-label={t('目录和书签','Contents and bookmarks')} hidden={!sidebar.visible} inert={brush||full}>
      <BookContents {...directory} hidden={!!phase||closed||full} edit={edit&&!search} toggle={()=>{editing(false);showFind(false);sidebar.dismiss();showContents(true)}}/>
      {!!book.marks?.length&&<><small>{ui("书 签")}</small>{book.marks.map((mark,i)=><div key={i} className="bk-mark">
        <button onClick={()=>jump(mark.id,mark.offset,0)}>{mark.label}</button>
        <button aria-label={ui("删除书签")} onClick={()=>save({...book,marks:book.marks!.filter((_,j)=>j!==i)})}>×</button></div>)}</>}
      </nav>
      {full&&!phase&&<BookContents {...directory} language={guide?manualLocale:locale} full edit={false} toggle={()=>showContents(false)}/>}
      <div inert={full||sidebar.popup} className={(scroll?'bk-writing':'bk-reading')+(edit?' bk-editing':'')}>

        <div className="bk-leaf" data-prev={page.number>1} data-next={page.end<page.total}><div className="bk-scroll" ref={pane}><article><small>IR　 /　{subtitle}</small><h1>{bookTitle}</h1>
        <ReadingBlocks opening={opening}>{readingBlocks.map((b,i)=>staticText?.[i]??<div id={'book-'+b.id} data-sheet-id={b.sheet} className={edit&&!search&&!scroll&&b.kind==='text'?'bk-writing-line':''} key={b.id}>{b.kind==='text'?textBlock(b):picture(b,i)}</div>)}</ReadingBlocks>
        {!opening&&edit&&!search&&<button onClick={()=>replace([...blocks,{...paragraph(),sheet:blocks.at(-1)?.sheet}])}>{ui("＋ 新段落")}</button>}
      </article></div>
      {!opening&&needsJournal&&<BookJournal ref={journal} page={page} book={book} save={save} pane={pane} media={media}
        edit={edit&&!search&&!phase} brush={brush&&!phase} off={()=>setBrush(false)}
        preview={s=>zoom(<img alt={s.caption||ui("贴图预览")} src={media.url(s.source)} style={{transform:'rotate('+s.rotation+'deg)'}}/>)}/>}
          {!scroll&&<>
        {mode==='spread'&&!page.wide&&<span role="status" className="bk-width-note">{ui("窗口较窄，暂用单页 · 加宽后恢复双页")}</span>}
            <i className="bk-spine" aria-hidden="true"/>
            <i className="bk-corner bk-prev" aria-hidden="true"/>
            <i className="bk-corner bk-next" aria-hidden="true"/>

          </>}
    {phase&&<div aria-hidden="true" className="bk-board">{cover}</div>}
        </div>
        {!scroll&&<BookPageControls page={page} book={book} edit={edit&&!search} brush={brush} save={save}
          menu={menu} open={value=>{openMenu(value);if(value)showFind(false)}} onNavigate={pos=>{caret.current=pos}}/>}
      </div>
    </div>

    {preview&&<div className="bk-shade bk-preview" role="dialog" onClick={()=>zoom(undefined)}>{preview}</div>}
  </section>
}
