import {matteSeed,withRepair,type PersonMatte} from '../../../utils/personMatte'
import {tr} from '../../../utils/uiLanguage'
import PenDesk from './PenDesk'

import type {Asset} from '../../../types'
import type {CutoutViewRef} from './CutoutViewport'
type Props={
  viewportRef?:CutoutViewRef
  asset?:Asset
  startRefine?:boolean
  source:HTMLImageElement
  person:PersonMatte
  title:string
  close:()=>void
  apply:(next:PersonMatte)=>void
}

// Both callers keep the same unmasked source and prepared, immutable AI seed.
// Draw from the decoded source, avoiding a duplicate full-resolution canvas.
export default function PersonRepair({source,person,title,close,apply,viewportRef,asset,startRefine}:Props){
  return <PenDesk title={tr('原图空间')+' · '+title} close={close}
    width={source.naturalWidth} height={source.naturalHeight}
    viewportRef={viewportRef} asset={asset} startRefine={startRefine} source={source}
    preview={source} seed={matteSeed(person)} initial={person.repair} initialBrush
    submit={async(_,mask,_style,frame)=>apply(withRepair(person,mask,frame))}/>
}
