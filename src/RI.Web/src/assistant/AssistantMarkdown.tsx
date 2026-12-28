import {memo} from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import './assistantMarkdown.css'

// Replies can contain filenames and untrusted image text. Render typography
// only. No links, remote media, HTML, interactive elements or executable code.
const permitted=['p','strong','em','del','ul','ol','li','pre','code','blockquote','br','hr','table','thead','tbody','tr','td','th','h1','h2','h3','h4','h5','h6']
const plugins=[gfm]
export const AssistantMarkdown=memo(function AssistantMarkdown({text}:{text:string}){
  return <div className="ir-response-prose">
    {text.length>32000?text:<Markdown skipHtml remarkPlugins={plugins} allowedElements={permitted} unwrapDisallowed
      components={{table:props=><div className="ir-md-grid"><table>{props.children}</table></div>}}>{text}</Markdown>}
  </div>
})
