using RI.DesktopHost;

// IR_GALLERY_MOTION_QA=1 with the isolated --photowall fixture. No desktop input.
internal sealed partial class PhotoWallSmoke
{
    private async Task VerifyGalleryMotion()
    {
        await Until("document.querySelectorAll('.cs-gallery-card img').length > 5","gallery images");
        await Task.Delay(1100);
        var point = await Js("""
          (() => {
            const sc=document.querySelector('.cs-canvas-scroll'), stage=sc.querySelector('.cs-masonry-stage');
            const card=Array.from(stage.querySelectorAll('.cs-gallery-card[data-media-kind="image"]')).find(e=>{
              const r=e.getBoundingClientRect()
              return r.left>280 && r.right<innerWidth-240 && r.top>110 && r.bottom<innerHeight-60
            })
            if(!card)return null
            const r=card.getBoundingClientRect()
            const before=stage.style.height
            const result=window.motionProbe={before,frames:0}
            document.addEventListener('pointerdown',()=>{
              const start=performance.now()
              function tick(){
                const t=Math.round(performance.now()-start)
                result.frames++
                if(document.querySelector('.cs-inspector.open'))result.open??=t
                if(stage.style.height!==before)result.layout??=t
                if(t<700)requestAnimationFrame(tick)
              }
              requestAnimationFrame(tick)
            },{once:true,capture:true})
            return [r.left+r.width*0.5,r.top+r.height*0.5]
          })()
          """);
        await Click(point[0].GetDouble(),point[1].GetDouble());
        await Until("document.querySelector('.cs-inspector.open')!==null && Number.isFinite(motionProbe.layout)","docked workbench");
        await Task.Delay(800);
        var result=await Js("motionProbe");
        Log("dock-motion",result);
        Check(Math.Abs(result.GetProperty("open").GetInt32()-result.GetProperty("layout").GetInt32())<=17,"first dock and gallery start together");
        await Shot("first-dock");
        var position=await Js("""
          (() => {
            const s=document.querySelector('.cs-canvas-scroll'), r=s.getBoundingClientRect()
            window.wheelProbe={top:s.scrollTop,events:0,steps:[],frames:[]}
            s.addEventListener('wheel',()=>wheelProbe.events++,{passive:true})
            let last=s.scrollTop,t=performance.now()
            s.addEventListener('scroll',()=>{const now=performance.now();wheelProbe.steps.push(s.scrollTop-last);wheelProbe.frames.push(Math.round(now-t));t=now;last=s.scrollTop},{passive:true})
            return [Math.round(innerWidth/2),Math.round(innerHeight/2)]
          })()
          """);
        int x=position[0].GetInt32(), y=position[1].GetInt32();
        await Pointer("mouseMoved",x,y);
        await Task.Delay(380);
        for(int i=0;i<8;i++){
            await Protocol("Input.dispatchMouseEvent",new{type="mouseWheel",x,y,deltaX=0,deltaY=120});
            await Task.Delay(65);
        }
        await Task.Delay(750);
        var sample=await Js("({...wheelProbe,end:document.querySelector('.cs-canvas-scroll').scrollTop})");
        Log("gallery-wheel",sample);
        int ticks=sample.GetProperty("events").GetInt32();
        var distance=sample.GetProperty("end").GetDouble()-sample.GetProperty("top").GetDouble();
        Check(ticks>0 && Math.Abs(distance-1008)<3,"full wheel travel");
        await Shot("after-wheel");
        if (Environment.GetEnvironmentVariable("IR_COMFY_QA_FIXTURES") is not null)
        {
            await Js("document.querySelector('.cs-canvas-scroll').scrollTop=0");
            await Task.Delay(500);
            foreach (var (name,kind) in new[]{("wall-00002.mp4","video"),("wall-00003.flac","audio"),("wall-00001.jpg","ordinary")})
            {
                string card=$".cs-gallery-card[data-asset-path$='{name}']";
                await Until($"!!document.querySelector(\"{card}\")","mounted "+name);
                var pt=await Js($"(()=>{{const r=document.querySelector(\"{card}\").getBoundingClientRect();return [r.left+r.width*.22,r.top+r.height*.44]}})()");
                await Click(pt[0].GetDouble(),pt[1].GetDouble());
                await Until($"!!document.querySelector(\"{card}.selected\")","selected "+name);
                await Task.Delay(350);
                const string metadata="document.querySelector('.cs-inspector.open .cs-comfy-group')";
                if(kind!="ordinary")
                {
                    await Until(metadata+"?.innerText.includes('789')===true","embedded "+kind);
                    await Js(metadata+"?.scrollIntoView({block:'center'})");
                    await Task.Delay(230);
                    await Shot("comfy-"+kind);
                }
                else Check((await Js("!document.querySelector('.cs-inspector.open .cs-comfy-card,.cs-inspector.open .cs-comfy-group')")).GetBoolean(),
                    "ordinary media has no ComfyUI section");
            }
        }
    }
}
