import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ChevronDown, Clipboard, FilePlus2, FolderOpen, Upload } from 'lucide-react'
import type { HostUiSettings } from '../../utils/safeStorage'
import { addText, useAddText } from './AddAssetsShared'
import { PortalPopover } from './PortalPopover'

export type AddFlowMode = NonNullable<HostUiSettings['addFlowV1']>['mode']
type FlowProps = {
  mode: AddFlowMode
  onChange?: (mode: AddFlowMode) => void
}

type AddPanelProps = FlowProps & {
  onBrowse?: () => void
  onAddFiles: () => void
  onAddFolder: () => void
  onSnap: (action: 'capture' | 'paste') => void
}

export function AddFlowPicker({mode, onChange, menu = false}: FlowProps & {menu?: boolean}) {
  const choices: [AddFlowMode,string][] = [
    ['dialog', addText('打开拖放窗口')],
    ['mixed', addText('直接打开素材选择器')],
    ['files', addText('选择文件')],
    ['direct', addText('直接选择文件夹')],
  ]
  return (
    <div className={menu ? 'ir-aa-options' : 'd04-seg'} role={menu ? 'menu' : 'group'} aria-label={addText('添加素材时')}>
      {choices.map(([value, label]) => (
        <button key={value} type="button" data-aa-mode={value} role={menu ? 'menuitemradio' : undefined}
          aria-checked={menu ? mode === value : undefined} aria-pressed={menu ? undefined : mode === value}
          className={mode === value ? 'active' : ''} onClick={() => onChange?.(value)}>
          {label}{menu && mode === value && <Check size={14}/>}
        </button>
      ))}
    </div>
  )
}

export function AddMaterialPanel({mode, onChange, onBrowse, onAddFiles, onAddFolder, onSnap}: AddPanelProps) {
  const t = useAddText()
  const [dragging, setDragging] = useState(false)
  const [menu, show] = useState<'native' | 'defaults'>()
  const defaults = useRef<HTMLButtonElement>(null)
  const native = useRef<HTMLButtonElement>(null)
  const anchor = menu === 'native' ? native : defaults
  useEffect(() => {
    if (!menu) return
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      show(undefined)
      anchor.current?.focus({preventScroll:true})
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [menu, anchor])
  return (
    <div className="ir-aa-entry" data-aa-entry>
      <div className={'d04-dropzone ir-aa-dropzone' + (dragging ? ' dragging' : '')}
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={e => {
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDragging(false)
        }}
        onDrop={e => {
          // Native files are handled once, in FolderImport's capture phase.
          e.preventDefault()
          setDragging(false)
        }}>
        <div className="ir-aa-drop-icon" aria-hidden="true"><Upload size={23}/></div>
        <strong>{dragging ? t('松开鼠标预览素材') : t('拖入文件或文件夹，预览后添加')}</strong>
        <p>{t('仅在本机建立索引，原文件的位置与内容保持不变。')}</p>
        <button type="button" className="ir-aa-btn primary" data-aa-browse
          onClick={onBrowse ?? (mode === 'direct' ? onAddFolder : onAddFiles)}>{t('选择文件或文件夹')}</button>
      </div>
      <div className="ir-aa-entry-tools">
        <button type="button" className="ir-aa-btn" data-aa-capture onClick={() => onSnap('capture')}>
          <Camera size={15}/>{t('立即截图')}
        </button>
        <button type="button" className="ir-aa-btn" data-aa-paste onClick={() => onSnap('paste')}>
          <Clipboard size={15}/>{t('剪贴板贴图')}
        </button>
        <div className="ir-aa-entry-menus">
          <button type="button" className="ir-aa-btn ghost" ref={native} data-aa-native aria-haspopup="menu"
            aria-expanded={menu==='native'} onClick={() => show(menu==='native' ? undefined : 'native')}>
            {t('系统选择器')}<ChevronDown size={13}/>
          </button>
          <button type="button" className="ir-aa-btn ghost" ref={defaults} data-aa-default aria-haspopup="menu"
            aria-expanded={menu==='defaults'} onClick={() => show(menu==='defaults' ? undefined : 'defaults')}>
            {t('默认行为')}<ChevronDown size={13}/>
          </button>
        </div>
      </div>
      <p className="ir-aa-entry-note">{t('截图与贴图用于画布创作，不会直接导入素材库。')}</p>
      {menu && <PortalPopover open anchorEl={anchor.current} className="ir-aa-menu cs-anim-pop"
        minWidth={182} maxWidth={302} align="end" onClose={()=>show(undefined)}>
        {menu==='defaults'
          ? <AddFlowPicker menu mode={mode} onChange={next=>{
              show(undefined)
              onChange?.(next)
              defaults.current?.focus({preventScroll:true})
            }}/>
          : <div className="ir-aa-options" role="menu" aria-label={t('系统选择器')}>
              <button type="button" role="menuitem" data-aa-files onClick={()=>{show(undefined);onAddFiles()}}>
                <FilePlus2 size={15}/>{t('选择素材文件')}
              </button>
              <button type="button" role="menuitem" data-aa-folder onClick={()=>{show(undefined);onAddFolder()}}>
                <FolderOpen size={15}/>{t('选择文件夹')}
              </button>
            </div>}
      </PortalPopover>}
    </div>
  )
}
