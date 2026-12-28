import {familyParts} from '../utils/fontRender'
import {mellowStill} from '../themes/MellowGradientBackdrop'
import type {MellowGradientConfig} from '../themes/geminiSkins'
import {palette} from './skin'
import type {Card} from './data'
export type {MellowGradientConfig}

export function widgetFont(card:Card){
  const font=card.decor?.fontFamily||document.documentElement.style.getPropertyValue('--font-ui')
  const names=familyParts(font).filter(name=>/^[\p{L}\p{M}\p{N} _-]{1,96}$/u.test(name)&&!['sans-serif','serif','system-ui'].includes(name))
  return names.length?names.join(', '):'Source Han Sans VF'
}
export function widgetPalette(card:Card,dark:boolean,config:MellowGradientConfig){
  const colors={...palette(card,dark),font:widgetFont(card)}
  if(colors.skin!=='irMellow'||card.decor?.paper||card.decor?.image)return {...colors,mist:'',surface:100}
  const theme=colors.night?'dark':'light'
  const surface=(colors.night?config.darkSurface:config.lightSurface).topIsland
  return {...colors,mist:mellowStill(theme,config),surface:Math.min(92,Math.max(38,surface))}
}
export function mistFill(mist:string,paper:string,surface:number){
  const color=paper+Math.round(2.55*surface).toString(16).padStart(2,'0')
  return mist?'linear-gradient('+color+','+color+'),url('+mist+') center/100% 100%':paper
}
