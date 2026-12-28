import type {Card} from './data'

export const skins=['irMellow','mellow','minimal','sakura','milk','ocean','forest','starry','glass'] as const
export type Skin=typeof skins[number]
// Keep saved 03C layouts readable while retiring the old pink theme.
export const resolveSkin=(key:unknown)=>key==='kitten'?'irMellow':skins.find(s=>s===key)
export type Decor={
  paper?:string;ink?:string;accent?:string;line?:string;stroke?:number;lift?:number
  fontFamily?:string;fontWeight?:number;image?:string;sticker?:string
  zoom?:number;x?:number;y?:number;blur?:number;wash?:number;veil?:number
  size?:number;left?:number;top?:number;rotation?:number;alpha?:number;front?:boolean;compact?:boolean
}
export const validColor=(s:unknown):s is string=>typeof s==='string'&&/^#[a-f0-9]{6}$/i.test(s)
function luminance(hex:string){
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  return r*.2126+g*.7152+b*.0722
}
export function contrast(a:string,b:string){
  const x=luminance(a),y=luminance(b)
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
}
// surface, ink, secondary, accent, reminder. Shared by previews and the WPF feed.
const tones={
  mellow:[['#FCF9EF','#273B32','#566C61','#306748','#924B1B'],['#162421','#F6F5E9','#BCCEC5','#A5E1BB','#FFCC8C']],
  minimal:[['#FAFAFC','#191C23','#545967','#344A70','#8D4515'],['#191C23','#F5F6FA','#BBC1CF','#C1D6FF','#F7BC8D']],
  irMellow:[['#FDFDFF','#1B233D','#485072','#515CCD','#995323'],['#16192A','#EEF2FF','#C2CAE6','#A9B0FF','#FFD49F']],
  sakura:[['#FFF5F0','#54283A','#80556A','#AB4056','#8D4514'],['#351F29','#FFF3E9','#E8B9C5','#FFA1AD','#FECC93']],
  milk:[['#FFF6DD','#473524','#705B41','#865326','#93391D'],['#332921','#FFF5D7','#EAD4AE','#F9C77A','#FFB099']],
  ocean:[['#EAF7FC','#103854','#3E637C','#02638D','#934214'],['#0B2B41','#F0FCFF','#A0CFE3','#65D6F7','#FFD79E']],
  forest:[['#ECF5E8','#1A392C','#4C6856','#23663F','#8B4320'],['#102E29','#F0F9EA','#ACCDBA','#90E0AF','#E8C58C']],
  starry:[['#F0EFFD','#262456','#595682','#55459A','#8D432B'],['#171835','#F8F4FF','#C4BFE5','#C0AEFF','#FFDC96']],
  glass:[['#EDF3FA','#29384F','#4D637C','#325F89','#994026'],['#202B3C','#F3F7FF','#C3D3EB','#AFD5FF','#FFD0AB']]
}
export function palette(card:Card,systemDark:boolean){
  const skin=resolveSkin(card.skin)??'mellow'
  const tone=card.kind==='island'?card.island?.tone??'dark':card.tone??'auto'
  const night=tone==='auto'?systemDark:tone==='dark'
  const [surface,baseInk,secondary,baseAccent,warning]=tones[skin][night?1:0]
  const d=card.decor??{}
  const paper=validColor(d.paper)?d.paper:surface
  const fallback=luminance(paper)>.179?'#000000':'#FFFFFF'
  const safe=(value:string|undefined,base:string,ratio=4.5)=>{
    const c=validColor(value)?value:base
    return contrast(c,paper)>=ratio?c:contrast(base,paper)>=ratio?base:fallback
  }
  const ink=safe(d.ink,baseInk),soft=safe(undefined,secondary,3.5),accent=safe(d.accent,baseAccent,3.5),warm=safe(undefined,warning,3)

  return {paper,ink,soft,accent,warm,night,skin,radius:card.radius??(card.kind==='island'?26:skin==='minimal'?14:skin==='irMellow'?23:18),
    textOpacity:card.textOpacity??100,scale:card.scale??100,dense:card.dense??skin==='minimal',
    border:card.border??true,shadow:card.shadow??skin!=='minimal',animate:card.animate??true}
}
export type Palette=ReturnType<typeof palette>
