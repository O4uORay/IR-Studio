import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import {useMemo,useRef,useState,type ComponentProps,type PointerEvent} from 'react'
import {createPortal} from 'react-dom'
import {BookPlus, Palette, Pencil, Trash2} from 'lucide-react'
import { ImportBook, ExportBook } from './NotebookProjects'
import { JournalWorkspace } from '../../journal/JournalWorkspace'
import { NotebookWorkspace } from './NotebookWorkspace'
import { NotebookAssetPickerModal } from './NotebookAssetPickerModal'
import {importNovel} from '../../utils/novelImport'
import {useBookTransition} from './useBookTransition'
import { BookPages } from './BookPages'
import {ArtThumb} from './ArtPanels'
import { ArtSize } from './ArtSize'
import { ArtGalleryView } from './ArtGalleryView'
import { SketchbookView } from './SketchbookView'
import { useBackdropDismissal } from '../../hooks/useBackdropDismissal'
import {computeCardTilt,formatCardTiltTransform} from '../../utils/cardTilt3d'
import {nearestSlot} from '../../utils/notebookGrid'
import {isSketchbook,move,newBook,newSketchbook,removeBook,saveBook,type Book,type Photo,type Shelf} from '../../utils/notebookBookshelfModel'
import {deleteSketchbookData} from '../../utils/sketchbookStore'
import {useShelf,useShelfActive,writeShelf} from '../../utils/bookshelfStore'
import {toHdMediaUrl,toRawMediaUrl} from '../../utils/colorAndMedia'
import {importPhoto,type BookMedia} from './bookMedia'
import '../../styles/bookshelf.css'

type Props=ComponentProps<typeof NotebookWorkspace>
export function NotebookRoute(props:Props) {
  const active=useShelfActive()
  const {art,journal}=useShelf()
  if (journal) return <JournalWorkspace {...props} target={journal}/>
  if (!active) return <NotebookWorkspace {...props}/>
  return art ? <ArtGalleryView onShowToast={props.onShowToast}/> : <Bookshelf key="books" {...props}/>
}

function Binding({book,url}:{book:Book;url:BookMedia['url']}) {
  useUiLocale()

  const raw=book.cover && url(book.cover)
  const image=book.cover && url(book.cover,true)
  const sketch=isSketchbook(book)
  return <div className="bk-cover" data-tone={book.tone} data-kind={sketch?'sketchbook':'book'} data-photo={image?'yes':undefined}>
    {image&&<img alt="" draggable={false} loading="lazy" decoding="async" src={image}
      onError={e=>{if(raw&&e.currentTarget.src!==raw)e.currentTarget.src=raw}}/>}
    <small>{sketch?ui("IR　/　画 册"):ui("IR　/　文 库")}</small><strong>{book.id==='ir-official-manual-book' && book.title==='IR Studio 产品说明书'?<>IR Studio<br/>{ui("产品说明书")}</>:book.title||ui("未命名")}</strong>
    {!image&&<div className="bk-art"><i/><i/></div>}
    <span>{(book.id==='ir-official-manual-book' && book.subtitle==='使用指南  ·  V1.0' ? ui(book.subtitle) : book.subtitle)||(sketch?ui("空白画纸"):ui("私人藏书"))}</span>
  </div>
}

