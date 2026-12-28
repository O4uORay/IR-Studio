import {mediaDirectory as watchFolder} from '../utils/normalizePath.ts'
export type WatchRule={intro:number;outro:number;skip:boolean;loop:boolean;audio?:string;subtitle?:string}
export const defaultRule:WatchRule={intro:0,outro:0,skip:false,loop:false}
export {watchFolder}
const key='ir.viewer.series.v1'
const safeSeconds=(s:unknown)=>typeof s==='number'&&Number.isFinite(s)?Math.min(1800,Math.max(0,s)):0
function read():[string,WatchRule][]{
 try{
  const raw=JSON.parse(localStorage.getItem(key)??'[]')
  return Array.isArray(raw)?raw.filter(r=>Array.isArray(r)&&typeof r[0]==='string'&&r[1]).slice(0,60):[]
 }catch{return []}
}
export function readRule(path:string){
 const rule=read().find(r=>r[0]===watchFolder(path))?.[1]
 return rule?{intro:safeSeconds(rule.intro),outro:safeSeconds(rule.outro),skip:rule.skip===true,loop:rule.loop===true,
  audio:typeof rule.audio==='string'?rule.audio:undefined,subtitle:typeof rule.subtitle==='string'?rule.subtitle:undefined}:defaultRule
}
export function storeRule(path:string,rule:WatchRule){
 const dir=watchFolder(path)
 try{localStorage.setItem(key,JSON.stringify([[dir,rule],...read().filter(r=>r[0]!==dir)].slice(0,60)))}catch{}
}
export function watchPhase(t:number,duration:number,rule:WatchRule){
 if(!Number.isFinite(t+duration)||duration<=0||rule.intro+rule.outro>=duration-.1)return 'content'
 if(rule.intro>0&&t<rule.intro-.05)return 'intro'
 if(rule.outro>0&&t>=duration-rule.outro)return 'outro'
 return 'content'
}
