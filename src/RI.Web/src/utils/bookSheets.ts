import {uid,type Book,type Block} from './notebookBookshelfModel.ts'

type Anchor={id:string;offset:number}
// Page starts are strictly increasing. An exact match belongs to the
// new page. Clamp offsets outside the article to the closest page.
export function pageAtOffset(pages:readonly {top:number}[],y:number) {
  let lo=0,hi=pages.length
  while(lo<hi){
    const mid=(lo+hi)>>>1
    if(pages[mid].top<=y)lo=mid+1
    else hi=mid
  }
  return Math.max(0,lo-1)
}

export function pageNumber(value:string,total:number){
  if(!/^\d+$/.test(value.trim()))return null
  const n=Number(value)
  return n>=1&&n<=total?n:null
}

// A sheet is an explicit content boundary. Reflow within each section remains automatic.
export function insertSheet(book:Book,before?:Anchor){
  const id=uid(),blank:Block={id,kind:'text',text:'',sheet:id}
  const blocks=book.blocks.slice()
  let i=before?blocks.findIndex(b=>b.id===before.id):blocks.length
  if(i<0)throw Error('未找到分页位置')
  const block=blocks[i]
  let artwork=book.artwork,marks=book.marks,toc=book.toc
  if(before&&before.offset>0&&block?.kind==='text'){
    const cut=before.offset,right=uid()
    blocks.splice(i,1,{...block,text:block.text.slice(0,cut)},{...block,id:right,text:block.text.slice(cut)})
    i++
    const shift=<T extends Anchor>(p:T)=>p.id===block.id&&p.offset>=cut?{...p,id:right,offset:p.offset-cut}:p
    artwork=artwork?.map(a=>({...a,anchor:shift(a.anchor)}))
    marks=marks?.map(shift)
    toc=toc?.map(shift)
  }
  // If inserting inside a long manual section, its continuation must be
  // independently removable; never delete across the inserted page.
  const sheet=blocks[i]?.sheet
  if(sheet&&sheet===blocks[i-1]?.sheet){
    const next=uid()
    for(let j=i;blocks[j]?.sheet===sheet;j++)blocks[j]={...blocks[j],sheet:next}
  }
  blocks.splice(i,0,blank)
  return {book:{...book,blocks,artwork,marks,toc},place:{id,offset:0}}
}

export function removeSheet(book:Book,sheet:string){
  const removed=new Set(book.blocks.filter(b=>b.sheet===sheet).map(b=>b.id))
  if(!sheet||!removed.size||removed.size===book.blocks.length)return book
  return {...book,blocks:book.blocks.filter(b=>!removed.has(b.id)),
    toc:book.toc?.filter(entry=>!removed.has(entry.id)),
    marks:book.marks?.filter(m=>!removed.has(m.id)),artwork:book.artwork?.filter(a=>!removed.has(a.anchor.id))}
}
