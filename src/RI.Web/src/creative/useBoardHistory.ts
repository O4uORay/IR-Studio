import {useReducer} from 'react'
import type {BoardDoc} from './boardModel'

export type History<T=BoardDoc>={past:T[];present:T;draft?:T;future:T[];group?:string;at:number}
type Action<T=BoardDoc>={name:'undo'|'redo'|'cancel'|'finish'|'draft'|'edit';doc?:T;group?:string;at:number}
export function revise<T>(h:History<T>,a:Action<T>):History<T>{
 switch(a.name){
  case 'cancel':return {...h,draft:undefined}
  case 'draft':return {...h,draft:a.doc}
  case 'undo':{
    if(h.draft)return {...h,draft:undefined}
    const previous=h.past.at(-1)
    return previous?{past:h.past.slice(0,-1),present:previous,future:[h.present,...h.future],at:a.at}:h
  }
  case 'redo':{
    const next=h.future[0]
    return next?{past:[...h.past,h.present],present:next,future:h.future.slice(1),at:a.at}:h
  }
  default:{
   const next=a.doc??h.draft
   if(!next||next===h.present)return h
   const combine=!!a.group&&h.group===a.group&&a.at-h.at<550
   return {past:combine?h.past:[...h.past.slice(-49),h.present],present:next,future:[],group:a.group,at:a.at}
  }
 }
}
export function useBoardHistory(initial:BoardDoc,resume?:History){
 const [history,dispatch]=useReducer(revise<BoardDoc>,resume??{past:[],present:initial,future:[],at:0})
 const send=(name:Action['name'],doc?:BoardDoc,group?:string)=>dispatch({name,doc,group,at:performance.now()})
 return {history,doc:history.draft??history.present,send}
}
