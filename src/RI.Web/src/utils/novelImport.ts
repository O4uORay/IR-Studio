import {newBook,paragraph} from './notebookBookshelfModel.ts'

export function importNovel(name:string,data:ArrayBuffer) {
  if(!/\.(txt|md|markdown)$/i.test(name)||data.byteLength>8*1024*1024)throw Error('支持 8 MiB 以内的 TXT、Markdown 文件')
  const b=new Uint8Array(data)
  let text:string
  try{
    const codec=b[0]===255&&b[1]===254?'utf-16le':b[0]===254&&b[1]===255?'utf-16be':'utf-8'
    text=new TextDecoder(codec,{fatal:true}).decode(data)
  }catch{text=new TextDecoder('gb18030',{fatal:true}).decode(data)}
  if(!text.trim()||text.includes('\0'))throw Error('文件为空或不是可识别的文本')
  const book=newBook(name.replace(/\.[^.]+$/,'').slice(0,120))
  const chunks:string[]=[]
  let chunk=''
  for(const line of text.replace(/\r\n?/g,'\n').split('\n')){
    const chapter=/^\s*(第[零一二三四五六七八九十百千万〇两\d]+[章节卷回部]|chapter\s+\d+)/i.test(line)&&line.length<100
    if(chunk&&(chapter||/^#{1,3} +/.test(line)||chunk.length>6000)){chunks.push(chunk);chunk=''}
    chunk+=(chunk?'\n':'')+(chapter?'# ':'')+line
  }
  if(chunk)chunks.push(chunk)
  return {...book,blocks:chunks.map(paragraph)}
}
