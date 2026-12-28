import type { Entry } from './calendar.ts'

export const hasQuickText = (text:string) => text.trim().length > 0

function equalList<T>(a:readonly T[], b:readonly T[]) {
  return a.length===b.length && a.every((value,index)=>value===b[index])
}

// An occurrence being edited has rev=0 until detached. Its parent is still a saved entry.
export function needsConfirmation(initial:Entry, current:Entry, editing=initial.rev>0) {
  if(!editing){
    return !!(current.title.trim() || current.body.trim() || current.photos.length ||
      current.noteId || current.todoId || current.tasks?.length)
  }
  if(initial===current)return false
  if(initial.title.trim()!==current.title.trim() || initial.body.trimEnd()!==current.body.trimEnd() ||
     initial.day!==current.day || initial.noteId!==current.noteId || initial.todoId!==current.todoId ||
     !equalList(initial.photos,current.photos))return true
  if(initial.kind==='log')return false
  return !!initial.allDay!==!!current.allDay ||
    (!current.allDay && (initial.start!==current.start || !!initial.point!==!!current.point ||
      (!current.point && initial.end!==current.end))) ||
    !!initial.quietStart!==!!current.quietStart || initial.repeat!==current.repeat || initial.until!==current.until || initial.lead!==current.lead ||
    !equalList(initial.skip,current.skip)
}
