import { tr as ui, useInterfaceLanguage as useUiLocale } from '../../utils/uiLanguage.ts'
import { useState } from 'react'
import { restoreManual, useShelf } from '../../utils/bookshelfStore'
export function ManualRecovery() {
  useUiLocale()

  const [clicked,setClicked]=useState(false)
  const {status}=useShelf()
  return <div className="cs-setting-row">
    <div><strong>{ui("IR Studio 产品说明书")}</strong><p>{clicked ? ui("书架 · ")+status : ui("保留现有版本为副本，将新版放回书架首位。")}</p></div>
    <button className="cs-nb-btn" onClick={()=>{restoreManual();setClicked(true)}}>{ui("恢复官方产品说明书")}</button>
  </div>
}
