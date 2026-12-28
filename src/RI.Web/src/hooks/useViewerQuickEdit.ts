import {useReducer,type SetStateAction} from 'react'
import {revise,type History} from '../creative/useBoardHistory'
import type {BoardDoc} from '../creative/boardModel'
import {prepareCreative} from '../utils/creativeResources'
import {prepareMatte} from '../utils/personMatte'
import {ensureLayersFonts} from '../utils/fontRender'
import { activeLuts, resolveLuts } from '../utils/resolveLuts'
import type { ParsedCubeLut } from '../utils/cubeLut'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { tr as ui } from '../utils/uiLanguage'
import { invoke } from '../bridge'
import type { Asset } from '../types'
import {useEditPreview} from '../viewer/useEditPreview'
import { encodeEditedPng, originalRecipe, renderImageEdit,imageEditGeometry } from '../utils/imageEditing'
import {
  applyPrismHandoffToRecipe,
  DEFAULT_VIEWER_QUICK_COLOR,
  hasPrismHandoffChanges,
  hasQuickColorChanges,
  isFullNormalizedCrop,
  normalizeHandoffDraft,
  type NormalizedCropRect,
  type PrismHandoffDraft,
  type ViewerQuickColor
} from '../utils/prismHandoff'

export type ViewerQuickCropAspect = 'free' | '1:1' | '4:3' | '3:4' | '9:16' | '16:9'

type Adjustment={
  board?:BoardDoc;angle:number;flipX:boolean;flipY:boolean;color:ViewerQuickColor
  cropAspect:ViewerQuickCropAspect;normalizedCrop:NormalizedCropRect
}
const blank=():Adjustment=>({board:undefined,angle:0,flipX:false,flipY:false,color:DEFAULT_VIEWER_QUICK_COLOR,
  cropAspect:'free',normalizedCrop:{x:0,y:0,width:1,height:1}})
type Session=History<Adjustment>&{path?:string}
const initialQuick=(path?:string):Session=>({path,present:blank(),past:[],future:[],at:0})
function quickHistory(state:Session,action:{step?:'undo'|'redo';path?:string;value?:Partial<Adjustment>;group?:string}):Session{
  if(!action.step&&!action.value)return state.path===action.path?state:initialQuick(action.path)
  const updated=revise<Adjustment>(state,{name:action.step??'edit',at:performance.now(),
    group:action.group,doc:action.value?{...state.present,...action.value}:undefined})
  return {...updated,path:state.path}
}

