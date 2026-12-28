export type ImageMode = 'analyze' | 'tags' | 'characters' | 'describe' | 'prompt' | 'ask'
export type ImageCharacter = {name:string;work:string}
export type ImagePatch = {tags:string[];note:string;characters:ImageCharacter[]}
export type ImageAnalysis = {
  description:string
  tags:string[]
  characters:ImageCharacter[]
  positive:string
  negative:string
  answer:string
}
export type ImageActions = {
  revision?:number
  allowed:boolean
  canCutout:boolean
  cutout:()=>void
  apply:(patch:ImagePatch)=>Promise<void>
  undo:()=>Promise<void>
  canUndo:boolean
}


