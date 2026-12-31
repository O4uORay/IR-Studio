import {tr as ui,useInterfaceLanguage} from '../utils/uiLanguage'
import {useEffect,useState} from 'react'
import {invoke} from '../bridge'

type Policy={reuse:boolean;folder:boolean;resident:boolean;autoAdd:boolean;audioAction:'play'|'enqueue'|'next'|'replace'}
type Response={policy:Policy;images:string[];videos:string[];audio:string[]}
export function OpenPolicy(_props:{en:boolean}){
 const [data,set]=useState<Response>(),[error,warn]=useState(false),[busy,wait]=useState(false)
 useInterfaceLanguage()
 useEffect(()=>{void invoke<Response>('mediaOpenPolicy').then(set).catch(()=>warn(true))},[])
 if(error&&!data)return <p>{ui("读取打开偏好失败")}</p>
 if(!data)return null
 const {policy}=data
 async function patch(value:Partial<Policy>){
  wait(true)
  try{set(await invoke<Response>('mediaOpenPolicy',{policy:{...policy,...value}}));warn(false)}
  catch{warn(true)}finally{wait(false)}
 }
 return <section className="ir-open-prefs">
   <h4>{ui("用 IR 打开")}</h4>
   {([['images',ui("图片查看器")],['videos',ui("视频播放器")],['audio',ui("音乐播放台")]] as const).map(([key,title])=>
    <div key={key}><strong>{title}</strong><small>{data[key].map(s=>s.slice(1).toUpperCase()).join(' · ')}</small></div>)}
   <p>{ui("双击文件直接快开，跳过工作台启动画面。按住 Shift 可单独打开图片和视频。")}</p>
   {([['reuse',ui("优先复用查看窗口")],['folder',ui("连续浏览同一文件夹")],['resident',ui("关闭快开窗口后留在托盘")],['autoAdd',ui("将双击打开的文件自动引用到素材库")]] as const).map(([key,title])=>
     <label key={key}><input type="checkbox" disabled={busy} checked={policy[key]} onChange={e=>void patch({[key]:e.target.checked})}/>{title}</label>)}
   <label>{ui("音乐播放中打开其他文件")}
    <select value={policy.audioAction} disabled={busy} onChange={e=>void patch({audioAction:e.target.value as Policy['audioAction']})}>
      <option value="play">{ui("立即播放")}</option><option value="enqueue">{ui("加入队列")}</option>
      <option value="next">{ui("下一首播放")}</option><option value="replace">{ui("替换为所在文件夹")}</option>
    </select>
   </label>
   {error&&<p role="alert">{ui("写入设置失败")}</p>}
 </section>
}
