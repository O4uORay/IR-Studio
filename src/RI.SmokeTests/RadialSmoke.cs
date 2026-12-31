using System.Text.Json;
using RI.DesktopHost;

internal sealed partial class PhotoWallSmoke
{
    // Probe only the isolated WebView. Never let an unexpected legacy middle click
    // launch the user's default photo application, even when an assertion fails.
    private const string InstallRadialProbe = """
        (() => {
          const web = window.chrome.webview, post = web.postMessage;
          const qa = window.RadialQA = {legacy:0, favorites:0};
          const guarded = function(msg) {
            if (msg?.method === 'openAssetDefault') { qa.legacy++; throw Error('QA blocked external launch') }
            if (msg?.method === 'toggleFavorite') qa.favorites++;
            return post.call(web, msg);
          };
          web.postMessage = guarded;
          if (web.postMessage !== guarded) return false;
          qa.restore = () => { web.postMessage = post; delete window.RadialQA };
          qa.point = kind => {
            const stage = document.querySelector('.cs-masonry-stage');
            if (!stage) return null;
            const rect = stage.getBoundingClientRect(), candidates = [];
            if (kind === 'blank') {
              for (let y=innerHeight/2; y<innerHeight-32; y+=7) {
                for (let x=innerWidth/2; x<innerWidth-30; x+=3) {
                  if (document.elementFromPoint(x,y) === stage) return {x,y};
                }
              }
              return null;
            }
            for (const card of stage.querySelectorAll('.cs-gallery-card[data-media-kind="image"]')) {
              const box = card.getBoundingClientRect();
              for (const x of [box.x + box.width/2, box.right-30]) {
                for (const y of [box.y + box.height/2, box.y+24]) {
                  if (x<rect.left+10 || x>innerWidth-20 || y<79 || y>innerHeight-28) continue;
                  const hit = document.elementFromPoint(x,y);
                  if (!hit || hit.closest('button,[data-resize-handle]') || !card.contains(hit)) continue;
                  if (kind === 'edge' && !(x>innerWidth-162 && y<163)) continue;
                  const score = kind === 'edge' ? y+innerWidth-x : Math.hypot(x-innerWidth/2,y-innerHeight/2);
                  candidates.push({x,y,score,id:card.dataset.assetCardId});
                }
              }
            }
            return candidates.sort((a,b) => a.score-b.score)[0] || null;
          };
          // The clipped button is the control. Its icon and label may be
          // deliberately pointer-transparent, and its box center is Cancel.
          qa.hit = (item,x,y) => document.elementFromPoint(x,y)?.closest('[data-radial-action]') === item;
          qa.label = action => {
            const item = document.querySelector('[data-radial-action='+action+']');
            const r = item.querySelector('.ir-wheel-item > span').getBoundingClientRect();
            const x=r.x+r.width/2, y=r.y+r.height/2;
            return !item.disabled && qa.hit(item,x,y) ? [x,y] : null;
          };
          qa.ring = () => {
            const root = document.querySelector('[data-radial]');
            if (!root) return null;
            const box = root.getBoundingClientRect(), cx=box.x+box.width/2, cy=box.y+box.height/2;
            const items = [...root.querySelectorAll('[data-radial-action]')];
            const probes = items.map((item,i) => {
              const label = item.querySelector('.ir-wheel-item > span'), r = label.getBoundingClientRect();
              const icon = item.querySelector('svg').getBoundingClientRect();
              const text = [r.left+1,r.right-1].every(x=>[r.top+1,r.bottom-1].every(y=>qa.hit(item,x,y))) &&
                label.scrollWidth <= label.clientWidth + 1 && !!qa.label(item.dataset.radialAction);
              let zones = 0;
              for(const distance of [58,104,151]) for(const bias of [-25,0,25]) {
                const theta = (i*60+bias) * Math.PI/180;
                if(qa.hit(item,cx+Math.sin(theta)*distance,cy-Math.cos(theta)*distance)) zones++;
              }
              return {action:item.dataset.radialAction,text,icon:qa.hit(item,icon.x+icon.width/2,icon.y+icon.height/2),zones};
            });
            return {x:box.x,y:box.y,right:innerWidth-box.right,bottom:innerHeight-box.bottom,probes,
              actions:items.map(el=>el.dataset.radialAction).join(','),hit:probes.every(p=>p.text&&p.icon&&p.zones===9)};
          };
          return true;
        })()
        """;

