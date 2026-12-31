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

// A normal 60 Hz frame is ~17 ms. If a whole 50 ms slice is missed during
// the first reveal, the panel is more useful at its destination than stuck
// halfway. Only the shell's transform transition may be fast-forwarded.
export function guardFirstReveal(now:()=>number, schedule:(tick:()=>void)=>()=>void, finish:()=>boolean) {
  let previous=now()
  let cancel=()=>{}
  let live=true
  function tick(){
    if(!live)return
    const current=now()
    const missed=current-previous>=50
    previous=current
    if(missed && finish())return
    cancel=schedule(tick)
  }
  cancel=schedule(tick)
  return ()=>{live=false;cancel()}
}
