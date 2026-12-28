import type {RefineMode,RefineOptions} from '../utils/refineKernel.ts'

export type RefineSuggestion={
  mode:RefineMode
  strength?:number
  scope?:RefineOptions['scope']
  reason:string
}

const labels:Record<RefineMode,string>={
  smart:'智能贴边',hair:'发丝精修',clean:'清理残留',defringe:'去白边杂色'
}
const negative=/勿|不(?:去|调|修|动|做|处理|优化|精修|清理|建议|允许|适合|应该|用|需|要)|(?<!特)别|无需|不必|不想|不可|不能|禁止|不准|不许|不再|取消|停止|do not|don['’]t|never|without/
const manual=/手动|手修|修改区|改过的|笔触|笔画|画笔|补回|补过|涂过|涂好|涂抹|恢复区|擦过|刚.{0,5}[修涂补画擦改]|我.{0,5}(?:修过|画过|改过)|brush|edited|strokes/
const edge=/边缘|轮廓|边界|修边|贴边|毛边|锯齿|edge|outline/
const fringe=/白边|杂色|溢色|色边|光晕|黑边|彩边|毛刺色|fringe|halo|color spill/
const residue=/残留|背景|杂点|碎点|残渣|脏边|碎屑|残影|浮点|residu|background|speck/
const hair=/头发|发丝|细发|碎发|毛发|hair|fur\b/
const action=/处理|优化|贴边|精修|修复|修饰|修整|修好|修一?下|修边|清理|清除|消除|清掉|去除|去掉|擦掉|消掉|去白边|去杂色|去色边|平滑|自然(?:些|点|一)|refine|clean|remove|smooth|defringe|optimi[sz]e/

function clauses(text:string){
  const input=text.normalize('NFKC').toLowerCase().trim().replaceAll('能不能','能否')
  const parts=input.split(/[,。;!\n]|(?:然后|并且|但是|同时|而是|改为|再帮我)|(?=不要|别把|不需要|不用)/)
    .map(c=>c.trim()).filter(Boolean)
  return parts.filter(c=>!negative.test(c))
}

function strength(text:string){
  const values=Array.from(text.matchAll(/(?:强度|力度|strength)\s*(?:设置|调|设|改)?(?:为|到|至|:|=)?\s*([+-]?\d+(?:\.\d+)?)\s*%?|([+-]?\d+(?:\.\d+)?)\s*%/g),
    x=>Number(x[1]??x[2]))
  if(values.some(n=>!Number.isInteger(n)||n<0||n>100||n!==values[0]))
    throw Error('请给出一个 0 到 100 之间的整数作为精修强度。')
  if(values.length)return values[0]
  if(/轻微|轻点|轻一?些|轻轻|少一点|温和|gentl|lightly/.test(text))return 30
  if(/强力|大力|重一点|彻底|strong/.test(text))return 75
}

// The model only sees a thumbnail, so scope always comes from the user's own
// controls or an explicit local instruction. Never infer "all" from a missing mask.
export function refineScope(text:string):RefineOptions['scope']|undefined{
  const positive=clauses(text).join(' ')
  const selected=/选区|选框|选中|框选|圈选|圈出|selection|selected area/.test(positive)
  const all=/(?:整个|全部|所有|全图|整张|全局).{0,10}(?:边缘|画面|轮廓|边界)|全图|整张图|全局|all edges|whole image/.test(positive)
  const edited=manual.test(positive)
  if(all&&(selected||edited))throw Error('同时提到了局部与整图，请在面板中指定一个处理范围。')
  return selected?'selection':edited?'edits':all?'all':undefined
}

export function parseRefineInstruction(text:string):RefineSuggestion{
  const input=text.normalize('NFKC').trim().toLowerCase()
  if(!input)throw Error('请先写下要修的边缘，例如“去掉衣袖周围的白边”。')
  if(input.length>4000)throw Error('请将精修指令缩短至 4000 字以内。')
  if(/取消|停止|算了|先别动|先不要动|不要做任何|stop\b|cancel\b/.test(input))
    throw Error('已停止解析，没有修改蒙版。')
  if(/如何|怎么|为什么|教程|原理|是否|适合|应该|建议|需不需要|需要.{0,18}吗|how to|should i/.test(input))
    throw Error('请直接说明处理方式，或点 AI 建议查看推荐参数。')
  const parts=clauses(input)
  const positive=parts.join(' ')
  if(!parts.length)throw Error('没有识别到要执行的操作，蒙版保持不变。')
  if(/(?:关掉|关闭|取消|禁用|解除).{0,8}保护|生成|重画|替换|换色|导出|保存|上传|重新抠|(?:删掉|剪掉|去掉|擦掉)(?:发丝|头发|衣袖|人物)(?:$|[了吧 ])/u.test(positive))
    throw Error('精修只调整边缘。请用画笔增删区域，用面板开关调整保护。')
  const scope=refineScope(input)
  if(!scope&&/(?:只|仅|单独|指定).{0,10}(?:左边|右边|上方|下方|第[一二三\d]|人物|帽子|衣袖|裙子|脸部|眼睛)|(?:左边|右边|第[一二三\d]).{0,5}(?:人物|个人)/u.test(positive))
    throw Error('无法按文字定位物体。请先框选或用画笔涂出要精修的部分。')
  if(/(?:不要|不得|不能|别|勿|不)[^,。;!]{0,6}(?:超过|低于|高于)|(?:最多|至少|上限|下限).{0,5}\d/.test(input))
    throw Error('请给出一个具体的精修强度，或用滑块手动调整。')
  const requests=parts.filter(c=>action.test(c)&&!/^(?:尽量)?(?:保留|保护|保持|keep |preserve )/.test(c))
  const target=requests.join(' ')
  let mode:RefineMode|undefined
  if(fringe.test(target))mode='defringe'
  else if(residue.test(target))mode='clean'
  else if(hair.test(target))mode='hair'
  else if(edge.test(target)||target&&scope)mode='smart'
  if(!mode)throw Error('请说清要处理的边缘，例如“优化发丝”“清除背景残留”或“去白边”。')
  const amount=strength(positive)
  return {mode,...(scope?{scope}:{}),...(amount===undefined?{}:{strength:amount}),
    reason:'已识别为「'+labels[mode]+'」，请预览后确认。'}
}

export function parseRefineReply(raw:string):RefineSuggestion{
  const error='模型没有返回有效的精修建议，请重试或手动选择参数。'
  if(!raw||raw.length>2048||raw.includes('IR_IMAGE_UNAVAILABLE'))throw Error(error)
  const value=raw.trim()
  const body=value.match(/^\x60{3}(?:json)?\s*(\{[\s\S]*\})\s*\x60{3}$/i)?.[1]??value
  let result:unknown
  try{result=JSON.parse(body)}catch{throw Error(error)}
  if(!result||typeof result!=='object'||Array.isArray(result)||
    Object.keys(result).some(k=>!['mode','strength','reason'].includes(k)))throw Error(error)
  const {mode,strength,reason}=result as Record<string,unknown>
  if(typeof mode!=='string'||!Object.hasOwn(labels,mode)||
    typeof strength!=='number'||!Number.isInteger(strength)||strength<0||strength>100||
    typeof reason!=='string'||!reason.trim()||reason.length>180||/[<>\u0000-\u001f\u007f]/.test(reason))throw Error(error)
  return {mode:mode as RefineMode,strength,reason:reason.trim()}
}
