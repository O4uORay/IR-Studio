using System.Text.Json;
using RI.DesktopHost;

internal sealed partial class PhotoWallSmoke
{
    // Measure painted rectangles, independently of the placement algorithm.
    // A vertical gap requires both an upper and a lower card in the same
    // lane. Never count unmounted tails or whitespace past the last card.
    private const string GalleryGapProbe="""
        (()=>{
          const stage=()=>document.querySelector('.cs-masonry-stage');
          const scroll=()=>stage()?.closest('.cs-canvas-scroll');
          const cards=()=>[...stage().querySelectorAll('.cs-gallery-card[data-asset-card-id]')];
          const px=n=>Math.round(n*100)/100;
          let previous='';
          const move=ratio=>{
            const s=scroll();
            previous='';
            s.scrollTo({top:Math.round((s.scrollHeight-s.clientHeight)*ratio),behavior:'instant'});
          };
          function settled(){
            const grid=stage(),view=scroll();
            if(!view||grid.matches('.is-staggering,.is-scrolling,.is-dragging'))return false;
            const boxes=cards().map(el=>{
              const r=el.getBoundingClientRect();
              return [el.dataset.assetCardId,px(r.left),px(r.top),px(r.width),px(r.height)];
            });
            if(boxes.length<4||!grid.querySelector('img[data-thumb-ready]'))return false;
            const key=JSON.stringify([view.scrollTop,grid.clientWidth,boxes]);
            const stable=key===previous;
            previous=key;
            return stable;
          }
          function sample(){
            const view=scroll(),grid=stage().getBoundingClientRect(),clip=view.getBoundingClientRect();
            const top=Math.max(clip.top,0),end=Math.min(clip.bottom,innerHeight);
            const boxes=cards().map(el=>{
              const r=el.getBoundingClientRect();
              return {id:Number(el.dataset.assetCardId),col:Number(el.dataset.col),
                x:r.left,y:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height};
            });
            const unit=Math.min(...boxes.map(c=>c.w));
            for(const c of boxes)c.span=Math.max(1,Math.round(c.w/unit));
            const columns=Math.max(...boxes.map(c=>c.col+c.span));
            const seen=boxes.filter(c=>c.b>top&&c.y<end);
            const holes=[],overlaps=[],abnormal=[],vertical=[],horizontal=[];
            function pair(axis,a,b,gap,col){
              const size=px(gap);
              (axis==='y'?vertical:horizontal).push(size);
              // Allow only subpixel rounding around the documented 10–12 px spacing.
              const diff={axis,col,a:a.id,b:b.id,gap:size};
              if(axis==='y'&&size>12.8)holes.push(diff);
              else if(size<9.2||size>12.8)abnormal.push(diff);
            }
            for(let col=0;col<columns;col++){
              const lane=boxes.filter(c=>c.col<=col&&col<c.col+c.span).sort((a,b)=>a.y-b.y);
              for(let i=1;i<lane.length;i++){
                const a=lane[i-1],b=lane[i];
                if(b.y>=top&&a.b<=end)pair('y',a,b,b.y-a.b,col);
              }
            }
            for(let i=0;i<seen.length;i++)for(let j=i+1;j<seen.length;j++){
              const [a,b]=seen[i].x<seen[j].x?[seen[i],seen[j]]:[seen[j],seen[i]];
              const y=Math.min(a.b,b.b,end)-Math.max(a.y,b.y,top);
              if(y<.75)continue;
              const x=Math.min(a.r,b.r)-Math.max(a.x,b.x);
              if(x>.75)overlaps.push({a:a.id,b:b.id,x:px(x),y:px(y)});
              if(a.col+a.span===b.col)pair('x',a,b,b.x-a.r,a.col);
            }
            const range=vals=>vals.length?[Math.min(...vals),Math.max(...vals)]:[];
            return {width:px(grid.width),unit:px(unit),columns,rendered:boxes.length,
              scrollTop:view.scrollTop,scrollMax:view.scrollHeight-view.clientHeight,
              docked:view.classList.contains('inspector-docked'),visible:seen.length,
              wide:seen.filter(c=>c.span>=2).length,yPairs:vertical.length,xPairs:horizontal.length,
              yRange:range(vertical),xRange:range(horizontal),holes,overlaps,abnormal,
              visibleBoxes:seen.map(c=>[c.id,c.col,c.span,px(c.x-grid.x),px(c.y-grid.y),px(c.w),px(c.h)])};
          }
          function target(){
            for(const card of cards()){
              if(card.dataset.mediaKind!=='image')continue;
              const r=card.getBoundingClientRect(),x=Math.round(r.x+r.width*.5),y=Math.round(r.y+r.height*.5);
              const hit=document.elementFromPoint(x,y);
              if(y>100&&y<innerHeight-110&&card.contains(hit)&&!hit.closest('button,[data-card-control],[data-resize-handle]'))
                return {x,y,id:card.dataset.assetCardId};
            }
            return null;
          }
          window.GalleryGapProbe={move,settled,sample,target};
        })()
        """;

