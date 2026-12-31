// Only correct automatic navigation. Wheel and scrollbar movements remain free.
export function sidebarReveal(top:number, height:number, targetTop:number, targetBottom:number, firstBottom:number) {
  if(height<=0)return top
  if(targetTop>=top&&targetBottom<=top+height){
    // Enlarging the view may leave a half-hidden first action after a previous resize.
    return top>0&&top<=firstBottom&&targetBottom<=height?0:top
  }
  const next=Math.max(0,targetBottom>top+height?targetBottom-height:targetTop)
  return next>0&&next<firstBottom&&firstBottom<=targetTop?Math.ceil(firstBottom):Math.floor(next)
}
