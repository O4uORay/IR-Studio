import {tr as ui} from '../../utils/uiLanguage'
import {dropMode,dropStorage,saveDropMode,saveDropStorage} from '../../utils/dropPreferences'

export function DropPreferences(){
  return <>
    <div className="cs-setting-row">
      <strong>{ui('外部文件拖入时')}</strong>
      <select defaultValue={dropMode()} onChange={e=>saveDropMode(e.target.value)}>
        <option value="ask">{ui('每次询问')}</option><option value="gallery">{ui('导入画廊')}</option><option value="edit">{ui('直接编辑')}</option>
      </select>
    </div>
    <div className="cs-setting-row"><strong>{ui('拖入画廊时')}</strong>
      <select defaultValue={dropStorage()} onChange={e=>saveDropStorage(e.target.value)}>
        <option value="copy">{ui('复制到拖入素材')}</option><option value="link">{ui('仅引用原文件')}</option>
      </select>
    </div>
  </>
}
