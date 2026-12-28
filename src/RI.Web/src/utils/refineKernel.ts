/** Local refinement of the AI seed + manual mask. All inputs are immutable.
 *  The output alpha is mask coverage; rgb retains the source alpha channel.
 *  No global statistics: a 16 px overlap around each tile is sufficient.
 */
export type RefineMode = 'smart' | 'hair' | 'clean' | 'defringe'
export type RefineOptions = {
  mode:RefineMode
  strength:number
  scope:'edits'|'selection'|'all'
  protectKeep:boolean
  protectHide:boolean
  preserveSoft:boolean
}

const clamp=(v:number)=>Math.min(1,Math.max(0,v))

// Octile distance, in thirds of a pixel. Values beyond the active band
// saturate. Sweeps do not propagate coverage, brush labels or RGB values.
function spread(d:Uint8Array,w:number,h:number) {
  for(let y=0;y<h;y++){
    for(let x=0,i=y*w;x<w;x++,i++){
      if(d[i]===0)continue
      let n=d[i]
      if(x)n=Math.min(n,d[i-1]+3)
      if(y){
        n=Math.min(n,d[i-w]+3)
        if(x)n=Math.min(n,d[i-w-1]+4)
        if(x<w-1)n=Math.min(n,d[i-w+1]+4)
      }
      d[i]=n
    }
  }
  for(let y=h-1;y>=0;y--){
    for(let x=w-1,i=y*w+x;x>=0;x--,i--){
      if(d[i]===0)continue
      let n=d[i]
      if(x<w-1)n=Math.min(n,d[i+1]+3)
      if(y<h-1){
        n=Math.min(n,d[i+w]+3)
        if(x)n=Math.min(n,d[i+w-1]+4)
        if(x<w-1)n=Math.min(n,d[i+w+1]+4)
      }
      d[i]=n
    }
  }
}

// Concentric samples, preferentially using the interiors of the two regions.
// Near-edge-only means are easily biased by the very fringe to be repaired.
const offsets:number[]=[]
for(const r of [1,3,6,10]){
  const diag=Math.max(1,Math.round(r*.707))
  for(const sign of [-1,1]){
    const weight=r===10 ? .45 : r===1 ? .6 : 1
    offsets.push(sign*r,0,weight,0,sign*r,weight,sign*diag,diag,weight,sign*diag,-diag,weight)
    if(r>=6){
      const a=sign*Math.round(r*.92),b=Math.round(r*.38)
      offsets.push(a,b,weight,a,-b,weight,b,a,weight,-b,a,weight)
    }
  }
}

// Coarse samples are taken only from fully known, opaque source pixels
// that the AI placed outside the subject. The grid is shared by all tiles.
export type Backdrop={w:number;h:number;rgba:Uint8ClampedArray;x:number;y:number}
function backdropMatches(bg:Backdrop,x:number,y:number,r:number,g:number,b:number){
 const col=Math.floor((bg.x+x)/16),row=Math.floor((bg.y+y)/16)
 let hits=0
 for(let yy=Math.max(0,row-5);yy<=Math.min(bg.h-1,row+5);yy++){
  for(let xx=Math.max(0,col-5);xx<=Math.min(bg.w-1,col+5);xx++){
   const i=(yy*bg.w+xx)*4
   if(!bg.rgba[i+3])continue
   const dr=r-bg.rgba[i],dg=g-bg.rgba[i+1],db=b-bg.rgba[i+2]
   if(dr*dr+dg*dg+db*db<96&&++hits>=6)return true
  }
 }
 return false
}