    private async Task VerifyRadial(MainWindow host)
    {
        if (!(await Js(InstallRadialProbe)).GetBoolean())
            throw new InvalidOperationException("Could not isolate the default file handler");
        const string gone = "!document.querySelector('[data-radial]')";
        async Task<(double X,double Y,string Id)> Point(string kind)
        {
            var query = "RadialQA.point('"+kind+"')";
            await Until("!!"+query,"gallery target "+kind,5000);
            var p = await Js(query);
            Log("radial hit "+kind,p);
            return (p.GetProperty("x").GetDouble(),p.GetProperty("y").GetDouble(),
                p.TryGetProperty("id",out var id)?id.GetString()!:"");
        }
        async Task Tap(double x, double y)
        {
            await Pointer("mouseMoved",x,y);
            await Pointer("mousePressed",x,y,"middle",4,1);
            await Pointer("mouseReleased",x,y,"middle",0,1);
        }
        async Task Inspect(string name, bool asset, bool edge=false)
        {
            var kind = asset?"asset":"blank";
            await Until("document.querySelector('[data-radial]')?.dataset.radial === '"+kind+"'","radial visible "+name);
            await Task.Delay(200);
            var ring = await Js("RadialQA.ring()");
            Log(name,ring);
            Check(ring.GetProperty("actions").GetString()==(asset?"favorite,album,prism,similar,locate,viewer":"add,wall,dedupe,note,snap,settings")
                &&ring.GetProperty("hit").GetBoolean(),"six sector hit targets "+name);
            Check(new[]{"x","y","right","bottom"}.All(key=>ring.GetProperty(key).GetDouble()>=9)
                &&(!edge||(ring.GetProperty("right").GetDouble()<=11&&ring.GetProperty("y").GetDouble()<=11)),
                "radial clamped "+name);
            await Shot(name);
        }
        var edge = await Point("edge");
        var idle = await Listeners("window");
        await Tap(edge.X,edge.Y);
        await Inspect("radial-01-corner",true,true);
        await VerifyToolLanguages("radial",code=>Inspect("radial-corner-"+code,true,true));
        await Key("Escape");
        await Until(gone,"radial escape");
        await Task.Delay(90);
        var closed = await Listeners("window");
        Log("radial closed listeners",new {idle,closed});
        Check(closed<=idle,"no lasting wheel listeners");

        var card = await Point("card");
        await Tap(card.X,card.Y);
        await ClickControl("[data-radial-center]");
        await Until(gone,"radial center cancels");
        Check((await Js("RadialQA.favorites===0")).GetBoolean(),"no accidental release on tap or cancel");

        var favorite = "document.querySelector('.cs-gallery-card[data-asset-card-id=\""+card.Id+"\"] .cs-card-fav')?.getAttribute('aria-pressed')";
        var before = (await Js(favorite)).GetString();
        await Pointer("mouseMoved",card.X,card.Y);
        await Pointer("mousePressed",card.X,card.Y,"middle",4,1);
        for (int i=1;i<=6;i++) await Pointer("mouseMoved",card.X,card.Y-18*i,"none",4);
        await Until("!!document.querySelector('[data-radial-action=favorite][data-armed]')","upward flick armed");
        await Task.Delay(150);
        await Shot("radial-02-flick");
        await Pointer("mouseReleased",card.X,card.Y-108,"middle",0,1);
        await Until(gone+" && "+favorite+" === '"+(before=="true"?"false":"true")+"'","favorite changed by real flick");
        Check((await Js("RadialQA.favorites === 1 && RadialQA.legacy === 0")).GetBoolean(),"one toggle and no external open");

        var blank = await Point("blank");
        await Tap(blank.X,blank.Y);
        await Inspect("radial-03-blank",false);
        await VerifyToolLanguages("radial",code=>Inspect("radial-blank-"+code,false));
        var settings = await Js("RadialQA.label('settings')");
        if(settings.ValueKind!=JsonValueKind.Array) throw new InvalidOperationException("Settings sector does not own its label point");
        await Click(settings[0].GetDouble(),settings[1].GetDouble());
        await Until(gone+" && !!document.querySelector('.cs-settings-nav')","blank wheel opens preferences");
        await Task.Delay(300);
        await ClickControl(".cs-settings-nav button:has(.lucide-keyboard)");
        await Until("!!document.querySelector('[data-shortcut-group]')","shortcut panel");
        await ClickControl(".es-category button:nth-child(2)");
        await Until("!!document.querySelector('[data-radial-mode]')","wheel controls");
        await Task.Delay(180);
        await Shot("radial-04-settings");
        await ClickControl("[data-radial-enable]");
        await Until("document.querySelector('[data-radial-mode]').disabled","wheel off");
        await ClickControl("[data-radial-enable]");
        await Js("(()=>{const el=document.querySelector('[data-radial-mode]');el.value='click';el.dispatchEvent(new Event('change',{bubbles:true}))})()");
        await ClickControl("[data-hotkey-action=radial] .cs-hotkey-recorder");
        await Until("!!document.querySelector('[data-hotkey-recorder]')","recording custom wheel trigger");
        await Key("r");
        Check(await WaitSetting("hotkeysV1", value =>
            value.TryGetProperty("radial",out var r) && r.GetProperty("mode").GetString()=="click" && r.GetProperty("enabled").GetBoolean()
            && value.GetProperty("bindings").TryGetProperty("radial",out var chord) && chord.GetString()=="KeyR"),
            "shortcut plus mode persisted through host");
        await Key("Escape");
        await Until("!document.querySelector('.cs-settings-nav')","settings dismissed");
        await Task.Delay(360);
        card = await Point("card");
        await Click(card.X,card.Y);
        await Until("!!document.querySelector('.cs-gallery-card.selected')","selected gallery card");
        await Task.Delay(500);
        blank = await Point("blank");
        await Pointer("mouseMoved",blank.X,blank.Y);
        await Key("r");
        await Inspect("radial-05-key-selection",true);
        await Key("Escape");
        await Until(gone,"close keyboard wheel");
        Check((await Js("RadialQA.favorites===1 && RadialQA.legacy===0")).GetBoolean(),"no unintended secondary command");
        await Js("RadialQA.restore()");
    }
}
