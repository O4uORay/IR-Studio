import {useEffect,useState,type ReactNode} from 'react'
import {formatBytes} from '../utils/formatBytes'
import type {Asset} from '../types'
import {normalizeEpochMs} from '../utils/colorAndMedia'
import {ExternalLink,Clapperboard,Download,MoreHorizontal,Minus,Palette,PenLine,Scissors,SlidersHorizontal,Sparkles,X} from 'lucide-react'
import {invoke} from '../bridge'
import {BrandMark06} from '../themes/BrandMark06'
import {ViewerModeButtons} from '../components/canvas/ViewerModeButtons'
import {isViewerDragControl,useNativeViewerDrag} from '../hooks/useViewerWindowPresentation'
import {tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'

type Action=()=>void
type CaptionProps={
  name:string;kind:string;canResize:boolean;showTopbar:boolean;immersive:boolean;pureScreen:boolean
  isMaximized:boolean;vidFullscreen:boolean;originalLoading:boolean
  hover:(visible:boolean)=>void;toggleMaximize:Action;toggleFullscreen:Action
  togglePure:Action;closeStandaloneWindow:Action;sendCut:Action
  togglePanel:(mode:'info'|'look'|'playback')=>void
  photo?:{asset:Asset;pixels:string;fault:boolean};detach?:Action;frameDrag?:ReturnType<typeof useNativeViewerDrag>
}

export function ViewerCaption({name,kind,canResize,showTopbar,immersive,pureScreen,isMaximized,
 vidFullscreen,originalLoading,hover,toggleMaximize,toggleFullscreen,togglePure,
 closeStandaloneWindow,sendCut,togglePanel,photo,detach,frameDrag}:CaptionProps){
  const drag=useNativeViewerDrag()
  const nativeDrag=frameDrag??drag
  const en=useInterfaceLanguage()==='en'
  const caption=kind==='audio'?(en?'Music player':'音乐播放台'):name
  return (
      <header
        className={`cs-sv-topbar is-docked-topbar ${immersive ? 'immersive-bar' : ''} ${!immersive || showTopbar ? 'visible' : 'idle'}`}
        data-viewer-topbar="true"
        onPointerDown={e => {
          if (canResize && e.clientY <= 6) return
          nativeDrag.down(e)
        }}
        onPointerMove={nativeDrag.move}
        onPointerUp={nativeDrag.clear}
        onPointerCancel={nativeDrag.clear}
        onMouseEnter={() => hover(true)}
        onMouseLeave={() => hover(false)}
        onDoubleClick={e => {
          if (canResize && e.clientY <= 6) return
          if (!isViewerDragControl(e.target)) toggleMaximize()
        }}
      >
        <div className="iv-leading">
          <span className="iv-brand"><BrandMark06 size={18} opticalSmall/></span>
          <strong className="cs-sv-filename" title={name}>{caption}</strong>
          {photo&&<PhotoDetails {...photo} en={en}/>}
          {originalLoading&&<span className="cs-viewer-orig-badge" data-viewer-original-loading role="status">{ui('原图加载中')}</span>}
        </div>
        <div className="iv-utilities">
          {kind==='video'&&<button type="button" className="cs-sv-btn" data-playback-tools aria-label={ui('播放工具')} data-tip={ui('音轨、字幕与播放工具')} onClick={()=>togglePanel('playback')}>
            <Clapperboard size={15}/><span className="cs-sv-btn-label">{ui('播放工具')}</span></button>}
          {kind==='video'&&<button type="button" className="cs-sv-btn" data-edit-media aria-label="IR Cut" data-tip="IR Cut" onClick={sendCut}><Scissors size={15}/><span className="cs-sv-btn-label">Cut</span></button>}
          <button type="button" className="cs-sv-btn icon-only" data-viewer-details aria-label={ui('文件与操作')} data-tip={ui('文件与操作')} onClick={()=>togglePanel('info')}><MoreHorizontal size={15}/></button>
          <button type="button" className="cs-sv-btn icon-only" data-viewer-appearance aria-label={ui('查看器外观')} data-tip={ui('查看器外观')} onClick={()=>togglePanel('look')}><Palette size={16}/></button>
        </div>
        <div className="cs-sv-actions">
          <ViewerModeButtons
            className="cs-sv-btn icon-only"
            pureScreen={pureScreen}
            isMaximized={isMaximized}
            fullscreen={vidFullscreen}
            togglePure={togglePure}
            toggleMaximize={toggleMaximize}
            toggle={toggleFullscreen}
          />
          {detach?<button type="button" className="cs-sv-btn icon-only" data-minimize data-detach data-viewer-popout="true" aria-label={ui('独立窗口')} data-tip={ui('独立窗口')} onClick={detach}><ExternalLink size={14}/></button>:
          <button type="button" className="cs-sv-btn icon-only" data-minimize aria-label={ui("最小化")} data-tip={ui("最小化")} onClick={() => void invoke('windowMinimize')}>
            <Minus size={13} />
          </button>}
          <button type="button" className="cs-sv-btn icon-only danger" aria-label={detach?ui("关闭查看器"):ui("关闭")} data-tip={ui("关闭 · Esc")} onClick={closeStandaloneWindow}>
            <X size={14} />
          </button>
        </div>
      </header>
  )
}

type PictureActionProps={
  canQuickEdit:boolean
  openBoard:Action
  toggleEdit:Action
  editing:boolean
  handleOpenInPrism:Action
  sendCut:Action
  save:Action
  children?:ReactNode
}

export function PictureActions({canQuickEdit,openBoard,toggleEdit,editing,handleOpenInPrism,sendCut,save,children}:PictureActionProps){
  useInterfaceLanguage()
  return <div className="iv-picture-actions">
    {children}
    <button type="button" className="cs-sv-btn icon-only iv-hide-compact" data-export-picture
      aria-label={ui('调整尺寸与导出')} data-tip={ui('调整尺寸与导出')} onClick={save}>
      <Download size={15}/>
    </button>
    {canQuickEdit?<>
      <button type="button" data-annotate className="cs-sv-btn" data-tip={ui('图片编辑与标注')}
        aria-label={ui('标注')} onClick={openBoard}>
        <PenLine size={15}/><span className="cs-sv-btn-label">{ui('标注')}</span>
      </button>
      <button type="button" className={editing?'cs-sv-btn active':'cs-sv-btn'}
        data-viewer-quick-edit-toggle="true" aria-pressed={editing} aria-label={ui('调色')}
        data-tip={ui("调色")} onClick={toggleEdit}>
        <SlidersHorizontal size={15}/><span className="cs-sv-btn-label">{ui('调色')}</span>
      </button>
      <button type="button" className="cs-sv-btn" data-viewer-open-prism="true" data-edit-media
        data-tip={ui('在 IR Prism 中无损继续精修 · E')} aria-label="IR Prism" onClick={handleOpenInPrism}>
        <Sparkles size={15}/><span className="cs-sv-btn-label">IR Prism</span>
      </button>
    </>:<button type="button" className="cs-sv-btn" data-edit-media title="IR Cut" onClick={sendCut}><Scissors size={15}/>Cut</button>}
  </div>
}

function PhotoDetails({asset,pixels,en,fault}:NonNullable<CaptionProps['photo']>&{en:boolean}){
 const [shot,set]=useState('')
 useEffect(()=>{
   let active=true
   if(!asset.exifTakenAt&&!asset.takenAt)
     void invoke<{shot?:string}>('viewerMetadata',{path:asset.path}).then(data=>{
       if(active&&data?.shot)set(data.shot)
     }).catch(()=>{})
   return ()=>{active=false}
 },[asset.path])
 const captured=normalizeEpochMs(asset.exifTakenAt??asset.takenAt)
 const date=captured??normalizeEpochMs(asset.modifiedAt)
 const label=shot||captured?(en?'Taken':'拍摄'):(en?'Modified':'修改')
 const stamp=shot||(date?new Date(date).toLocaleString(en?'en-GB':'zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'')
 const size=pixels||(asset.width&&asset.height?asset.width+' × '+asset.height:'')
 const bytes=formatBytes(asset.sizeBytes)
 return <span className="iv-photo-info" title={[size,bytes,label+' '+stamp].join(' · ')}>
   {fault&&<strong>{en?'Draft unavailable':'草稿未保存'}</strong>}
   <span>{size}</span><span>{bytes}</span>{stamp&&<span>{label} {stamp}</span>}
 </span>
}
