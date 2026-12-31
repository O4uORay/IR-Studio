import {currentUiLanguage} from '../utils/uiLanguage'
import {invoke} from '../bridge'
import {publicNotes} from '../journal/entryTools'
import {mountJournal,flushJournal,readableEntries,commitEntries} from '../journal/journalStore'
import {notebookStore} from '../utils/notebookStore'
import {savePlan} from '../journal/savePlan'
import type {Entry} from '../journal/calendar'
import type {Proposal} from '../journal/quickPlan'
import type {JournalProps} from '../journal/JournalWorkspace'
import type {Layout,Card} from './data'
import {widgetPalette,type MellowGradientConfig} from './mellow'

export type SheetLibrary=Pick<JournalProps,'imageAssets'|'folders'|'subfolders'|'categoryAlbums'|'assetNotes'>&{recentAssetPaths:string[]}
type Call={id:string;method:string;args:{anchor:string;kind:string;target:string;day:string;item:Card;rows:Proposal[];changes:Entry[];remove?:boolean}}
export async function respond(call:Call,layout:Layout,dark:boolean,library:()=>SheetLibrary,mellow:MellowGradientConfig){
  const {id,method,args}=call
  async function execute(){
    if(method==='sheetAssets')return library()
    if(method==='sheetClock'){
      const item=args.item
      if(!['anniversary','countdown'].includes(item.kind))throw Error()
      const old=layout.items.find(i=>i.id===item.id)
      if(item.id&&(!old||old.kind!==item.kind))throw Error()
      return invoke('desktopWidgets',{op:item.id?'set':'add',item:old?{...old,date:item.date,title:item.title,annual:item.annual,sourceId:item.sourceId}:item,islandOnly:true})
    }
    const release=mountJournal()
    try{
      await flushJournal()
      const entries=readableEntries()
      if(method==='sheetOpen'){
        const anchor=layout.items.find(i=>i.id===args.anchor)
        if(!anchor)throw Error()
        const notes=publicNotes(notebookStore.getSnapshot().state.notes)
        const editing=args.kind==='event'&&args.target?entries.find(e=>e.kind==='event'&&e.id===args.target):undefined
        if(args.kind==='event'&&args.target&&!editing)throw Error()
        return {editing,language:currentUiLanguage(),kind:args.kind,day:args.day,clock:layout.items.find(i=>i.id===args.target),customColor:!!(anchor.decor?.paper||anchor.decor?.ink||anchor.decor?.accent),skin:widgetPalette(anchor,dark,mellow),
          notes:notes.map(n=>({id:n.id,title:n.title,content:n.content.slice(0,60),todos:n.todos.map(t=>({id:t.id,text:t.text}))})),
          entries:entries.filter(e=>e.kind==='event').map(e=>({...e,body:'',photos:[]}))}
      }
      if(method==='sheetEntry'&&args.changes.length>=1&&args.changes.length<=2){
        const [first,split]=args.changes
        if(args.changes.some(e=>e.kind!=='event')||split?.rev||args.remove&&split)throw Error()
        if(first.rev!==0&&!entries.some(e=>e.kind==='event'&&e.id===first.id&&e.rev===first.rev))throw Error()
        await commitEntries(args.changes,!!args.remove)
        return true
      }
      if(method==='sheetPlan'){
        const receipt=await savePlan(args.rows)
        return {items:receipt.items}
      }
      throw Error()
    }finally{release()}
  }
  const reply=await execute().then(result=>({id,result}),e=>({id,error:e?.message||'Save failed'}))
  await invoke('desktopWidgets',{op:'sheetReply',reply})
}
