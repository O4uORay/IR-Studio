import {IntegrationSettings} from './IntegrationSettings'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Copy, ChevronRight } from 'lucide-react'
import { invoke } from '../../bridge'
import { useInterfaceLanguage } from '../../utils/uiLanguage'
import { ReleaseUpdates } from './ReleaseUpdates'
import { BrandMark06 } from '../../themes/BrandMark06'
import './release-about.css'

type Identity = { version:string; author:string; contact:string; repository:string; copyright:string }
type Destination = 'mail' | 'gmail' | 'outlook' | 'repo' | 'releases' | 'issues' | 'authors' | 'privacy' | 'notices' | 'components'
export function ReleaseAbout() {
  const en = useInterfaceLanguage() === 'en'
  const contact = useRef<HTMLDialogElement>(null)
  const [info, setInfo] = useState<Identity>()
  const [failed, setFailed] = useState(false)
  const [status, setStatus] = useState<'copied'|'error'|null>(null)
  useEffect(() => {
    let active = true
    invoke<Identity>('releaseInfo').then(i=>{if(active && i) setInfo(i)}).catch(()=>{if(active)setFailed(true)})
    return ()=>{active=false}
  }, [])
  useEffect(() => {
    if(!status)return
    const timer=window.setTimeout(()=>setStatus(null),3600)
    return ()=>window.clearTimeout(timer)
  },[status])
  const open = async (page:Destination) => {
    try {
      if(!await invoke<boolean>('openReleasePage',{page})) setStatus('error')
    } catch { setStatus('error') }
  }
  const copy = async () => {
    if(!info)return
    try { setStatus(await invoke<boolean>('copyText',{text:info.contact})?'copied':'error') }
    catch { setStatus('error') }
  }
  const link=(page:Destination,text:string)=>
    <button type="button" onClick={()=>void open(page)}>{text}<ArrowUpRight size={13}/></button>
  const copyLabel=en?'Copy email address':'复制邮箱'
  return <section className="ir-signed" aria-label={en?'About IR Studio':'关于 IR Studio'}>
    <header>
      <span className="ir-signed-symbol"><BrandMark06 size={52} title="IR Studio"/></span>
      <div><h2>IR Studio</h2><span>Designed &amp; Developed by {info?.author ?? 'Ray'}</span></div>
      <small data-release-version>{info?.version ?? (failed?(en?'Version unavailable':'无法读取版本'):'…')}</small>
    </header>
    <p>{en?'A Personal Media Workspace':'个人素材管理与创作工作台'}</p>
    <div className="ir-contact">
      <span>{info?.contact}</span>
      <button data-copy-email type="button" className="ir-copy" disabled={!info} title={copyLabel} aria-label={copyLabel} onClick={()=>void copy()}>
        {status==='copied'?<Check size={14}/>:<Copy size={14}/>}
      </button>
      <button type="button" data-contact-author aria-haspopup="dialog" disabled={!info}
        onClick={()=>{ setStatus(null); contact.current?.showModal() }}>{en?'Contact the author':'联系作者'} <ChevronRight size={14}/></button>
    </div>
    <dialog className="ir-author-dialog" ref={contact} aria-labelledby="ir-contact-heading"
      onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
      onClick={e=>{if(e.target===e.currentTarget) contact.current?.close()}}>
      <div>
        <header><strong id="ir-contact-heading">{en?'Contact the author':'联系作者'}</strong>
          <button type="button" aria-label={en?'Close':'关闭'} onClick={()=>contact.current?.close()}>×</button>
        </header>
        <div className="ir-recipient"><span>{info?.contact}</span>
          <button type="button" onClick={()=>void copy()}>{status==='copied'?<Check size={15}/>:<Copy size={15}/>}
            {status==='copied'?(en?'Copied':'已复制'):copyLabel}</button>
        </div>
        <p>{en?'Choose a webmail service to start a draft. You may need to sign in.':'选择网页邮箱写信，收件人会自动填好。首次使用可能需要登录。'}</p>
        <div className="ir-compose">{link('gmail',en?'Gmail on the web':'Gmail 网页版')}{link('outlook',en?'Outlook on the web':'Outlook 网页版')}</div>
        <div className="ir-local-mail">{link('mail',en?'Use default mail app':'使用系统邮件应用')}</div>
        <small role="status">{status==='error'?(en?'Select the address and copy it manually.':'请选中上方邮箱地址手动复制。'):
          (en?'If your default app opens a blank tab, use webmail or copy the address.':'如果系统邮件应用只打开了浏览器首页，请改用网页邮箱或复制地址。')}</small>
      </div>
    </dialog>
    <div role="status" className="ir-signed-result">
      {status==='copied'?(en?'Email address copied':'邮箱已复制'):status==='error'?(en?'Action unavailable. Select the address to copy it manually.':'操作未完成，可选中地址手动复制。'):null}
    </div>
    <details><summary><ChevronRight size={15}/>{en?'What’s new & official links':'版本说明与官方入口'}</summary>
      <p>{en?'Organize media, edit images in Prism and assemble video in Cut. The illustrated guide is on the Bookshelf.':'在素材库整理图片和影音，用 Prism 编辑图片，或在 Cut 剪辑视频。图文使用说明书在书架中。'}</p>
      <div className="ir-signed-links">{link('repo','GitHub')}{link('releases',en?'View releases':'查看发布版本')}{link('issues',en?'GitHub issues':'反馈问题')}</div>
      <p>{info?.repository}</p>
      <p>{en?'If you cannot access the repository, use Contact the author. Review any diagnostic report before sharing.':'如果无法访问仓库，请点「联系作者」。发送故障报告前，请先查看内容并移除个人信息。'}</p>
    </details>
    <details><summary><ChevronRight size={15}/>{en?'Privacy, licensing & credits':'隐私、使用许可与致谢'}</summary>
      <p>{en?'Library files and notes stay on your device. Online lyrics, AI services and phone sync may share selected information when you use them. Use IR Sync on trusted Wi-Fi only. Diagnostic reports are never uploaded automatically.':'素材库和笔记保存在本机。使用联网歌词、AI 服务或手机同步时，相关信息可能传至服务商或配对设备。请只在可信局域网使用 IR Sync。故障报告不会自动上传。'}</p>
      <p>{en?'See the author and component notices. Contact the author for redistribution or commercial licensing.':'请查看作者和第三方组件声明。咨询再分发或商业授权，请联系作者。'}</p>
      <div className="ir-signed-links">
        {link('authors',en?'Author credits':'作者声明')}
        {link('privacy',en?'Privacy notice':'隐私说明')}
        {link('components',en?'Windows component terms':'Windows 组件使用条件')}
        {link('notices',en?'Third-party notices':'第三方组件与开源致谢')}
      </div>
    </details>
    <IntegrationSettings en={en}/>
    <ReleaseUpdates/>
    <small>{info?.copyright}</small>
  </section>
}
