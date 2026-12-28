import type {ImageAnalysis, ImageCharacter} from './imageTypes.ts'

// Only explicit user instructions may open the local editor. Never route text
// from an image, a provider reply, or a pasted model action into this function.
export function localImageIntent(text:string){
  const input=text.normalize('NFKC').trim().toLowerCase()
  const clauses=input.split(/[，。；！\n,;!]|(?:然后|同时|再帮我|并且|顺便)/u).filter(Boolean)
  const neg=/(?:不要|无需|不用|别|不必|不想|不需|取消|禁止|停止|不做|do not|don't|without).{0,14}$/i
  const cut=/(?:抠|扣)(?:出|下|掉|取|图|人|像|主体|前景|出来|一下|个|帽|猫|狗|图中|去|掉|礼物)|抠(?=这|那|她|他|$)|提取(?:人物|人像|前景)|(?:分离|分割)(?:人物|人像|主体|前景)|(?:抠|扣).{0,4}出来|(?:去除|清除|去掉|删除|移除|去|抹掉|删掉).{0,5}背景|背景.{0,5}(?:去掉|移除|清掉|消除|删除|去除|变透明|透明|抹掉)|(?:人物|人像|主体|前景)(?:单独)?提取出来|提取(?:出)?(?:主体|画面中的人物)|透明背景|去背|remove (?:the )?background|cut ?out\b/i
  const color=/(?:色板|色卡|调色盘|主色|配色|提取颜色|palette|dominant colo[u]?rs?)/i
  const query=/(?:分析|识别|描述|标签|关键词|角色名|角色是|是谁|画风|反推|提示词|构图|说说|看看|判断|推荐|建议|解读|解释|写一|caption|prompt|tags?|describe|analy[sz]e)/i
  const discuss=/(?:怎么|如何|为什么|教程|原理|适合|是否|能否|能不能|吗[？?]?$|效果如何|思路|how to|explain|should i)/i
  const selective=/(?:只|单独|仅|指定|分别).{0,15}(?:帽|猫|狗|眼睛|头发|脸|手|衣|道具|物品|裙|礼物|左|右|第|中间|某|一个人)|(?:抠|扣)(?:出|下|取|掉|图|一下)?.{0,6}(?:帽|猫|狗|眼睛|头发|脸|衣服|礼物|左边|右边|中间|某个)/i
  const wants=(clause:string,re:RegExp)=>{
    const at=clause.search(re)
    return at>=0&&!neg.test(clause.slice(0,at))
  }
  const command=(c:string)=>!discuss.test(c)||/(?:帮我|请你|帮忙|please|can you)/i.test(c)&&!/(?:怎么|教程|为什么|原理|思路)/.test(c)
  const requested=clauses.filter(c=>wants(c,cut)&&command(c))
  const cutout=requested.length>0
  const palette=clauses.some(c=>wants(c,color)&&command(c))
  const specific=/only (?:the |a )?(?:cat|dog|hat|hair|left|right)|(?:只|仅|单独)(?:留下|保留|要|抠出).{0,5}(?:猫|狗|帽|头发|衣|脸|耳|手|左|右|礼物)|(?:猫|狗|帽子|头发|衣服|脸部|礼物|左边|右边)(?:单独)?抠出/i
  const restrict=clauses.some(c=>specific.test(c)||selective.test(c.replace(/(?:保留|保护|尽量|保持|不要丢失).*/u,'')))
  const unsupported=cutout&&restrict?'当前抠图只分离人物主体，不能指定单件物品或多人中的某一位。可先做人物抠图，再手动修补蒙版。':undefined
  const question=clauses.some(c=>wants(c,query)||!command(c)&&!neg.test(c))
  if(!question&&!cutout&&!palette&&clauses.some(c=>neg.test(c)&&(cut.test(c)||color.test(c))))
    return {cutout:false,palette:false,vision:false,unsupported:'没有执行操作，也没有发送图片。请说明想对图片做什么。'}
  const vision=(!cutout&&!palette)||question
  return {cutout:cutout&&!unsupported,palette,vision,unsupported}
}
const str=(v:unknown,len:number)=>typeof v==='string'?v.replace(/\u0000/g,'').trim().slice(0,len):''
export function parseImageReply(raw:string):ImageAnalysis {
  const value=raw.trim()
  if(!value||value.includes('IR_IMAGE_UNAVAILABLE'))throw Error('模型没有读到画面。请确认当前模型支持图片输入，或切换模型再试。')
  const start=value.indexOf('{'),end=value.lastIndexOf('}')
  let parsed:unknown
  if(start>=0&&end>start){
    try{parsed=JSON.parse(value.slice(start,end+1))}catch{ /* a free-form answer may contain braces */ }
  }
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)){
    if(value.startsWith('{')||value.startsWith('~~~json')||value.startsWith('\x60\x60\x60json'))throw Error('回复不完整，未生成修改建议。请重试。')
    return {answer:str(value,8000),description:'',positive:'',negative:'',tags:[],characters:[]}
  }
  const obj=parsed as Record<string,unknown>
  const tags=[...new Set((Array.isArray(obj.tags)?obj.tags:[]).map(x=>str(x,64)).filter(x=>x&&!/[\r\n]/.test(x)))].slice(0,20)
  const characters:ImageCharacter[]=[]
  for(const r of Array.isArray(obj.characters)?obj.characters:[]){
    if(!r||typeof r!=='object')continue
    const name=str(r.name,100),work=str(r.work,160)
    if(name&&!/^(?:未知|不确定|无法识别|unknown|null|none)$/i.test(name)&&!characters.some(x=>x.name===name&&x.work===work))
      characters.push({name,work})
    if(characters.length>=10)break
  }
  const result={description:str(obj.description,3000),answer:str(obj.answer,5000),positive:str(obj.positive,4000),
    negative:str(obj.negative,2000),tags,characters}
  if(!Object.values(result).some(v=>v.length))throw Error('没有识别到可显示的内容，请换一个问题或模型。')
  return result
}
