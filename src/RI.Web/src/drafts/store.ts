// One transactional store for this local WebView profile. Never remove another
// draft to make space. Metadata and recipe change together, including on abort.
export type Kind='viewer'|'prism'|'cut'
export type DraftInfo={key:string;kind:Kind;name:string;path:string;version:string;revision:string;time:number;bytes:number}
export type Identity=Pick<DraftInfo,'key'|'kind'|'name'|'path'|'version'>
export type Stored=DraftInfo&{body:string}
const database='ir-edit-recovery-v1'
let opening:Promise<IDBDatabase>|undefined
function open(){
 if(!opening){
   opening=new Promise<IDBDatabase>((resolve,reject)=>{
     const r=indexedDB.open(database,1)
     r.onupgradeneeded=()=>{for(const name of ['index','data','settings'])r.result.createObjectStore(name)}
     r.onsuccess=()=>{const db=r.result;db.onversionchange=()=>{db.close();opening=undefined};resolve(db)}
     r.onerror=()=>reject(r.error)
   })
   opening.catch(()=>{opening=undefined})
 }
 return opening
}
function get<T>(r:IDBRequest):Promise<T>{
 return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})
}
async function transaction<T>(write:boolean,run:(tx:IDBTransaction)=>Promise<T>){
 const db=await open()
 const tx=db.transaction(['index','data','settings'],write?'readwrite':'readonly')
 return new Promise<T>((resolve,reject)=>{
   let value:T
   tx.oncomplete=()=>resolve(value)
   tx.onabort=()=>reject(tx.error??Error('Draft transaction aborted'))
   run(tx).then(v=>{value=v},e=>{reject(e);try{tx.abort()}catch{}})
 })
}
export function identity(kind:Kind,path:string,name:string,version:string):Identity{
 return {kind,path,name,version,key:JSON.stringify([kind,path.replaceAll('/','\\').toLowerCase(),version])}
}
export const readDraft=(key:string)=>transaction(false,async tx=>{
 const row=await get<DraftInfo|undefined>(tx.objectStore('index').get(key))
 if(!row)return
 const body=await get<string>(tx.objectStore('data').get(key))
 if(!body)throw Error('Missing draft')
 return {...row,body}
})
const limit=(tx:IDBTransaction)=>get<number|undefined>(tx.objectStore('settings').get('limit')).then(n=>n??128)
const rows=(tx:IDBTransaction)=>get<DraftInfo[]>(tx.objectStore('index').getAll())
export const listDrafts=()=>transaction(false,async tx=>({limit:await limit(tx),rows:(await rows(tx)).sort((a,b)=>b.time-a.time)}))
export const setLimit=(n:number)=>transaction(true,async tx=>{
 if(![16,32,64,128,256,512,1024].includes(n))throw Error('Limit')
 tx.objectStore('settings').put(n,'limit')
})
export const removeDraft=(item:DraftInfo)=>write(item,'',item.revision)
async function write(item:Identity,body:string,expected?:string){
 const bytes=new TextEncoder().encode(body).length
 return transaction(true,async tx=>{
   const index=tx.objectStore('index'),data=tx.objectStore('data')
   const old=await get<DraftInfo|undefined>(index.get(item.key))
   if(old?.revision!==expected)throw Error('Conflict')
   if(!body){index.delete(item.key);data.delete(item.key);return undefined}
   const total=(await rows(tx)).reduce((s,r)=>s+r.bytes,0)
   if(bytes>(old?.bytes??0)&&total-(old?.bytes??0)+bytes>(await limit(tx))*1048576)throw Error('Quota')
   const {key,kind,name,path,version}=item
   const row:DraftInfo={key,kind,name,path,version,revision:crypto.randomUUID(),bytes,time:Date.now()}
   data.put(body,item.key);index.put(row,item.key)
   return row
 })
}

// Serialize edits from this document. The revision check also protects two
// simultaneous viewer windows opened on the same file.
export class DraftSlot{
 private last?:DraftInfo
 private previous=''
 private chain:Promise<void>=Promise.resolve()
 constructor(readonly item:Identity,seed?:Stored){
   if(seed){this.last=seed;this.previous=seed.body}
 }
 async load(){
   const saved=await readDraft(this.item.key)
   this.last=saved;this.previous=saved?.body??''
   return saved?.body
 }
 save(body:string){
   const task=this.chain.then(async()=>{
     if(body===this.previous)return
     this.last=await write(this.item,body,this.last?.revision)
     this.previous=body
   })
   this.chain=task.catch(()=>{})
   return task
 }
}
