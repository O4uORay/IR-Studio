// The lower left tip is the cut point. Leave room on both sides for snapping
// without changing the SVG each time the pointer moves within a frame.
const tipX=8,tipY=26
function blade(width:number,tip:number){
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="32" viewBox="0 0 ${width} 32">
    <g transform="translate(${tip+.5} ${tipY+.5}) rotate(-37)" stroke="#10141a" stroke-linejoin="round">
      <path fill="#fff" stroke-width="1.65" d="M0 0v-3h2v-5H0v-4h23v4h-2v5h2v3Z"/>
      <path fill="#afc2d4" stroke="none" d="M1-11h21v1.6H1zM1-2.3h21v1.4H1z"/>
      <path fill="none" stroke-width="1.65" stroke-linecap="round" d="M5.5-6h12"/>
      <path fill="#10141a" stroke="none" d="m8.9-6 2.6-2.6L14.1-6l-2.6 2.6Z"/>
    </g>
  </svg>`
  return 'url("data:image/svg+xml,'+encodeURIComponent(svg)+'")'
}
const compact=blade(32,tipX)
// At extreme zoom a frame can span well over 32 pixels. Use the same
// drawing on a padded surface so the native hotspot can travel farther.
const padded=blade(120,60)

export function razorCursor(x:number|undefined,preview:number|undefined,px:number,secondsAt:(x:number)=>number){
  if(x===undefined)return
  if(preview===undefined)return {cursor:'not-allowed'}
  const delta=Math.round((secondsAt(x)-preview)*px)
  const small=tipX+delta>=0&&tipX+delta<32
  const hotspot=small?tipX+delta:Math.min(119,Math.max(0,60+delta))
  return {cursor:`${small?compact:padded} ${hotspot} ${tipY}, default`}
}
