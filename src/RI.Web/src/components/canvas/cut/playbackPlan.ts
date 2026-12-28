import type {Clip,Sequence} from './types.ts'

// A plain split keeps one uninterrupted decoder clock. A splice to a different
// source position needs an independent buffer, even when the URL is identical.
export function runsTogether(left:Clip,right:Clip){
  return left.track===right.track&&left.mediaId===right.mediaId&&
    Math.abs(left.start+left.duration-right.start)<1e-6&&
    Math.abs(left.offset+left.duration*left.speed-right.offset)<1e-5
}

export function playbackPlan(seq:Sequence){
  const decks=new Map<string,number>()
  const starts:Clip[][]=seq.tracks.map(()=>[])
  for(let track=0;track<starts.length;track++){
    const clips=seq.clips.filter(c=>c.track===track&&c.mediaId&&(c.kind==='video'||c.kind==='audio'))
      .sort((a,b)=>a.start-b.start)
    let bank=0
    for(const [i,c] of clips.entries()){
      if(!i||!runsTogether(clips[i-1],c)){
        if(i)bank=1-bank
        starts[track].push(c)
      }
      decks.set(c.id,bank)
    }
  }
  return {
    bank:(clip:Clip)=>decks.get(clip.id)??0,
    upcoming(time:number,lead=2.5){
      const next:Clip[]=[]
      for(const row of starts){
        let lo=0,hi=row.length
        while(lo<hi){
          const mid=(lo+hi)>>>1
          if(row[mid].start<=time+1e-7)lo=mid+1
          else hi=mid
        }
        if(lo<row.length&&row[lo].start<=time+lead)next.push(row[lo])
      }
      return next
    }
  }
}

// Forward playback follows the media clock. No elapsed wall time is added
// during a pending seek. Empty space, shapes and reverse use the RAF clock.
export function clockStep(at:number,elapsed:number,rate:number,source:number|null|undefined){
  if(rate<=0||source===undefined)return at+Math.max(0,elapsed)*rate
  return source===null?at:Math.max(at,source)
}


// A native decoder presents frames whose start is at or before its clock.
// Rounding up asks the canvas for the following frame before it is available.
export function playbackFrame(time:number,fps:number,forward:boolean){
  return (forward?Math.floor(time*fps+1e-5):Math.round(time*fps))/fps
}
