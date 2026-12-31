import {tr as ui, useInterfaceLanguage} from '../../utils/uiLanguage'
const legends=[
  ['本地文件','索引','工作区'],['素材库','分类相册','检视器'],['普通窗口','窗口全屏','真全屏'],
  ['曲目','唱片与歌手','播放队列'],['章节','图文正文','图注'],['选择操作','录制组合','检查冲突']
]
export function BookDiagram({index,language,alt,reserve}:{index:number;language?:import('../../utils/uiLanguage').UiLanguage;alt?:string;reserve?:boolean}){
  const locale=useInterfaceLanguage()
  const screenshot=Number.isInteger(index) && index>=10 && index<=15
  // Preserve the exact printed height for the contents' page numbers. Do not
  // decode screenshots or create vector artwork behind the opaque index.
  if(reserve)return <svg aria-hidden="true" data-guide-reserved="" viewBox={screenshot?'0 0 1560 915':'0 0 660 190'}/>
  if(screenshot) {
    // The bundled screenshots exist only in Chinese and English. Translate
    // their captions independently, without requesting nonexistent files.
    const imageLocale = (language??locale)==='en' || (language??locale)==='ja' ? 'en' : 'zh'
    const file=(index<13?'prism':'cut')+'-'+((index-10)%3+1)
    return <img data-guide-shot={file} src={'/guide/'+imageLocale+'-'+file+'.jpg'} alt={alt??file}
      loading="lazy" decoding="async" style={{aspectRatio:'1560/915',objectFit:'contain'}}/>
  }
  return <svg viewBox="0 0 660 190" role="img" aria-label={legends[index]?.map(label=>ui(label)).join(' → ')} data-book-diagram={index}>
    <rect width="660" height="190" rx="12" fill="currentColor" opacity=".055"/>
    {legends[index]?.map((label,i)=><g key={i} transform={`translate(${110+i*220} 76)`}>
      <g stroke="currentColor" strokeWidth="2" fill="none" strokeLinejoin="round">
      {i<2 && <path d="M80 0h60m-8 -6 8 6-8 6" opacity=".45"/>}
      {index===0 ? <>
        {i===0?<path d="M-55 32v-61h42l9 9h59v52z M-54 -10h108"/>:i===1?
          <>{[-24,0,24].map(y=><g key={y}><circle cx="-42" cy={y} r="4" fill="#bc8152"/><path d={`M-25 ${y}h70`}/></g>)}</>:
          <><rect x="-56" y="-36" width="112" height="72" rx="5"/><path d="M-25 -36v72M-14 -25h60v50h-60z" fill="#bc8152"/></>}
      </>:index===4 ? <>
        <path d="M0 -34Q-34 -46 -60 -32V35Q-32 21 0 36Q32 21 60 35V-32Q34 -46 0 -34V36"/>
        <path d="M-49 -21h32m-32 12h38m-38 12h30m-30 12h34"/>
        {i===0?<path d="M13 -21h33m-33 12h33m-33 12h22" />:
          <><rect x="13" y="-24" width="35" height="28" fill="#bc8152"/>
            <path d="M13 13h35" stroke={i===2?'#bc8152':'currentColor'} strokeWidth={i===2?5:2}/></>}
      </>:index===3 ? i===1 ? <><circle r="46"/><circle r="35"/><circle r="18" fill="#bc8152"/><path d="M55 -35v28L33 14"/></> :
        <path d="M-42 -23h84M-42 0h68M-42 23h52M36 8v32l22-16z"/> :
      index===5 ? <><rect x="-53" y="-27" width="106" height="54" rx="9"/><path d="M-44 32h88"/></> :
      <><rect x="-62" y="-40" width="124" height="80" rx="6"/>
        {index===2 ? <><path d="M-57 -27h114" opacity={i?0:1}/><path d="M-9 -12v28L13 2z" fill="#bc8152"/>
          {i!==2 && <path d="M-61 32h122"/>}</> :
        index===1 ? <>{[0,1,2].map(k=><rect key={k} x={k*36-52} y="-28" width="30" height={k===i?56:36} rx="2" fill={k===i?'#bc8152':'none'}/>)}</> :
        <><path d="M-48 -25h96M-48 25h96M-48 13h36"/><rect x={-48+i*20} y="-15" width="50" height="22" fill="#bc8152"/></>}</>}
      </g><text textAnchor="middle" y="76" fontSize="16" fill="currentColor">{index===5?['Ctrl','Ctrl + K','✓'][i]+'  ':''}{ui(label)}</text>
    </g>)}
  </svg>
}
