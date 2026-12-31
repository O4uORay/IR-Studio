// DrawerShell owns the actual travel lifetime, including reduced motion,
// interrupted transitions and unmount. A sibling may request work earlier
// in the same React commit, so sample the gate on the next paint boundary.
export function createDrawerGate(schedule:(task:()=>void)=>()=>void){
  const active=new Set<symbol>()
  const jobs=new Set<()=>void>()
  let queued:(()=>void)|undefined
  function arm(){
    if(active.size || !jobs.size || queued)return
    queued=schedule(()=>{
      queued=undefined
      if(active.size)return
      const next=jobs.values().next().value
      if(next){
        jobs.delete(next)
        try{ next() }finally{ arm() }
      }
    })
  }
  return {
    begin(){
      const id=Symbol()
      active.add(id)
      queued?.()
      queued=undefined
      return ()=>{ if(active.delete(id))arm() }
    },
    after(task:()=>void){
      jobs.add(task)
      arm()
      return ()=>{
        jobs.delete(task)
        if(!jobs.size){ queued?.();queued=undefined }
      }
    }
  }
}

export const drawerGate=createDrawerGate(task=>{
  const frame=window.requestAnimationFrame(task)
  return ()=>window.cancelAnimationFrame(frame)
})
