import {useEffect,useState} from 'react'
import {invoke} from '../bridge'

type Policy={reuse:boolean;folder:boolean;resident:boolean;autoAdd:boolean;audioAction:'play'|'enqueue'|'next'|'replace'}
type Response={policy:Policy;images:string[];videos:string[];audio:string[]}
export function OpenPolicy({en}:{en:boolean}){
 const [data,set]=useState<Response>(),[error,warn]=useState(false),[busy,wait]=useState(false)
 const label=(zh:string,enText:string)=>en?enText:zh
 useEffect(()=>{void invoke<Response>('mediaOpenPolicy').then(set).catch(()=>warn(true))},[])
 if(error&&!data)return <p>{label('读取打开偏好失败','Unable to read open preferences')}</p>
 if(!data)return null
 const {policy}=data
 async function patch(value:Partial<Policy>){
  wait(true)
  try{set(await invoke<Response>('mediaOpenPolicy',{policy:{...policy,...value}}));warn(false)}
  catch{warn(true)}finally{wait(false)}
 }
 return <section className="ir-open-prefs">
   <h4>{label('用 IR 打开','Open with IR')}</h4>
   {([['images','图片查看器','Image viewer'],['videos','视频播放器','Video player'],['audio','音乐播放台','Music stage']] as const).map(([key,zh,enText])=>
    <div key={key}><strong>{label(zh,enText)}</strong><small>{data[key].map(s=>s.slice(1).toUpperCase()).join(' · ')}</small></div>)}
   <p>{label('双击文件直接快开，跳过工作台启动画面。按住 Shift 可单独打开图片和视频。','Double-click a file to skip the workspace. Hold Shift to open an image or video in a new window.')}</p>
   {([['reuse','优先复用查看窗口','Reuse the viewer'],['folder','连续浏览同一文件夹','Browse adjacent files'],['resident','关闭快开窗口后留在托盘','Stay in the tray after closing Quick View'],['autoAdd','将双击打开的文件自动引用到素材库','Add files opened from Windows to the library by reference']] as const).map(([key,zh,text])=>
     <label key={key}><input type="checkbox" disabled={busy} checked={policy[key]} onChange={e=>void patch({[key]:e.target.checked})}/>{label(zh,text)}</label>)}
   <label>{label('音乐播放中打开其他文件','When opening another track')}
    <select value={policy.audioAction} disabled={busy} onChange={e=>void patch({audioAction:e.target.value as Policy['audioAction']})}>
      <option value="play">{label('立即播放','Play now')}</option><option value="enqueue">{label('加入队列','Add to queue')}</option>
      <option value="next">{label('下一首播放','Play next')}</option><option value="replace">{label('替换为所在文件夹','Replace with folder')}</option>
    </select>
   </label>
   {error&&<p role="alert">{label('写入设置失败','Could not save settings')}</p>}
 </section>
}