export function refineEdges(
  width:number,height:number,rgba:Uint8ClampedArray,alpha:Uint8ClampedArray,
  marks:Uint8ClampedArray,selection:Uint8ClampedArray|undefined,options:RefineOptions,backdrop?:Backdrop
):{alpha:Uint8ClampedArray;rgb:Uint8ClampedArray;changed:number}{
  const n=width*height
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||
    rgba.length!==4*n||alpha.length!==n||marks.length!==n||(selection&&selection.length!==n))
    throw Error('边缘精修尺寸不一致，请重新打开图片')
  const {mode,scope,protectKeep,protectHide,preserveSoft}=options
  if(!['edits','selection','all'].includes(scope)||!['smart','hair','clean','defringe'].includes(mode)||
    !Number.isFinite(options.strength))throw Error('边缘精修参数无效')
  const result={alpha:alpha.slice(),rgb:rgba.slice(),changed:0}
  const strength=clamp(options.strength/100)
  if(!strength||(scope==='selection'&&!selection))return result

  const edits=scope==='edits'?new Uint8Array(n).fill(45):undefined
  const edge=new Uint8Array(n).fill(24)
  let hasEdge=false,hasMark=false
  for(let i=0;i<n;i++){
    if(edits&&marks[i]){edits[i]=0;hasMark=true}
    const a=alpha[i]
    // Include soft transitions and hard binary silhouettes. Ignore small
    // fluctuations in the nearly constant interior of a predicted mask.
    if(i%width&&Math.abs(a-alpha[i-1])>5){edge[i]=edge[i-1]=0;hasEdge=true}
    if(i>=width&&Math.abs(a-alpha[i-width])>5){edge[i]=edge[i-width]=0;hasEdge=true}
  }
  if(!hasEdge||(edits&&!hasMark))return result
  spread(edge,width,height)
  if(edits)spread(edits,width,height)

  const hair=mode==='hair',clean=mode==='clean',fringe=mode==='defringe'
  const reach=hair?21:fringe?9:15
  for(let y=0;y<height;y++)for(let x=0,i=y*width;x<width;x++,i++){
    const d=edge[i],k=i*4,a=alpha[i]
    if(d>=reach||!rgba[k+3]||((clean||fringe)&&!a))continue
    if(scope==='selection'&&!selection![i])continue
    const mark=marks[i]
    if((mark===1&&protectKeep)||(mark===2&&protectHide))continue
    let amount=strength*clamp((reach-d)/9)
    if(edits)amount*=clamp((45-edits[i])/21)
    if(!amount)continue
    if((mark===3&&protectKeep)||(mark===4&&protectHide))amount*=.25

    let fr=0,fg=0,fb=0,fw=0,br=0,bg=0,bb=0,bw=0
    for(let t=0;t<offsets.length;t+=3){
      const u=x+offsets[t],v=y+offsets[t+1]
      if(u<0||u>=width||v<0||v>=height)continue
      const j=v*width+u,q=j*4,b=alpha[j]
      if((b>55&&b<200)||rgba[q+3]<96)continue
      // Max 10 px sample offset + 4 px reliability radius + 1 px edge test.
      const depth=Math.min(12,edge[j])/12
      const w=offsets[t+2]*(.045+depth*depth)*(b>127?(b-199)/56:(56-b)/56)
      if(b>=200){
        fr+=rgba[q]*w;fg+=rgba[q+1]*w;fb+=rgba[q+2]*w;fw+=w
      }else{
        br+=rgba[q]*w;bg+=rgba[q+1]*w;bb+=rgba[q+2]*w;bw+=w
      }
    }
    // Several wisps can lie inside one broad uncertain blob. Look for a
    // confident backdrop match next to fine contrasting detail. Avoid source
    // transparency, hard interiors, and unsupported low-contrast fabrics.
    if(hair&&backdrop&&a>0&&a<246&&rgba[k+3]===255&&
       backdropMatches(backdrop,x,y,rgba[k],rgba[k+1],rgba[k+2])){
      let distinct=0
      for(let t=0;t<offsets.length&&distinct<2;t+=3){
       const u=x+offsets[t],v=y+offsets[t+1]
       if(u<0||u>=width||v<0||v>=height)continue
       const q=(v*width+u)*4
       if(rgba[q+3]===255&&Math.abs(rgba[k]-rgba[q])+Math.abs(rgba[k+1]-rgba[q+1])+Math.abs(rgba[k+2]-rgba[q+2])>160)distinct++
      }
      if(distinct>=2){
       result.alpha[i]=a*(1-Math.min(preserveSoft ? .88 : 1,amount*1.55))
       if(result.alpha[i]!==a)result.changed++
       continue
      }
    }
    if(!bw)continue
    br/=bw;bg/=bw;bb/=bw
    const red=rgba[k]-br,green=rgba[k+1]-bg,blue=rgba[k+2]-bb
    if(!fw){
      // A stray isolated dot is removed only if its colour agrees with its
      // surrounding background. Preserve stand-alone high-contrast details.
      if(clean&&bw>3&&red*red+green*green+blue*blue<360&&(!preserveSoft||a>=230))
        result.alpha[i]=a*(1-amount)
    }else{
      fr/=fw;fg/=fw;fb/=fw
      const dr=fr-br,dg=fg-bg,db=fb-bb
      const contrast=dr*dr+dg*dg+db*db
      if(contrast<144)continue
      // Project each original pixel onto its local foreground/background
      // colour line. Suppress corrections on textured or unsupported colours.
      const coverage=clamp((red*dr+green*dg+blue*db)/contrast)
      const er=red-coverage*dr,eg=green-coverage*dg,eb=blue-coverage*db
      const error=er*er+eg*eg+eb*eb
      const fit=1/(1+error/(480+contrast*.025))
      const confidence=fit*clamp((contrast-144)/2000)*clamp(Math.min(fw,bw)/.65)
      amount*=confidence
      if(!fringe){
        let delta=255*coverage-a
        if(clean)delta=Math.min(0,delta)
        if(hair&&delta<0)delta*=.48
        if(!hair&&delta>0)delta*=.87
        // A translucent fabric edge is evidence in its own right. Do not
        // threshold it even when the local colour fit appears confident.
        if(preserveSoft&&a>12&&a<243){
          // A nearly pure foreground/background measurement is stronger
          // evidence than an intermediate mix, unless the source is translucent.
          const endpoint=clamp((Math.abs(coverage-.5)-.35)/.15)
          delta*=.32+.34*endpoint*rgba[k+3]/255
        }
        result.alpha[i]=a+delta*amount
      }
      // Remove the estimated background contribution in straight colour
      // space. Limit the gain near zero coverage and avoid changing alpha
      // in the dedicated decontamination mode.
      if(a>0&&coverage<.995&&!clean){
        const spill=(1-coverage)*amount*(fringe ? 1 : hair ? .72 : .58)
        const edgeWeight=a>=245?clamp((6-d)/6):1
        const correction=spill*edgeWeight
        result.rgb[k]=rgba[k]+dr*correction
        result.rgb[k+1]=rgba[k+1]+dg*correction
        result.rgb[k+2]=rgba[k+2]+db*correction
      }
    }
    if(result.alpha[i]!==a||result.rgb[k]!==rgba[k]||result.rgb[k+1]!==rgba[k+1]||
      result.rgb[k+2]!==rgba[k+2])result.changed++
  }
  return result
}

