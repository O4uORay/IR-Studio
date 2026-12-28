const modeKey='ir.drop.mode'
const storeKey='ir.drop.store'

export function dropMode(){
  const value=localStorage.getItem(modeKey)
  return value==='edit'||value==='gallery'?value:'ask'
}
export function dropStorage(){return localStorage.getItem(storeKey)==='link'?'link':'copy'}
export const saveDropMode=(value:string)=>localStorage.setItem(modeKey,value)
export const saveDropStorage=(value:string)=>localStorage.setItem(storeKey,value)