    private async Task VerifyGalleryGaps(MainWindow host)
    {
        if(!App.TestRunUsesIsolatedData||Count!=332)
            throw new InvalidOperationException("Expected an isolated 332-item gallery");
        await CareViewport(host,1440,900);
        Check((await Js("innerWidth===1440&&innerHeight===900")).GetBoolean(),"1440x900 gallery viewport");
        await Js(InstallProbe);
        await Js(GalleryGapProbe);
        var samples=0;
        var wide=0;
        var holes=0;
        var overlaps=0;
        var spacingErrors=0;
        var pairs=0;
        async Task<double> Inspect(string state,bool docked,string? screenshot=null)
        {
            await Pointer("mouseMoved",20,55);
            await Task.Delay(580);
            var positions=new HashSet<double>();
            double width=0;
            foreach(var ratio in new[]{0,.17,.42,.68,.94})
            {
                await Js("GalleryGapProbe.move("+JsonSerializer.Serialize(ratio)+")");
                await Task.Delay(210);
                await Until("GalleryGapProbe.settled()",state+" stable gallery");
                var result=await Js("GalleryGapProbe.sample()");
                Log("gallery-geometry",new{state,ratio,result});
                int Read(string key)=>result.GetProperty(key).GetInt32();
                int N(string key)=>result.GetProperty(key).GetArrayLength();
                positions.Add(result.GetProperty("scrollTop").GetDouble());
                width=result.GetProperty("width").GetDouble();
                samples++;
                wide+=Read("wide");
                holes+=N("holes");
                overlaps+=N("overlaps");
                spacingErrors+=N("abnormal");
                pairs+=Read("xPairs")+Read("yPairs");
                Check(result.GetProperty("docked").GetBoolean()==docked&&Read("visible")>=4&&
                    Read("xPairs")>0&&Read("yPairs")>0&&Read("columns")>=3,
                    state+" rendered grid at "+ratio);
                if(ratio==0&&screenshot!=null)await Shot(screenshot);
            }
            Check(positions.Count==5,state+" five distinct scroll positions");
            await Js("GalleryGapProbe.move(0)");
            await Task.Delay(240);
            await Until("GalleryGapProbe.settled()",state+" restored top");
            return width;
        }
        try
        {
            var initial=await Inspect("initial",false,"gallery-01-full");
            await Enter();
            await Back();
            var restored=await Inspect("after-wall",false);
            await Until("!!GalleryGapProbe.target()","visible selectable image");
            var point=await Js("GalleryGapProbe.target()");
            await Click(point.GetProperty("x").GetDouble(),point.GetProperty("y").GetDouble());
            await Until("!!document.querySelector('.cs-inspector.open')&&!!document.querySelector('.cs-gallery-card.selected')",
                "image selected and inspector open");
            if((await Js("!!document.querySelector('.cs-inspector.open.overlay')")).GetBoolean())
                await ClickControl(".cs-inspector.open .cs-inspector-head-actions button:nth-last-child(2)");
            await Until("!!document.querySelector('.cs-canvas-scroll.inspector-docked')","inspector docked");
            var inspector=await Inspect("inspector",true,"gallery-02-inspector");
            await ClickControl(".cs-inspector.open .cs-inspector-head-actions button:last-child");
            await Until("!document.querySelector('.cs-inspector.open,.cs-canvas-scroll.inspector-docked')","inspector closed");
            var closed=await Inspect("closed",false);
            var errors=await Js("WallProbe.errors");
            Log("gallery-summary",new{initial,restored,inspector,closed,samples,wide,pairs,holes,overlaps,spacingErrors,errors});
            Check(Math.Abs(initial-1176)<85&&Math.Abs(inspector-924)<85&&initial-inspector>150&&
                Math.Abs(initial-restored)<2&&Math.Abs(initial-closed)<2,"full, docked and restored gallery widths");
            Check(samples==20&&wide>0&&pairs>100,"two-column and regular cards were exercised");
            Check(holes==0&&overlaps==0&&spacingErrors==0,"no interior voids or collisions, adjacent gaps 10–12 px");
            Check(errors.ValueKind==JsonValueKind.Array&&errors.GetArrayLength()==0,"no page exceptions");
        }
        finally {await Js("delete window.GalleryGapProbe");}
    }
}
