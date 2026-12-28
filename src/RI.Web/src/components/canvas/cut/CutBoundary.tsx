import { tr as ui } from '../../../utils/uiLanguage.ts'
import {Component,type ReactNode} from 'react'
import {invoke} from '../../../bridge'
import {cancelCurveDrags} from './CurveSelection'
import './cut-recovery.css'

const titles={stage:'节目预览',timeline:'时间轴',curve:'动画曲线',inspector:'属性面板',effects:'效果控件',workspace:'剪辑工作区'}
type Area=keyof typeof titles
type Props={area:Area;children:ReactNode;onFault:()=>void;saveCopy:()=>void}
let previous='',reported=0

// Send only the failing area, exception class and numeric source position.
// Do not put filenames, project JSON, clipboard or source text in diagnostics.
export function recordCutFailure(area:Area|'event'|'async',error:unknown){
  const kind=error instanceof Error?error.name:'Error'
  const at=error instanceof Error?error.stack?.match(/:(\d+):(\d+)\)?(?:\n|$)/):null
  const code=[area,kind,at?.[1]??0,at?.[2]??0].join(':')
  if(previous===code&&Date.now()-reported<5000)return
  previous=code;reported=Date.now()
  if(window.chrome?.webview)void invoke('cutDiagnostic',{code}).catch(()=>{})
}
export class CutBoundary extends Component<Props,{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidCatch(error:Error){
    recordCutFailure(this.props.area,error)
    cancelCurveDrags()
    this.props.onFault()
  }
  render(){
    if(!this.state.failed)return this.props.children
    const {area,saveCopy}=this.props
    return <section className="cut-recovery" data-cut-error={area} role="alert">
      <strong>{ui(titles[area])} {ui("暂时无法显示")}</strong>
      <span>{ui("本次预览已停止。可以先另存工程，再重新加载。")}</span>
      <div>
        <button type="button" onClick={saveCopy}>{ui("另存工程副本")}</button>
        <button type="button" data-cut-retry onClick={()=>this.setState({failed:false})}>{ui('重新加载')} {area==='workspace'?ui("工作区"):ui("面板")}</button>
      </div>
    </section>
  }
}
