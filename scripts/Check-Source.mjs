/**
 * Offline candidate check. Uses the working tree including untracked nonignored
 * files, never stages anything or prints a matched line. No network requests.
 */
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,lstatSync,readFileSync,realpathSync} from 'node:fs'
import {dirname,isAbsolute,join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const manifest=process.argv.includes('--json')
const list=execFileSync('git',['--no-optional-locks','ls-files','-z','--cached','--others','--exclude-standard'],{
  cwd:root,encoding:'utf8',maxBuffer:16*1024*1024
}).split('\0').filter(Boolean)
const flags=[]
const files=[]
const notice=(path,reason,line)=>flags.push({path,reason,line})
const privateFolder=/(^|\/)(\.env(\..*)?|\.npmrc|\.local|\.context-bridge|\.codex|\.tmp-test|\.signing|\.gradle|\.nuget|WebView2Profile|PreviewData|SnapData|ThumbCache|LyricsCache|ViewerWork|CreativeFrames|PrismProjects|backups|node_modules|bin|obj|dist|release)(\/|$)/i
const privateFile=/\.(?:pfx|pem|key|snk|p12|keystore|jks|db(?:-.*)?|sqlite\d*(?:-.*)?|credentials|kdbx|apk|aab|onnx|pth|pt|safetensors|exe|dll|nupkg|log|dmp|zip|7z|ircut|irprism|irnote|irbook|url|lnk)$/i
const tokens=[
  ['private key header',/-----BEGIN (?:OPENSSH |EC |RSA |DSA |ENCRYPTED )?PRIVATE KEY-----/],
  ['provider token',/\b(?:gh[pousr]_[a-z0-9]{30,}|github_pat_[a-z0-9_]{48,}|sk-(?:proj-)?[a-z0-9_-]{35,}|AKIA[A-Z0-9]{16}|xox[baprs]-[a-z0-9-]{20,})\b/i],
  ['credential in URL',/https?:\/\/[^/\s:@]+:[^/\s@]+@[\w.-]+/i],
  ['credential assignment',/\b(?:access[_-]?token|api[_-]?key|client[_-]?secret|private[_-]?key|password)\s*["']?\s*[=:]\s*["'][a-z0-9+/=_-]{16,}["']/i],
  ['local home path',/\b[a-z]:[\\/]+Users[\\/]+(?!Public[\\/]|Default[\\/]|<|\{|\$|%)[^\\/\s'"<>]+[\\/]+/i],
  ['private workspace path',/\b[a-z]:[\\/]+Agent[\\/]+(?:Projects|Private-Archive|Outputs|Temp|Backups)[\\/]+/i]
]
const binary=/\.(?:ttf|otf|woff2?|ico|jar|jpe?g|png|webp|gif)$/i
const inside=file=>{const r=relative(root,file);return !r.startsWith('..')&&!isAbsolute(r)}
const resolveLink=(file,link)=>{
 const ref=link.split(/[?#]/)[0]
 if(!ref||/^(?:[a-z]+:|\/\/)/i.test(ref))return
 try{
  const target=resolve(dirname(file),decodeURIComponent(ref))
  if(!inside(target)||!existsSync(target))notice(relative(root,file),'missing or external local link')
 }catch{notice(relative(root,file),'invalid local link')}
}
const inputs=Object.keys(JSON.parse(readFileSync(join(root,'eng/inputs.json'),'utf8')))
const blocked=new Set(inputs.map(s=>s.toLowerCase()))
for(const name of [...new Set(list)].sort()){
 const file=join(root,name)
 if(!inside(file)||privateFolder.test(name)||privateFile.test(name)||blocked.has(name.toLowerCase())||
   /^(?:data|Data)\//.test(name)||/(?:^|\/)(?:local\.properties|secrets\.json|id_rsa|id_ed25519|\.ir-studio-preview-data)$/i.test(name)){
   notice(name,'private or generated file');continue
 }
 if(!existsSync(file)){notice(name,'tracked path missing from tree');continue}
 const stat=lstatSync(file)
 if(!stat.isFile()||!inside(realpathSync(file))){notice(name,'unexpected link or directory');continue}
 if(stat.size>=95*1024*1024){notice(name,'large file over project review limit');continue}
 const data=readFileSync(file)
 files.push({path:name,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')})
 if(binary.test(name))continue
 if(data.includes(0)){notice(name,'unclassified binary');continue}
 const text=data.toString('utf8')
 if(text.includes('\uFFFD'))notice(name,'review replacement character')
 const lines=text.split('\n')
 for(let i=0;i<lines.length;i++)for(const [reason,re] of tokens){
   if(re.test(lines[i]))notice(name,reason,i+1)
 }
 if(name.endsWith('.md'))for(const m of text.matchAll(/\]\(([^)\s]+)(?:\s+["'][^"]*["'])?\)/g))resolveLink(file,m[1])
}
const summary={scope:'local working tree',count:files.length,bytes:files.reduce((sum,item)=>sum+item.bytes,0),
  controlledInputs:inputs.length,manualReview:files.filter(x=>binary.test(x.path)).map(x=>x.path),flags}
if(manifest)console.log(JSON.stringify({...summary,files},null,2))
else{
 console.log('IR Studio · local source review')
 console.log('Files',summary.count,'· controlled inputs excluded',inputs.length,'· binary assets to review manually',summary.manualReview.length)
 for(const entry of flags)console.error(entry.reason,entry.path,entry.line??'')
 console.log('Findings',flags.length,'· separate review required for licenses, binary content, history and uploads.')
}
if(flags.length)process.exitCode=1
