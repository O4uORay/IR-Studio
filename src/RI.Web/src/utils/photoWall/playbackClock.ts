// Only the live card, active lightbox and dock listen to time changes.
// Discrete play/pause or asset changes still go through React.
export function createPlaybackClock() {
  let seconds=0
  const listeners=new Set<()=>void>()
  return {
    get:()=>seconds,
    subscribe(callback:()=>void) {
      listeners.add(callback)
      return ()=>{listeners.delete(callback)}
    },
    set(next:number) {
      if(!Number.isFinite(next)||seconds===next)return
      seconds=next
      for(const fn of listeners)fn()
    }
  }
}