function Bookshelf(props:Props) {
  useUiLocale()

  const {shelf,status,art}=useShelf()
  const [draft,setDraft]=useState<Book>()
  const [deleting,ask]=useState<Book>()
  const [picker,pick]=useState<((items:Photo[])=>void)>()
  const [drag,setDrag]=useState<{id:string;x:number;y:number;target:string|null}>()
  const gesture=useRef<{x:number;y:number;id:string;moved:boolean}|null>(null)
  const grid=useRef<HTMLDivElement>(null)
  const {opened,phase,enter,leave}=useBookTransition(grid)
  const novel=useRef<HTMLInputElement>(null)
  const file=useRef<HTMLInputElement>(null)
  const close=()=>{setDraft(undefined);ask(undefined)}
  const backdrop=useBackdropDismissal(close)
  const urls=useMemo(()=>new Map(props.imageAssets.map(a=>[a.id,a])),[props.imageAssets])
  const media:BookMedia={pick:fn=>pick(()=>fn),url:(p,cover)=>{
    if('key' in p) {
      if(!/^[a-f0-9]{32}\.(png|jpe?g|webp)$/.test(p.key))return undefined
      const raw='https://ir-media.local/book-image/'+p.key
      return cover?toHdMediaUrl(raw,Math.min(1920,800*window.devicePixelRatio)):raw
    }
    const asset=urls.get(p.assetId)
    const raw=toRawMediaUrl(asset?.thumbUrl)
    if(!cover || !raw)return raw
    const aspect=asset?.width && asset.height ? asset.width/asset.height : 1
    return toHdMediaUrl(raw,Math.max(158,240*aspect,240,158/aspect)*window.devicePixelRatio*1.5)
  }}
  if(!shelf) return <div className="bk-shelf">{ui(status)}</div>
  const books=shelf.books.filter(b=>isSketchbook(b)===art)
  const book=books.find(b=>b.id===opened)
  const save=(next:Book)=>writeShelf(saveBook(shelf,next))
  function handleMove(e:PointerEvent<HTMLButtonElement>) {
    const node=e.currentTarget, g=gesture.current
    if(g && node.hasPointerCapture(e.pointerId)) {
      if(Math.hypot(g.x-e.clientX,g.y-e.clientY)>6) g.moved=true
      if(g.moved) setDrag({id:g.id,x:e.clientX,y:e.clientY,target:nearestSlot(grid.current!,g.id,e.clientX,e.clientY)})
      return
    }
    const m=computeCardTilt(e.clientX,e.clientY,node.getBoundingClientRect())
    node.style.transform=formatCardTiltTransform(m.targetRx*.65,m.targetRy*.65,m.targetRz*.5)
    node.style.setProperty('--glint',m.sheenX+'%')
  }
  function finish(e:PointerEvent<HTMLButtonElement>,current:Shelf){
    const g=gesture.current
    if(g?.moved) {
      const target=nearestSlot(grid.current!,g.id,e.clientX,e.clientY)
      if(target) writeShelf({...current,books:move(current.books,current.books.findIndex(b=>b.id===g.id),current.books.findIndex(b=>b.id===target))})
    }
    setDrag(undefined)
  }
  return <>
    {(!book||phase)&&<div className="bk-shelf" inert={!!book}> 
      <header><div><small>{art?ui("绘 画 手 记"):ui("私 人 文 库")}　 /　{String(books.length).padStart(2,'0')}</small><h1>{art?ui("画册"):ui("书架")}</h1></div>
        {art?<button style={{marginLeft:"auto"}} data-new-sketchbook onClick={()=>setDraft(newSketchbook(""))}><Palette size={16}/>{ui("新建画本")}</button>:<>
        <i style={{flex:1}}/><ImportBook toast={props.onShowToast}/>
        <button onClick={()=>novel.current?.click()}>{ui("导入小说")}</button>
        <input hidden ref={novel} type="file" accept=".txt,.md,.markdown" onChange={async e=>{
          const input=e.currentTarget,file=input.files?.[0]
          input.value=''
          if(!file)return
          try{
            
            if(file.size>8*1024*1024)throw Error(ui("单次支持 8 MiB 以内的文本书籍"))
            const book=importNovel(file.name,await file.arrayBuffer())
            setDraft(book)
          }catch(error){props.onShowToast(String(error))}
        }}/>
        <button onClick={()=>setDraft(newBook(''))}><BookPlus size={16}/>{ui("新建书本")}</button></>}</header>
      {art&&!books.length&&<button className="art-empty" onClick={()=>setDraft(newSketchbook(''))}><Palette size={32}/><strong>{ui("新建第一本画本")}</strong><span>{ui("选择纸张和尺寸，开始画第一页")}</span></button>}
      {status.includes('失败') && <button onClick={()=>writeShelf(shelf)}>{ui(status)}</button>}
      <div className="bk-grid" ref={grid}>{books.map(b=><article key={b.id} data-notebook-card-slot={b.id}
        className={drag?.id===b.id?'bk-vacant':drag?.target===b.id?'bk-target':''}>
        <button className={opened===b.id?'bk-volume bk-return-slot':'bk-volume'} data-book-id={b.id} aria-label={b.id==='ir-official-manual-book' && b.title==='IR Studio 产品说明书' ? ui(b.title) : b.title}
          onPointerDown={e=>{if(e.button!==0)return;gesture.current={x:e.clientX,y:e.clientY,id:b.id,moved:false};e.currentTarget.setPointerCapture(e.pointerId)}}
          onPointerMove={handleMove} onPointerUp={e=>finish(e,shelf)}
          onPointerLeave={e=>{e.currentTarget.style.transform='';e.currentTarget.style.removeProperty('--glint')}}
          onPointerCancel={()=>{gesture.current=null;setDrag(undefined)}}
          onClick={e=>{if(!e.detail||!gesture.current?.moved){
            enter(b.id)
          }
          gesture.current=null}}>
          <Binding book={b} url={media.url}/>
          {art&&!b.cover&&b.sketchPages?.[0]&&<span className="art-cover"><ArtThumb meta={b.sketchPages[0]} book={b.id}/></span>}
        </button>
        <footer>{art&&<span>{b.sketchPages?.length||1} {ui("页")}</span>}<time>{new Date(b.updated).toLocaleDateString('zh-CN')}</time>
          {!art&&b.id!=='ir-official-manual-book'&&<ExportBook book={b} toast={props.onShowToast}/>}
          <button aria-label={ui("重命名与更换封面")} onClick={()=>setDraft(b)}><Pencil size={14}/></button>
          <button aria-label={ui("删除书本")} onClick={()=>ask(b)}><Trash2 size={14}/></button></footer>
      </article>)}</div>
      {!books.length && <p>{ui("从第一本书开始。也可以在偏好设置的「状态与关于」恢复说明书。")}</p>}
      {drag && <div className="bk-ghost" style={{left:drag.x,top:drag.y}}><Binding book={books.find(b=>b.id===drag.id)!} url={media.url}/></div>}
    </div>}
    {book&&phase&&!isSketchbook(book)&&<div aria-hidden="true" className="bk-shelf-dim"/>}
    {book&&(isSketchbook(book)
      ? <SketchbookView key={book.id} book={book} save={save} back={leave} rename={()=>setDraft(book)} toast={props.onShowToast}/>
      : <BookPages key={book.id} book={book} phase={phase}
          cover={<Binding book={book} url={media.url}/>} media={media} save={save} back={leave}
          rename={()=>setDraft(book)} toast={props.onShowToast}/>)}
    {(draft||deleting) && createPortal(<div className="bk-shade" {...backdrop}>
      <form className="bk-dialog" role="dialog" onSubmit={e=>{
        e.preventDefault()
        if(deleting) {
          if (isSketchbook(deleting)) void deleteSketchbookData(deleting.id).catch(()=>{})
          writeShelf(removeBook(shelf,deleting.id))
        }
        else if(draft?.title.trim()&&!e.currentTarget.querySelector('.art-size [role=alert]')) save({...draft,title:draft.title.trim()})
        else return
        close()
      }}>
        {draft ? <>
          <h2>{books.some(b=>b.id===draft.id)?(isSketchbook(draft)?ui("编辑画册"):ui("编辑书本")):(isSketchbook(draft)?ui("新建画本"):ui("新建书本"))}</h2>
          <input autoFocus required aria-label={isSketchbook(draft)?ui("画册名称"):ui("书名")} placeholder={isSketchbook(draft)?ui("画册名称（例如：日常速写）"):ui("书名")} maxLength={120} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/>
          {art&&!books.some(b=>b.id===draft.id)&&<ArtSize book={draft} change={setDraft}/>}
          <input aria-label={ui("副标题")} placeholder={isSketchbook(draft)?ui("副标题、纸张主题或标签"):ui("副标题、简介或分类标签")} maxLength={180} value={draft.subtitle} onChange={e=>setDraft({...draft,subtitle:e.target.value})}/>
          <div className="bk-swatches">{[ui("靛蓝"),ui("松绿"),ui("朱砂"),ui("琥珀")].map((label,tone)=>
            <button type="button" data-tone={tone} key={tone} aria-pressed={draft.tone===tone&&!draft.cover}
              onClick={()=>setDraft({...draft,tone,cover:undefined})}>{label}</button>)}</div>
          <div><button type="button" onClick={()=>media.pick(([cover])=>setDraft({...draft,cover}))}>{ui("图库封面")}</button>
            <button type="button" onClick={()=>file.current?.click()}>{ui("本地封面")}</button>
            <input hidden type="file" ref={file} accept="image/png,image/jpeg,image/webp" onChange={async e=>{
              const image=e.target.files?.[0]
              if(image) try{const cover=await importPhoto(image);setDraft(d=>d&&{...d,cover})}catch(err){props.onShowToast(String(err))}
            }}/>
            {draft.cover && <img width="52" height="52" alt={ui("封面预览")} src={media.url(draft.cover,true)}/>}</div>
        </> : <><h2>{ui("删除《")}{deleting?.title}》？</h2><p>{isSketchbook(deleting)?ui("画册内的全部画纸与笔迹将被移除且无法恢复。图库原图不受影响。"):ui("书中正文和批注将无法恢复。图库原图和图片文件不受影响。")}</p></>}
        <footer><button type="button" onClick={close}>{ui("取消")}</button><button type="submit">{draft?(isSketchbook(draft)?ui("保存画本"):ui("保存书本")):ui("确认删除")}</button></footer>
      </form></div>,document.body)}
    {picker && <NotebookAssetPickerModal {...props} subfolders={props.subfolders??[]} existingAssetIds={new Set()}
      open onClose={()=>pick(undefined)} onConfirm={refs=>picker(refs.flatMap(r=>r.assetId?[{assetId:r.assetId}]:[]))}/>}
  </>
}