export function useViewerQuickEdit({
  asset,
  imageSrc,
  isImage,
  zoom=1,
  editing=false,
  onToast
}: {
  asset?: Asset
  imageSrc?: string
  isImage: boolean
  zoom?:number
  editing?:boolean
  onToast?: (msg: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [cropMode, setCropMode] = useState(false)
  const [history,dispatch]=useReducer(quickHistory,asset?.path,initialQuick)
  const {board,cropAspect,normalizedCrop,angle,flipX,flipY,color}=history.present
  const gesture=useRef(0)
  const beginGesture=()=>{gesture.current++}
  const patch=useCallback((value:Partial<Adjustment>,group?:string)=>{
    dispatch({value,group:group&&group+gesture.current})
  },[])
  const setColor=(next:SetStateAction<ViewerQuickColor>)=>{
    const value=typeof next==='function'?next(color):next
    const key=(Object.keys(value) as (keyof ViewerQuickColor)[]).find(k=>value[k]!==color[k])
    if(key)patch({color:value},key)
  }
  function restore(draft:PrismHandoffDraft|undefined,board?:BoardDoc){
    const next=blank()
    if(draft){
      next.board=board??(draft.layers?{layers:draft.layers,person:draft.person}:undefined)
      next.angle=draft.angle??0;next.flipX=!!draft.flipX;next.flipY=!!draft.flipY
      next.normalizedCrop=draft.normalizedCrop??next.normalizedCrop
      next.color={...DEFAULT_VIEWER_QUICK_COLOR,...draft.colorBasic}
    }
    patch(next,'board')
  }
  const setCropAspect=(cropAspect:ViewerQuickCropAspect)=>patch({cropAspect},'crop')
  const setNormalizedCrop=(normalizedCrop:NormalizedCropRect)=>patch({normalizedCrop},'crop')
  const [savingCopy, setSavingCopy] = useState(false)

  const loadedSourceRef = useRef<{ src: string; ready: Promise<HTMLImageElement> } | null>(null)
  const cubeCache = useRef(new Map<string, ParsedCubeLut>())
  const quickLuts = useCallback(async (recipe: typeof originalRecipe) => {
    const { registry, missing } = await resolveLuts(activeLuts([...(recipe.effects??[]),...(recipe.layers??[]).flatMap(layer=>layer.effects??[])]), loadCube, cubeCache.current)
    if (missing.length) throw new Error('LUT unavailable · ' + missing.join(', '))
    cubeCache.current = registry
    return registry
  }, [])

  const resetAll = useCallback(() => {
    setCropMode(false)
    patch(blank())
  }, [patch])
  useEffect(()=>{
    dispatch({path:asset?.path})
    setCropMode(false)
    setOpen(false)
    loadedSourceRef.current=null
  },[asset?.path])

  const buildHandoffDraft = useCallback((source: 'viewer' | 'standalone-viewer'): PrismHandoffDraft | undefined => {
    const raw: PrismHandoffDraft = {
      ...board,
      angle,
      flipX,
      flipY,
      normalizedCrop: isFullNormalizedCrop(normalizedCrop) ? undefined : normalizedCrop,
      colorBasic: hasQuickColorChanges(color) ? { ...color } : undefined,
      source
    }
    return normalizeHandoffDraft(raw)
  }, [angle, flipX, flipY, normalizedCrop, color,board])

  const hasChanges = useMemo(
    () => hasPrismHandoffChanges({
      ...board,
      angle,
      flipX,
      flipY,
      normalizedCrop: isFullNormalizedCrop(normalizedCrop) ? undefined : normalizedCrop,
      colorBasic: color,
    }),
    [angle, flipX, flipY, normalizedCrop, color,board]
  )

  const editingInputs = useCallback(async (ignoreCrop=false) => {
    if(!imageSrc)throw Error(ui('图片不可用'))
    if(loadedSourceRef.current?.src!==imageSrc){
      const image=new Image()
      image.crossOrigin='anonymous'
      image.src=imageSrc
      const ready=image.decode().then(()=>image).catch(error=>{
        if(loadedSourceRef.current?.src===imageSrc)loadedSourceRef.current=null
        throw error
      })
      loadedSourceRef.current={src:imageSrc,ready}
    }
    const img=await loadedSourceRef.current.ready
    const draft=buildHandoffDraft('viewer')
    if(ignoreCrop&&draft)delete draft.normalizedCrop
    const {recipe}=applyPrismHandoffToRecipe(originalRecipe,draft,{
      naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight
    })
    const luts=await quickLuts(recipe)
    await prepareMatte(recipe.person,img)
    await ensureLayersFonts(recipe.layers)
    return {source:img,recipe,registry:luts}
  },[imageSrc,buildHandoffDraft,quickLuts])

  const enabled=!!(!editing&&isImage&&imageSrc&&hasChanges&&(board||!cropMode||hasQuickColorChanges(color)||angle||flipX||flipY))
  const preview=useEditPreview(enabled?imageSrc:undefined,editingInputs,cropMode,zoom,onToast)
  const rotateCw = () => patch({angle:(angle+1)%4})
  const rotateCcw = () => patch({angle:(angle+3)%4})
  const toggleFlipX = () => patch({flipX:!flipX})
  const toggleFlipY = () => patch({flipY:!flipY})

  useEffect(()=>{
    if(!board)return
    let live=true,release:(()=>void)|undefined
    void prepareCreative(board.layers).then(done=>{if(live)release=done;else done()}).catch(e=>onToast?.(String(e)))
    return ()=>{live=false;release?.()}
  },[board,onToast])

  const renderFull=useCallback(async(png=true)=>{
    const {source,recipe,registry}=await editingInputs()
    const release=await prepareCreative(recipe.layers??[])
    try{
      if(png)return await encodeEditedPng(source,recipe,registry)
      const canvas=document.createElement('canvas')
      renderImageEdit(canvas,source,recipe,Infinity,registry)
      return canvas
    }finally{release()}
  },[editingInputs])

  const saveCopyAsync = useCallback(async () => {
    if (!asset || !imageSrc || savingCopy || !hasChanges) return false
    setSavingCopy(true)
    try {
      const base64 = await renderFull() as string
      const fileName = (asset.name.replace(/\.[^.]+$/, '').trim().replace(/^\.+/,'').slice(0,205)||'IR') + '-'+ui('编辑副本')+'.png'
      const savedPath = await invoke<{path: string; indexed: boolean} | null>('imageEditorExport', {
        reportIndex: true,
        quickCopy: true,
        assetId: asset.id,
        filePath: asset.path,
        base64,
        fileName,
        chooseLocation: false
      })
      if (savedPath) {
        onToast?.(savedPath.indexed ? ui('已另存新图并同步至素材库') : ui('已保存副本，尚未加入素材库'))
        return true
      }
    } catch (err) {
      onToast?.(ui('保存副本失败')+' · '+(err as Error).message)
    } finally {
      setSavingCopy(false)
    }
  }, [asset, imageSrc, savingCopy, hasChanges, renderFull, onToast])

  return {
    beginGesture,undo:()=>dispatch({step:'undo'}),redo:()=>dispatch({step:'redo'}),
    canUndo:!!history.past.length,canRedo:!!history.future.length,
    open,
    setOpen,
    cropMode,
    setCropMode,
    cropAspect,
    setCropAspect,
    normalizedCrop,
    setNormalizedCrop,
    angle,
    flipX,
    flipY,
    color,
    setColor,
    hasChanges,
    savingCopy,
    seedPreview:(canvas:HTMLCanvasElement,src:HTMLImageElement)=>{
      if(!imageSrc)return
      const options={naturalWidth:src.naturalWidth,naturalHeight:src.naturalHeight}
      const {recipe}=applyPrismHandoffToRecipe(originalRecipe,buildHandoffDraft('viewer'),options)
      const {width,height}=imageEditGeometry(recipe,src.naturalWidth,src.naturalHeight)
      preview.seed(canvas,{path:imageSrc,width,height})
    },
    previewCanvas:preview.canvas,previewWidth:preview.frame?.width,previewHeight:preview.frame?.height,
    rotateCw,
    rotateCcw,
    toggleFlipX,
    toggleFlipY,
    resetAll,
    buildHandoffDraft,
    editingInputs,restore,board,
    renderFull,
    saveCopyAsync
  }
}

const loadCube = (lutId: string) => invoke<{ lutId: string; text: string } | null>('imageEditorLoadLut', { lutId })
