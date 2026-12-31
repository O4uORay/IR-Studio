using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal sealed partial class PhotoWallSmoke
{
    private sealed record ReviewFile(string Path,string Digest,bool Hidden);

    private static Dictionary<long,ReviewFile> ReviewFiles()
    {
        if(!App.TestRunUsesIsolatedData||!ReviewQa)
            throw new InvalidOperationException("Isolated review QA is required");
        var root=TestWorkspacePaths.ValidateSeededDataDirectory(DatabaseFactory.DataDirectory);
        using var db=DatabaseFactory.Open();
        using var cmd=db.CreateCommand();
        cmd.CommandText="SELECT id,path,hidden FROM images";
        using var rows=cmd.ExecuteReader();
        var files=new Dictionary<long,ReviewFile>();
        while(rows.Read())
        {
            string path=TestWorkspacePaths.ValidatePath(root,rows.GetString(1));
            using var source=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
            files.Add(rows.GetInt64(0),new(path,Convert.ToHexString(SHA256.HashData(source)),rows.GetInt32(2)!=0));
        }
        return files;
    }

    private const string ReviewProbe="""
        (()=>{
          const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
          const menu=()=>all('.cs-menu-item').find(b=>b.textContent.includes('智能去重'));
          const group=()=>q('[data-dd-group][aria-current=true]')?.dataset.ddGroup;
          const members=()=>all('[data-dd-member]').map(e=>Number(e.dataset.ddMember));
          const pair=()=>all('figure[data-dd-asset]').map(el=>{
            const img=[...el.querySelectorAll('img')].filter(x=>x.complete&&x.naturalWidth>0).at(-1);
            const url=img?.currentSrc?new URL(img.currentSrc):null;
            const rect=img?.getBoundingClientRect();
            return {id:Number(el.dataset.ddAsset),thumb:url?.searchParams.has('thumb'),
              native:url?.origin==='https://ir-media.local'&&url.pathname==='/asset',
              natural:img?.naturalWidth,width:rect?.width??0,height:rect?.height??0};
          });
          const state=()=>({group:group(),groups:all('[data-dd-group]').map(e=>e.dataset.ddGroup),
            tab:q('[data-dd-tab][aria-pressed=true]')?.dataset.ddTab,members:members(),pair:pair(),
            original:q('[data-dd-original]')?.getAttribute('aria-pressed'),
            summary:!!q('[data-dd-submit]'),errors});
          function ready(tab){
            const s=state();
            return s.tab===tab&&!!s.group&&s.pair.length===2&&s.pair[0].id!==s.pair[1].id&&
              s.pair.every(p=>(s.members.length===0||s.members.includes(p.id))&&p.width>30&&p.height>30&&p.native);
          }
          function hit(selector){
            const el=selector==='menu'?menu():q(selector);
            if(!el||el.matches(':disabled,[aria-disabled=true]'))return null;
            el.scrollIntoView({behavior:'instant',block:'nearest',inline:'nearest'});
            const r=el.getBoundingClientRect();
            for(const fx of [.5,.3,.7]){
              const x=Math.round(r.left+fx*r.width),y=Math.round(r.top+r.height*.5);
              if(el.contains(document.elementFromPoint(x,y)))return {x,y};
            }
            return null;
          }
          const errors=[],error=e=>errors.push(String(e.message||e.reason||'error').slice(0,180));
          addEventListener('error',error);addEventListener('unhandledrejection',error);
          window.ReviewProbe={hit,group,members,state,ready,pair,errors,
            detach(){removeEventListener('error',error);removeEventListener('unhandledrejection',error);delete window.ReviewProbe}};
        })()
        """;

    private async Task VerifyReview(MainWindow host)
    {
        var before=await Task.Run(ReviewFiles);
        // ReviewSeed uses its own collection instead of the generic wall assets.
        if(before.Count<15||before.Values.Any(file=>file.Hidden)||
            before.Values.GroupBy(file=>file.Digest).Count(g=>g.Count()>1)<5)
            throw new InvalidDataException("Expected the fresh visible synthetic gallery");
        await CareViewport(host,1440,900);
        await Js(ReviewProbe);
        var calls=new List<string>();
        long[] requested=[],submitted=[];
        bool confirmed=false;
        void ObserveReview(object? sender,CoreWebView2WebMessageReceivedEventArgs e)
        {
            using var json=JsonDocument.Parse(e.WebMessageAsJson);
            var packet=json.RootElement;
            if(packet.ValueKind!=JsonValueKind.Object||!packet.TryGetProperty("method",out var method)||
                method.ValueKind!=JsonValueKind.String||method.GetString() is not {} name||
                !name.StartsWith("dedupe",StringComparison.Ordinal)||name=="dedupeProgress")return;
            calls.Add(name);
            if(name is not ("dedupeReview" or "dedupeTrash"))return;
            var args=packet.GetProperty("args");
            var ids=args.GetProperty("ids").EnumerateArray().Select(item=>item.GetInt64()).Order().ToArray();
            if(name=="dedupeReview")requested=ids;
            else {
                submitted=ids;
                confirmed=args.TryGetProperty("confirmed",out var value)&&value.ValueKind==JsonValueKind.True&&
                    args.TryGetProperty("ticket",out var ticket)&&!string.IsNullOrEmpty(ticket.GetString());
            }
        }
        async Task Hit(string selector)
        {
            var js="ReviewProbe.hit("+JsonSerializer.Serialize(selector)+")";
            await Until("!!"+js,"review button "+selector);
            var point=await Js(js);
            await Click(point.GetProperty("x").GetDouble(),point.GetProperty("y").GetDouble());
            await Task.Delay(100);
        }
        async Task Ready(string tab)
        {
            await Until("ReviewProbe.ready('"+tab+"')","review "+tab+" images ready",45000);
            await Task.Delay(200);
        }
        async Task CompareShot(string label)
        {
            await Pointer("mouseMoved",12,12);
            await Task.Delay(420);
            Log(label,await Js("ReviewProbe.state()"));
            await Shot(label);
        }
        core.WebMessageReceived+=ObserveReview;
        try
        {
            await Hit("menu");
            await Ready("exact");
            var exact=await Js("ReviewProbe.state()");
            var first=exact.GetProperty("group").GetString()!;
            var ids=exact.GetProperty("members").EnumerateArray().Select(x=>x.GetInt64()).ToArray();
            if(ids.Length<3||ids.Any(id=>!before.ContainsKey(id))||ids.Distinct().Count()!=ids.Length||
                ids.Select(id=>before[id].Digest).Distinct().Count()!=1)
                throw new InvalidDataException("First exact group must contain at least three byte-identical fixtures");
            Check(exact.GetProperty("pair").EnumerateArray().All(p=>p.GetProperty("thumb").GetBoolean()),
                "initial exact comparison uses only thumbnails");
            await CompareShot("review-exact");
            var indexed=await Task.Run(()=>RI.Infrastructure.Data.SimilarityIndex.Load([]));
            Log("review-scores",indexed.Where(x=>x.Path.EndsWith(".png",StringComparison.OrdinalIgnoreCase)).Select(x=>
                new {asset=x.Id,refName=Path.GetFileName(x.Path),usable=x.Hash.HasDetail(),
                    matches=indexed.Where(y=>y.Id!=x.Id&&Path.GetDirectoryName(x.Path)==Path.GetDirectoryName(y.Path))
                          .Select(y=>new {y.Id,distance=x.Hash.Distance(y.Hash),score=x.Hash.Score(y.Hash,false)}).ToArray()}).ToArray());
            var pair=exact.GetProperty("pair").EnumerateArray().Select(p=>p.GetProperty("id").GetInt64()).ToArray();
            long third=ids.First(id=>!pair.Contains(id));
            await Hit("[data-dd-choose='1']");
            await Hit($"[data-dd-member='{third}']");
            await Until($"ReviewProbe.ready('exact')&&ReviewProbe.pair()[1].id==={third}&&ReviewProbe.pair()[0].id==={pair[0]}",
                "right side changed to third member");
            await Hit("[data-dd-choose='0']");
            await Hit($"[data-dd-member='{pair[1]}']");
            await Until($"ReviewProbe.ready('exact')&&ReviewProbe.pair()[0].id==={pair[1]}&&ReviewProbe.pair()[1].id==={third}",
                "independent left comparison");
            await Hit("[data-dd-original]");
            await Until("ReviewProbe.state().original==='true'&&ReviewProbe.ready('exact')&&ReviewProbe.pair().every(p=>!p.thumb)",
                "originals loaded on request");
            await Task.Delay(250);
            await Js("window.ReviewProbe.widths=ReviewProbe.pair().map(p=>p.width)");
            await Hit("[data-dd-plus]");
            await Until("ReviewProbe.pair().every((p,i)=>p.width>ReviewProbe.widths[i]*1.02)","linked image zoom");
            await Hit("[data-dd-reset]");
            await Until("ReviewProbe.pair().every((p,i)=>Math.abs(p.width-ReviewProbe.widths[i])<1)","zoom restored");
            await CompareShot("review-alternate");
            await Hit("[data-dd-tab=visual]");
            await Ready("visual");
            var visual=await Js("ReviewProbe.state()");
            var comparison=visual.GetProperty("pair").EnumerateArray().Select(p=>p.GetProperty("id").GetInt64()).ToArray();
            Check(before[comparison[0]].Digest!=before[comparison[1]].Digest&&
                visual.GetProperty("pair").EnumerateArray().All(p=>p.GetProperty("thumb").GetBoolean()),
                "visual group has distinct original bytes and reset to thumbnails");
            await CompareShot("review-visual");
            await CareViewport(host,960,700);
            await VerifyToolLanguages("review",async code=>{
                await CompareShot("review-narrow-"+code);
                var fits=await Js("""
                    [...document.querySelectorAll('.dd-header,.dd-decision,.dd-group,.dd-group small,.dd-stripbar,.dd-shell>footer,.dd-face,.dd-stage,.dd-header button,.dd-shell>footer button')]
                    .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className||el.innerText)
                    """);
                Log("width "+code,fits);
                Check(fits.GetArrayLength()==0,"narrow review controls "+code);
            });
            await CareViewport(host,1440,900);
            await Hit("[data-dd-tab=exact]");
            await Ready("exact");
            if((await Js("ReviewProbe.group()")).GetString()!=first)
                await Hit($"[data-dd-group='{first}']");
            await Ready("exact");
            await Hit("[data-dd-pick-kind]");
            await Hit("[data-dd-clear]");
            await Hit("[data-dd-pick-group]");
            await Hit("[data-dd-review]");
            await Until(Has("[data-dd-submit]"),"review confirmation open");
            await Until(Has("[data-dd-submit]:enabled"),"real review ticket");
            await CompareShot("review-confirm");
            var initialRequest=requested;
            await Hit("[data-dd-dismiss]");
            await Until("!"+Has("[data-dd-submit]"),"cancel review");
            var untouched=await Task.Run(ReviewFiles);
            Check(!calls.Contains("dedupeTrash")&&before.All(k=>untouched[k.Key]==k.Value),
                "dismissing review leaves all originals and rows unchanged");
            await Hit("[data-dd-review]");
            await Until(Has("[data-dd-submit]"),"same review reopened");
            await Until(Has("[data-dd-submit]:enabled"),"updated ticket available");
            if(requested.Length!=ids.Length-1||requested.Any(id=>!ids.Contains(id))||
                !requested.SequenceEqual(initialRequest)||requested.Distinct().Count()!=requested.Length)
                throw new InvalidOperationException("Refusing to submit an unexpected scope");
            await Hit("[data-dd-submit]");
            await Until("!"+Has("[data-dd-submit]"),"confirmed IR trash",25000);
            await Ready("exact");
            var after=await Task.Run(ReviewFiles);
            Check(confirmed&&calls.Count(n=>n=="dedupeTrash")==1&&submitted.SequenceEqual(requested),
                "one confirmed request matched the reviewed IDs");
            Check(after.Count==before.Count&&before.All(k=>after.TryGetValue(k.Key,out var file)&&
                file.Path==k.Value.Path&&file.Digest==k.Value.Digest&&file.Hidden==submitted.Contains(k.Key))&&
                ids.Count(id=>!after[id].Hidden)==1,"only intended rows hidden, one exact survivor, all original bytes intact");
            string ignored=(await Js("ReviewProbe.group()")).GetString()!;
            if(ignored==first)throw new InvalidDataException("Submitted group remained active");
            await Hit("[data-dd-ignore]");
            var key=JsonSerializer.Serialize(ignored);
            await Until("ReviewProbe.ready('exact')&&!ReviewProbe.state().groups.includes("+key+")","ignored group hidden");
            int runs=calls.Count(n=>n=="dedupeRun");
            await Hit("[data-dd-scan]");
            await Ready("exact");
            Check(calls.Contains("dedupeIgnore")&&calls.Count(n=>n=="dedupeRun")>runs&&
                (await Js("!ReviewProbe.state().groups.includes("+key+")")).GetBoolean(),
                "ignored group absent after a real rescan");
            using var db=DatabaseFactory.Open();
            using var cmd=db.CreateCommand();
            cmd.CommandText="SELECT COUNT(*) FROM dedupe_ignored_groups WHERE signature=$key";
            cmd.Parameters.AddWithValue("$key",ignored);
            Check(Convert.ToInt32(cmd.ExecuteScalar())==1,"persisted the ignored group signature");
            var final=await Js("ReviewProbe.state()");
            Check(final.GetProperty("errors").GetArrayLength()==0,"no review page exceptions");
            Log("review-summary",new{calls,ids,submitted,confirmed,ignored,files=after.Count,final});
        }
        catch(Exception ex){
            Log("review-failure",new{calls,error=ex.Message,state=await Js("ReviewProbe.state()")});
            await Shot("review-failure");
            throw;
        }
        finally
        {
            core.WebMessageReceived-=ObserveReview;
            await Js("ReviewProbe.detach()");
        }
    }
}
