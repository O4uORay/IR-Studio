import {memo,useMemo,useRef} from 'react'
import {ArrowUp,ArrowDown,GripVertical,ListMusic,X} from 'lucide-react'
import {useInterfaceLanguage} from '../utils/uiLanguage'
import {intoQueue,reorder,same,type Queue} from './queue'
import {useMediaRows} from './useMediaRows'

type Props={queue:Queue;current:string;search:string;change:(next:Queue)=>void;select:(path:string)=>void}
const height=42
export const AudioQueue=memo(function AudioQueue({queue,current,search,change,select}:Props){
 const en=useInterfaceLanguage()==='en',t=(z:string,e:string)=>en?e:z
 const dragIndex=useRef(-1)
 const filtered=useMemo(()=>{
   const term=search.toLowerCase().trim()
   return queue.items.flatMap((song,index)=>!term||song.name.toLowerCase().includes(term)?[{song,index}]:[])
 },[queue,search])
 const active=useMemo(()=>filtered.findIndex(i=>same(i.song.path,current)),[filtered,current])
 const rows=useMediaRows(true,filtered.length,active,height)
 return <div ref={rows.ref} className="ir-stage-list" onScroll={e=>rows.scroll(e.currentTarget.scrollTop)}>
  {!filtered.length&&<p>{t('没有匹配的歌曲','No matching tracks')}</p>}
  <div aria-hidden className="ir-stage-spacer" style={{height:rows.above}}/>
  {filtered.slice(rows.start,rows.end).map(({song,index})=><div key={song.path} style={{height}} data-queue-index={index} data-current={same(song.path,current)} draggable
       onDragStart={e=>{dragIndex.current=index;e.dataTransfer.setData('text/plain',String(index))}}
       onDragEnd={()=>{dragIndex.current=-1}}
       onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();change(reorder(queue,dragIndex.current,index));dragIndex.current=-1}}>
         <GripVertical size={14}/>
         <button title={song.name} onClick={()=>select(song.path)}><span>{song.name}</span></button>
         <button title={t('下一首播放','Play next')} onClick={()=>change(intoQueue(queue,song,current,true))}><ListMusic/></button>
         <button title={t('上移','Move up')} disabled={index===0} onClick={()=>change(reorder(queue,index,index-1))}><ArrowUp/></button>
         <button title={t('下移','Move down')} disabled={index===queue.items.length-1} onClick={()=>change(reorder(queue,index,index+1))}><ArrowDown/></button>
         <button title={t('移除','Remove')} disabled={same(song.path,current)} onClick={()=>change({...queue,custom:true,items:queue.items.filter(i=>i.path!==song.path)})}><X/></button>
      </div>)}
  <div aria-hidden className="ir-stage-spacer" style={{height:rows.below}}/>
 </div>
})
