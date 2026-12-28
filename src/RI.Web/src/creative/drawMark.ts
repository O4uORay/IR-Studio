import {areaBox,control,pointsInCanvas,scaledStroke,type Pt} from './marks.ts'
import type {CreativeLayer} from '../utils/creativeLayers.ts'
type Ctx=CanvasRenderingContext2D
function polygon(g:Ctx,ps:Pt[]){
 g.beginPath();g.moveTo(ps[0].x,ps[0].y)
 for(let i=1;i<ps.length;i++)g.lineTo(ps[i].x,ps[i].y)
 g.closePath()
}
function line(g:Ctx,a:Pt,b:Pt){g.beginPath();g.moveTo(a.x,a.y);g.lineTo(b.x,b.y);g.stroke()}
function tip(g:Ctx,a:Pt,b:Pt,length:number){
 const angle=Math.atan2(b.y-a.y,b.x-a.x),x=Math.cos(angle)*length,y=Math.sin(angle)*length
 polygon(g,[b,{x:b.x-x-.47*y,y:b.y-y+.47*x},{x:b.x-.75*x,y:b.y-.75*y},{x:b.x-x+.47*y,y:b.y-y-.47*x}]);g.fill()
}
function patchPixels(g:Ctx,src:HTMLCanvasElement,x:number,y:number,w:number,h:number,pixel:boolean,strength:number){
 // Sample adjacent pixels to avoid translucent seams that would
 // otherwise expose the original around a blurred region.
 const pad=pixel?0:Math.ceil(Math.max(1,strength/2)*3)
 const left=Math.max(0,Math.floor(x-pad)),top=Math.max(0,Math.floor(y-pad))
 const width=Math.min(src.width,Math.ceil(x+w+pad))-left,height=Math.min(src.height,Math.ceil(y+h+pad))-top
 if(width<=0||height<=0)return
 const tile=document.createElement('canvas')
 const factor=pixel?Math.max(3,strength):1
 tile.width=Math.max(1,Math.round(width/factor));tile.height=Math.max(1,Math.round(height/factor))
 try{
  tile.getContext('2d')!.drawImage(src,left,top,width,height,0,0,tile.width,tile.height)
  g.save()
  g.beginPath();g.rect(left,top,width,height);g.clip()
  if(pixel)g.imageSmoothingEnabled=false
  else g.filter='blur('+Math.max(1,strength/2)+'px)'
  g.drawImage(tile,left,top,width,height)
  g.restore()
 }finally{tile.width=tile.height=0}
}
// Draw from the already-composited layers below this one, including live text and image inserts.
export function drawMark(g:Ctx,layer:CreativeLayer,src:HTMLCanvasElement,w:number,h:number){
 const m=layer.mark!
 const scale=layer.scale??1,k=scale*w/1000,sw=scaledStroke(m,w,scale)
 const pts=pointsInCanvas(layer,w,h).map(p=>({x:p.x*w,y:p.y*h}))
 const a=pts[0],b=pts.at(-1)!
 if(!b)return
 const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)
 const area=areaBox(layer,w,h)
 g.save()
 try{
  g.strokeStyle=g.fillStyle=m.color;g.lineJoin=g.lineCap='round'
  if(area&&(m.type==='mosaic'||m.type==='blur'||m.type==='spot')){
    const {cx,cy,rx,ry,radians}=area
    g.beginPath()
    if(m.type==='spot')g.rect(0,0,w,h)
    g.save();g.translate(cx,cy);g.rotate(radians)
    if(m.type!=='spot')g.rect(-rx,-ry,2*rx,2*ry)
    else if(m.filled)g.roundRect(-rx,-ry,2*rx,2*ry,m.radius*k)
    else{g.moveTo(rx,0);g.ellipse(0,0,rx,ry,0,0,Math.PI*2)}
    g.restore()
    if(m.type==='spot'){g.fillStyle='rgba(8,12,24,.63)';g.fill('evenodd');return}
    g.clip()
    const sin=Math.abs(Math.sin(radians)),cos=Math.abs(Math.cos(radians))
    const bw=rx*cos+ry*sin,bh=ry*cos+rx*sin
    patchPixels(g,src,cx-bw,cy-bh,bw*2,bh*2,m.type==='mosaic',Math.min(250,m.power*5*k));return
  }
  if(m.type==='number'){
    const r=Math.max(.5,m.head*k)
    g.beginPath();g.arc(a.x,a.y,r,0,Math.PI*2);g.fill()
    g.lineWidth=Math.max(.6,2*k);g.strokeStyle='#ffffff';g.stroke()
    g.textBaseline='middle';g.textAlign='center';g.fillStyle='#fff'
    g.font='700 '+(r*(m.number>99?.78:1.06))+'px "Segoe UI",sans-serif'
    g.fillText(String(m.number),a.x,a.y);return
  }
  if(m.type==='lens'){
    const radius=Math.min(w,h)*.135*scale
    const diameter=radius*2/m.power
    const tile=document.createElement('canvas')
    tile.width=tile.height=Math.max(1,Math.min(2048,Math.ceil(diameter)))
    try{
      tile.getContext('2d')!.drawImage(src,a.x-diameter/2,a.y-diameter/2,diameter,diameter,0,0,tile.width,tile.height)
      g.lineWidth=sw;line(g,a,b)
      g.beginPath();g.arc(a.x,a.y,diameter/2,0,Math.PI*2);g.stroke()
      g.beginPath();g.arc(b.x,b.y,radius,0,Math.PI*2);g.save();g.clip()
      g.fillStyle='#fff';g.fill();g.drawImage(tile,b.x-radius,b.y-radius,radius*2,radius*2);g.restore();g.stroke()
    }finally{tile.width=tile.height=0}
    return
  }
  if(m.shadow){g.shadowColor='#0008';g.shadowBlur=5*k;g.shadowOffsetY=3*k}
  if(m.dashed||m.type==='arrow'&&m.arrow==='dash')g.setLineDash([sw*3,sw*2])
  const paint=(color:string,expand:number)=>{
    g.strokeStyle=g.fillStyle=color;g.lineWidth=sw+expand
    if(area&&(m.type==='rect'||m.type==='ellipse')){
      const {cx,cy,rx,ry,radians}=area
      g.save();g.translate(cx,cy);g.rotate(radians);g.beginPath()
      if(m.type==='ellipse')g.ellipse(0,0,rx,ry,0,0,Math.PI*2)
      else g.roundRect(-rx,-ry,2*rx,2*ry,m.radius*k)
      if(m.filled){g.fill();if(expand>0)g.stroke()}else g.stroke()
      g.restore()
    }else if(m.type==='ink'||m.type==='highlight'){
      g.beginPath();g.moveTo(a.x,a.y)
      for(let i=1;i<pts.length-1;i++)g.quadraticCurveTo(pts[i].x,pts[i].y,(pts[i].x+pts[i+1].x)/2,(pts[i].y+pts[i+1].y)/2)
      g.lineTo(b.x,b.y);g.stroke()
    }else if(m.type==='line'||len<1)line(g,a,b)
    else{
      const head=Math.min(len*.56,Math.max(sw*2,m.head*k)+expand)
      const nx=dx/len,ny=dy/len
      if(m.arrow==='taper'){
        const pt=(t:number,s:number)=>({x:a.x+t*nx-s*ny,y:a.y+t*ny+s*nx})
        const span=Math.min(head*.36,sw*.91+expand*.5)
        polygon(g,[a,pt(len-head,span),pt(len-head,head*.48),b,pt(len-head,-head*.48),pt(len-head,-span)])
        g.fill()
        if(expand){g.lineWidth=expand;g.stroke()}
      }else{
        const c=m.arrow==='curve'?control(a,b,m.bend):m.arrow==='elbow'?{x:b.x,y:a.y}:a
        const end=Math.atan2(b.y-c.y,b.x-c.x)
        const to={x:b.x-Math.cos(end)*head*.64,y:b.y-Math.sin(end)*head*.64}
        g.beginPath();g.moveTo(a.x,a.y)
        if(m.arrow==='curve')g.quadraticCurveTo(c.x,c.y,to.x,to.y)
        else{if(m.arrow==='elbow')g.lineTo(c.x,c.y);g.lineTo(to.x,to.y)}
        g.stroke();tip(g,c,b,head)
        if(m.arrow==='both')tip(g,b,a,head)
      }
    }
  }
  if(m.outline)paint('#ffffff',m.outline*k*2)
  paint(m.color,0)
 }finally{g.restore()}
}
