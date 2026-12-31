using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal sealed partial class PhotoWallSmoke
{
    private static bool ImportDemandQa => Environment.GetEnvironmentVariable("IR_IMPORT_DEMAND_QA")=="1";
    private static bool AddAssetsQa => ImportDemandQa || PickerViews || Environment.GetEnvironmentVariable("IR_ADD_ASSETS_QA")=="1";
    private string addRoot = null!;
    private string seededCover = null!;
    private const string Drive = "[data-picker-root=drive]";
    private const string Recent = "[data-picker-root=recent]";
    private const string Mixed = "[data-mixed-picker]";
    private const string Preview = "[data-view=preview]";
    private const string Entry = "[data-aa-entry]";

    private void SeedAddAssets(string run)
    {
        if (!App.TestRunUsesIsolatedData || !string.Equals(DatabaseFactory.DataDirectory,run,StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Isolated Add Assets data directory required.");
        var movie=Environment.GetEnvironmentVariable("IR_WALL_VIDEO_TEST");
        if(string.IsNullOrWhiteSpace(movie) || !Path.IsPathFullyQualified(movie) ||
            !string.Equals(Path.GetExtension(movie),".mp4",StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("Expected the synthetic QA clip in IR_WALL_VIDEO_TEST.");
        addRoot=Directory.CreateDirectory(Path.Combine(run,"QA-素材盘")).FullName;
        Environment.SetEnvironmentVariable("IR_ADD_ASSETS_TEST_ROOT",addRoot);
        string Dir(params string[] parts)=>Directory.CreateDirectory(Path.Combine(addRoot,Path.Combine(parts))).FullName;
        var travel=Dir("旅行");
        var sea=Dir("旅行","海边");
        var other=Dir("外部");
        var range=Dir("连选");
        Dir("空目录");
        Dir("临时目录");
        Art(Path.Combine(travel,"封面.jpg"),3,960,640);
        Art(Path.Combine(sea,"封面.jpg"),9,720,960);
        Art(Path.Combine(other,"封面.jpg"),13,800,800);
        for(int i=1;i<=4;i++)Art(Path.Combine(range,$"影像-{i}.jpg"),i*7,480,320);
        File.Copy(movie,Path.Combine(sea,"浪.mp4"));
        // MPEG-1 Layer III, 128 kb/s, 44.1 kHz. Empty granules encode silence.
        using(var sound=File.Create(Path.Combine(travel,"旁白.mp3")))
        {
            byte[] frame=new byte[417];
            frame[0]=0xff; frame[1]=0xfb; frame[2]=0x90; frame[3]=0x64;
            for(int i=0;i<96;i++)sound.Write(frame);
        }
        if(PickerViews)SeedPickerViews(sea);
        if(ImportDemandQa)
        {
            // Only an intentional recursive operation can discover the workload.
            string slow=Dir("深层","二层","三层");
            string image=Path.Combine(slow,"0.jpg");
            Art(image,11,180,120);
            var bytes=File.ReadAllBytes(image);
            for(int i=1;i<1024;i++)File.WriteAllBytes(Path.Combine(slow,i+".jpg"),bytes);
        }
        var existing=Directory.CreateDirectory(Path.Combine(run,"gallery")).FullName;
        seededCover=Path.Combine(existing,"起点.jpg");
        Art(seededCover,21,960,640);
        var library=new LibraryRepository();
        var folder=library.AddFolder(existing);
        var file=new FileInfo(seededCover);
        library.UpsertImage(new ImageItem {
            FolderId=folder.Id, Path=file.FullName, FileName=file.Name, Extension=file.Extension,
            Width=960, Height=640, SizeBytes=file.Length, ModifiedAt=file.LastWriteTimeUtc.Ticks,
            IndexedAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        });
        new SettingsStore().Set("CanvasUiSettingsV1",JsonSerializer.Serialize(new {
            addFlowV1=new{mode="dialog"},layout=new {viewMode="masonry"},
            accentThemeV1=new {mode="solid",primary="#3B82F6",secondary="#3B82F6"}
        }));
        Log("add-fixtures",new {seeded=1, covers=3, sound=1, clips=1, shiftFiles=4, isolated=true});
    }

    private const string AddProbe="""
      (()=>{
        const q=s=>document.querySelector(s);
        const qa=s=>Array.from(document.querySelectorAll(s));
        const errors=[],shifts=[];
        const error=e=>errors.push(String(e.message||e.reason||'Unknown error').slice(0,160));
        const input=e=>{if(e.shiftKey)shifts.push({type:e.type,trusted:e.isTrusted})};
        window.addEventListener('error',error);
        window.addEventListener('unhandledrejection',error);
        document.addEventListener('click',input,true);
        const point=(selector,index)=>{
          const el=qa(selector)[index];
          if(!el || el.matches(':disabled,[aria-disabled=true]'))return null;
          el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
          for(const node of [el,el.closest('label')].filter(Boolean)){
            const r=node.getBoundingClientRect();
            if(!r.width||!r.height)continue;
            for(const fx of [.5,.32,.72]){
              const x=Math.round(r.left+r.width*fx),y=Math.round(r.top+r.height*.5);
              const hit=document.elementFromPoint(x,y);
              if(hit&&node.contains(hit)&&(!el.matches('[data-entry-name]')||
                !hit.closest('[data-picker-check],[data-picker-enter],[data-picker-pin]')))return [x,y];
            }
          }
          return null;
        };
        const cards=()=>qa('[data-view=preview] [data-aa-card]');
        const state=()=>{
          const root=q('[data-view=preview]')||q('[data-mixed-picker]')||q('[data-aa-entry]');
          const r=root?.getBoundingClientRect();
          const rect=r?[r.left,r.top,r.right,r.bottom]:null;
          return {theme:document.documentElement.dataset.theme,accent:getComputedStyle(document.documentElement).getPropertyValue('--accent'),
            view:q('[data-view=preview]')?'C':q('[data-mixed-picker]')?'B':q('[data-aa-entry]')?'A':'gallery',
            viewport:[innerWidth,innerHeight],rect,
            fits:!!r&&r.width>0&&r.height>0&&r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,
            entries:qa('[data-mixed-picker] [data-entry-name]').map(e=>e.dataset.entryName),
            summary:q('[data-picker-summary]')?.textContent,selected:q('[data-aa-selected]')?.textContent,
            count:q('[data-picker-confirm]')?.dataset.count,current:q('[data-picker-confirm]')?.dataset.current,
            recursive:q('[data-picker-recursive]')?.checked,items:cards().map(el=>({
              name:el.closest('[data-entry-name]')?.dataset.entryName||el.getAttribute('aria-label'),
              checked:el.getAttribute('aria-checked'),title:el.getAttribute('title')
            })),shifts,errors};
        };
        window.AddProbe={point,state,cards,shifts,errors,detach(){
          document.removeEventListener('click',input,true);
          window.removeEventListener('error',error);
          window.removeEventListener('unhandledrejection',error);
          delete window.AddProbe;
        }};
      })()
      """;

    private static string Has(string selector)=>"!!document.querySelector("+JsonSerializer.Serialize(selector)+")";
    private static string FileCard(string name)=>"[data-entry-name='"+name+"']";
    private async Task Tap(string selector,int index=0,int clicks=1,bool shift=false)
    {
        var js="AddProbe.point("+JsonSerializer.Serialize(selector)+","+index+")";
        JsonElement point=default;
        for(int i=0;i<45;i++)
        {
            point=await Js(js);
            if(point.ValueKind==JsonValueKind.Array)break;
            await Task.Delay(65);
        }
        if(point.ValueKind!=JsonValueKind.Array)throw new InvalidOperationException("Not hittable: "+selector);
        double x=point[0].GetDouble(),y=point[1].GetDouble();
        if(!shift){await Click(x,y,clicks);return;}
        await Pointer("mouseMoved",x,y);
        await Protocol("Input.dispatchKeyEvent",new {type="rawKeyDown",key="Shift",code="ShiftLeft",modifiers=8,windowsVirtualKeyCode=16});
        try
        {
            await Protocol("Input.dispatchMouseEvent",new{type="mousePressed",x,y,button="left",buttons=1,modifiers=8,clickCount=1});
            await Protocol("Input.dispatchMouseEvent",new{type="mouseReleased",x,y,button="left",buttons=0,modifiers=8,clickCount=1});
        }
        finally {await Protocol("Input.dispatchKeyEvent",new {type="keyUp",key="Shift",code="ShiftLeft",windowsVirtualKeyCode=16});}
    }

    private async Task AddShot(string label)
    {
        await Pointer("mouseMoved",20,80);
        await Task.Delay(420);
        var state=await Js("AddProbe.state()");
        Log(label,state);
        Check(state.GetProperty("fits").GetBoolean(),label+" fits native viewport");
        await Shot(label);
    }

    private readonly List<string> addRequests = new();
    private readonly List<string> addSessions = new();
    private readonly List<string> addPlans = new();
    private readonly List<string> addCommits = new();
    private void ObserveAdd(object? sender,CoreWebView2WebMessageReceivedEventArgs e)
    {
        using var message=JsonDocument.Parse(e.WebMessageAsJson);
        var value=message.RootElement;
        if(value.ValueKind!=JsonValueKind.Object || !value.TryGetProperty("method",out var method) ||
            method.ValueKind!=JsonValueKind.String || !value.TryGetProperty("args",out var args) ||
            args.ValueKind!=JsonValueKind.Object)return;
        var name=method.GetString()!;
        if(!name.StartsWith("picker",StringComparison.Ordinal) &&
            name is not ("previewMixed" or "confirmImport" or "importMixed" or "cancelFolderImport" or "discardPreview" or "previewPage"))return;
        string Field(string key)=>args.TryGetProperty(key,out var part) && part.ValueKind==JsonValueKind.String?
            part.GetString()!:"";
        var id=Field("id");
        var session=Field("session");
        addRequests.Add(name);
        if(name=="pickerStart")addSessions.Add(session);
        if(name=="previewMixed")addPlans.Add(id);
        if(name is "confirmImport" or "importMixed")addCommits.Add(id);
        if(name is "previewMixed" or "importMixed")
            Check(!args.TryGetProperty("path",out _)&&!args.TryGetProperty("paths",out _)&&
                args.GetProperty("ids").EnumerateArray().All(v=>Guid.TryParseExact(v.GetString(),"N",out _)),
                name+" uses only picker IDs");
        int? excluded=args.TryGetProperty("excluded",out var items)&&items.ValueKind==JsonValueKind.Array ?
            items.GetArrayLength() : null;
        Log("add-message",new {method=name,session,id,excluded});
    }

    private async Task OpenPicker(string theme,string? label=null)
    {
        await Until(Has(".cs-floating-bar button.cs-bar-add-btn"),"real Add button");
        if((await Js("document.documentElement.dataset.theme")).GetString()!=theme)
        {
            await Tap(".cs-titlebar-theme-btn");
            await Until("document.documentElement.dataset.theme==='"+theme+"'","apply "+theme+" theme");
            await Task.Delay(400);
        }
        await Until("document.querySelector('.cs-gallery-card img[data-thumb-ready]') && !document.querySelector('.cs-masonry-stage.is-staggering')","gallery initial paint complete");
        await Tap(".cs-floating-bar button.cs-bar-add-btn");
        await Until(Has(Entry+" [data-aa-browse]"),"entry "+theme);
        await AddShot((label??theme)+"-01-entry");
        await Tap(Entry+" [data-aa-browse]");
        await Until(Has(Mixed+" "+Drive),"picker "+theme);
        await GoRoot();
    }

    private async Task GoRoot()
    {
        await Tap(Mixed+" "+Drive);
        await Until(Has(Mixed+" "+FileCard("旅行"))+"&&"+Has(Mixed+" "+FileCard("外部")),"fixture root");
    }

    private async Task EnterFolder(string name,string child,bool doubleClick=false)
    {
        var entry=Mixed+" "+FileCard(name);
        await Tap(doubleClick?entry:entry+" [data-picker-enter]",clicks:doubleClick?2:1);
        await Until(Has(Mixed+" "+FileCard(child))+"&&!"+Has(entry),"entered "+name);
    }

    private Task ToggleEntry(string name,bool shift=false) =>
        Tap(Mixed+" "+FileCard(name)+" [data-picker-check]",shift:shift);

    private async Task PickerCount(int count,bool current=false)
    {
        await Until("['[data-picker-preview]','[data-picker-confirm]'].every(s=>{const b=document.querySelector(s);"+
            "return b&&!b.disabled&&Number(b.dataset.count)==="+count+"&&(b.dataset.current==='true')==="+
            JsonSerializer.Serialize(current)+"})","picker count "+count+(current?" current":" mixed"));
    }

    private Task PendingSelection(int sources) => Until(
        "['[data-picker-preview]','[data-picker-confirm]'].every(s=>{const b=document.querySelector(s);"+
        "return b&&!b.disabled&&b.dataset.count===undefined&&b.dataset.current==='false'})&&"+
        "Number(document.querySelector('[data-picker-confirm]').dataset.sources)==="+sources,
        "both actions ready before enumerating "+sources+" sources");

    private async Task Recursive(bool enabled)
    {
        const string box="document.querySelector('[data-picker-recursive]')";
        if((await Js(box+".checked")).GetBoolean()!=enabled)await Tap("[data-picker-recursive]");
        await Until(box+".checked==="+JsonSerializer.Serialize(enabled),"recursive "+enabled);
    }

    private async Task CheckGuard(string name)
    {
        await Task.Delay(270);
        var state=await Js("AddProbe.state()");
        Log("add-guard-"+name,state);
        Check((await Js("['[data-picker-preview]','[data-picker-confirm]'].every(s=>document.querySelector(s)?.disabled===true)")).GetBoolean(),
            "preview and confirmation disabled for "+name);
    }

    private async Task CheckGuardsAndShift()
    {
        await CheckGuard("drive");
        await Tap(Mixed+" "+Recent);
        await Until("!"+Has(Mixed+" "+FileCard("旅行")),"recent view");
        await CheckGuard("recent");
        await GoRoot();
        await Tap(Mixed+" "+FileCard("空目录")+" [data-picker-enter]");
        await Until("!"+Has(Mixed+" "+FileCard("旅行")),"empty folder");
        await CheckGuard("empty");
        await GoRoot();
        // Simulate a directory that ceases to exist after its parent was
        // listed. This is a real stale item, not an ACL or drive-root scan.
        var gone=Path.Combine(addRoot,"临时目录");
        if(Directory.Exists(gone))
        {
            if(!App.TestRunUsesIsolatedData || Path.GetDirectoryName(addRoot)!=DatabaseFactory.DataDirectory ||
                (File.GetAttributes(gone)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException();
            Directory.Delete(gone,false);
            await Tap(Mixed+" "+FileCard("临时目录")+" [data-picker-enter]");
            await Until("!"+Has(Mixed+" "+FileCard("旅行")),"changed directory");
            await CheckGuard("changed");
            await GoRoot();
        }
        await EnterFolder("连选","影像-1.jpg");
        await ToggleEntry("影像-1.jpg");
        await PickerCount(1);
        await ToggleEntry("影像-4.jpg",true);
        await PickerCount(4);
        var shift=await Js("AddProbe.shifts");
        Log("add-native-shift",shift);
        Check(shift.EnumerateArray().Any(x=>x.GetProperty("trusted").GetBoolean()),
            "trusted Shift click selected the range");
        await Tap("[data-picker-clear]");
        await PickerCount(4,true);
        await GoRoot();
    }

    private async Task PreviewCount(int total,int selected)
    {
        await Until("!!document.querySelector('[data-aa-confirm]')&&AddProbe.cards().length==="+total+"&&AddProbe.cards().filter(c=>c.getAttribute('aria-checked')==='true').length==="+selected+
            "&&!document.querySelector('[data-aa-confirm]')?.disabled","review "+selected+"/"+total);
    }

    private async Task BackToPicker()
    {
        await Tap(Preview+" [data-aa-back]");
        await Until(Has(Mixed)+"&&!"+Has(Preview),"preview returns to picker");
    }

    private async Task InspectCurrent(string theme)
    {
        await EnterFolder("旅行","海边",true);
        await Recursive(true);
        await PickerCount(4,true);
        await AddShot(theme+"-02-current-directory");
        await Recursive(false);
        await PickerCount(2,true);
        await Recursive(true);
        await PickerCount(4,true);
        if(theme=="light")
        {
            await Tap("[data-picker-preview]");
            await PreviewCount(4,4);
            await BackToPicker();
            await Until(Has(Mixed+" "+FileCard("海边")),"current directory kept");
        }
        await Tap("[data-picker-up]");
        await Until(Has(Mixed+" "+FileCard("旅行")),"back to parent");
    }

    private async Task SelectTravel(string theme)
    {
        bool folderFirst=theme=="light";
        if(folderFirst)
        {
            await ToggleEntry("旅行");
            await PendingSelection(1);
        }
        await EnterFolder("旅行","海边");
        await EnterFolder("海边","浪.mp4");
        if(folderFirst)
        {
            await Tap(Mixed+" "+FileCard("浪.mp4")+" [data-picker-pin]");
            await PendingSelection(2);
            await AddShot("light-03-explicit-video");
        }
        else
        {
            await ToggleEntry("浪.mp4");
            await PickerCount(1);
        }
        await GoRoot();
        await EnterFolder("外部","封面.jpg");
        await ToggleEntry("封面.jpg");
        if(folderFirst)await PendingSelection(3);
        else await PickerCount(2);
        await GoRoot();
        if(!folderFirst)
        {
            await ToggleEntry("旅行");
            await PendingSelection(3);
        }
        await AddShot(theme+"-04-mixed");
        await Tap("[data-picker-preview]");
        await PreviewCount(5,5);
        var names=await Js("""
            (()=>{const covers=AddProbe.cards().filter(e=>e.closest('[data-entry-name]')?.dataset.entryName==='封面.jpg');
              return {count:covers.length,unique:new Set(covers.map(e=>e.getAttribute('aria-label'))).size,
                paths:covers.map(e=>e.closest('[data-entry-name]').querySelector('.ir-aa-status small')?.textContent)}})()
            """);
        Log("same-name-"+theme,names);
        Check(names.GetProperty("count").GetInt32()==3 && names.GetProperty("unique").GetInt32()==3,
            theme+" distinct same-name covers");
        await AddShot(theme+"-05-review");
        if(!folderFirst)
        {
            await BackToPicker();
            await Recursive(false);
            await PendingSelection(3);
            await ToggleEntry("旅行");
            await PickerCount(2);
            await Recursive(true);
            await ToggleEntry("旅行");
            await PendingSelection(3);
            await Tap("[data-picker-preview]");
            await PreviewCount(5,5);
        }
        await Tap(Preview+" [data-aa-filter=video]");
        await PreviewCount(1,1);
        await Tap(Preview+" [data-aa-clear]");
        await Until("AddProbe.cards().length===1&&AddProbe.cards()[0].getAttribute('aria-checked')==='false'",
            "filtered wave video excluded");
        await Tap(Preview+" [data-aa-filter=all]");
        await PreviewCount(5,4);
        await AddShot(theme+"-06-excluded");
        await BackToPicker();
        await PickerCount(4);
    }


    private void CheckMixedRows(string label)
    {
        using var db=DatabaseFactory.Open();
        using var cmd=db.CreateCommand();
        cmd.CommandText="SELECT path FROM images ORDER BY id";
        using var reader=cmd.ExecuteReader();
        var current=new List<string>();
        while(reader.Read())
        {
            string path=reader.GetString(0);
            if(!string.Equals(path,seededCover,StringComparison.OrdinalIgnoreCase))
                current.Add(Path.GetRelativePath(addRoot,path));
        }
        var expected=new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            Path.Combine("旅行","封面.jpg"),Path.Combine("旅行","旁白.mp3"),
            Path.Combine("旅行","海边","封面.jpg"),Path.Combine("外部","封面.jpg")
        };
        Log(label+"-indexed",new {files=current});
        Check(current.Count==expected.Count&&expected.SetEquals(current),label+" committed exactly three covers and audio");
    }

    private async Task CheckExpired(string method,object args)
    {
        string id=Guid.NewGuid().ToString();
        var packet=JsonSerializer.Serialize(new{id,method,args});
        await Js("""
            (msg=>{
              const receive=e=>{
                const data=typeof e.data==='string'?JSON.parse(e.data):e.data;
                if(data?.id!==msg.id)return;
                chrome.webview.removeEventListener('message',receive);
                AddProbe.reply={error:data.error||'', rejected:!!data.error};
              };
              AddProbe.reply=null;
              chrome.webview.addEventListener('message',receive);
              chrome.webview.postMessage(msg);
            })(
            """+packet+")");
        await Until("!!AddProbe.reply","closed plan probe "+method);
        var response=await Js("AddProbe.reply");
        Log("post-close-"+method,response);
        var error=response.GetProperty("error").GetString()??"";
        Check(response.GetProperty("rejected").GetBoolean() && (method=="pickerPage"
            ? error.Contains("PICKER_EXPIRED",StringComparison.Ordinal)
            : error.Contains("失效",StringComparison.Ordinal)||error.Contains("expired",StringComparison.OrdinalIgnoreCase)),
            method+" rejects retired token");
    }

    private async Task SubmitTravel(string theme)
    {
        bool quick=theme=="dark";
        var commits=addCommits.Count;
        if(!quick)
        {
            var plans=addPlans.Count;
            await Tap("[data-picker-preview]");
            await PreviewCount(5,4);
            Check(addPlans.Count>plans && addPlans.Count>1 && !string.IsNullOrEmpty(addPlans[^1]) && addPlans[^1]!=addPlans[^2],"new preview ID after returning to mixed selection");
            await AddShot("light-07-reopened");
            // Target the same button twice in one task, never the underlying gallery.
            await Js("(()=>{const b=document.querySelector('[data-aa-confirm]'); b.click(); b.click()})()");
        }
        else
        {
            await Until(Has(Mixed+" [data-picker-confirm]:not(:disabled)"),"quick confirmation ready");
            var prior=addPlans[^1];
            await AddShot("dark-07-quick-confirm");
            await Tap(Mixed+" [data-picker-confirm]");
            for(int i=0;i<40&&addCommits.Count==commits;i++)await Task.Delay(30);
            Check(addCommits.Count==commits+1&&addCommits[^1]==prior&&addPlans[^1]==prior,
                "B to C to B retains the validated plan ID on confirmation");
        }
        await Until("!"+Has(Preview)+"&&!"+Has(Mixed)+"&&!"+Has(Entry),"flow closed after "+theme);
        for(int i=0;i<90 && addCommits.Count==commits;i++)await Task.Delay(65);
        await Until("document.querySelectorAll('.cs-gallery-card').length>=5","gallery refreshed "+theme,18000);
        await Task.Delay(600);
        Check(addCommits.Count==commits+1,theme+" submitted once");
        CheckMixedRows(theme);
        if(addCommits.Count>commits)
            await CheckExpired("previewPage",new{id=addCommits[^1],filter="all",recursive=true,offset=0});
        if(addSessions.Count>0)
            await CheckExpired("pickerPage",new{session=addSessions[^1],requestId=Guid.NewGuid().ToString(),dirId="expired",filter="all",query="",offset=0});
        await Shot(theme+"-08-complete");
    }

    private async Task VerifyNarrow()
    {
        await Until("document.querySelector('.cs-gallery-card img[data-thumb-ready]') && !document.querySelector('.cs-masonry-stage.is-staggering')",
            "narrow gallery ready");
        var original=(await Js("document.documentElement.lang")).GetString();
        var zhOnly=Environment.GetEnvironmentVariable("IR_AA_CHECK_ZH_ONLY")=="1";
        // Wait for a stable, hittable toolbar after changing the WPF viewport.
        await Until("""
          (()=>{
             const button=document.querySelector('.cs-floating-bar .cs-bar-add-btn');
             if(!button || button.disabled || button.closest('[inert]'))return false;
             const r=button.getBoundingClientRect(), here=JSON.stringify([r.x,r.y,r.width,r.height]);
             if(here!==AddProbe.location){AddProbe.location=here; AddProbe.stableSince=performance.now();return false}
             return performance.now()-AddProbe.stableSince>250 && button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          })()
          ""","toolbar has settled in the new viewport");
        try
        {
            foreach(var lang in zhOnly ? new[]{"zh-CN"} : new[]{"zh-CN","en","zh-Hant","ja"})
            {
                try
                {
                    // Remount the add flow in a new picker session. Do not change the profile language.
                    await Js("document.documentElement.lang="+JsonSerializer.Serialize(lang));
                    await Tap(".cs-floating-bar button.cs-bar-add-btn");
                    await Until(Has(Entry+" [data-aa-browse]"),"entry "+lang);
                    await Tap(Entry+" [data-aa-browse]");
                    await Until(Has(Mixed+" "+Drive),"picker "+lang);
                    await GoRoot();
                    await EnterFolder("旅行","海边");
                    await Recursive(true);
                    await PickerCount(4,true);
                    await NarrowShot(lang,"01-current");
                    await ToggleEntry("海边");
                    await PendingSelection(1);
                    await ToggleEntry("封面.jpg");
                    await PendingSelection(2);
                    await ToggleEntry("旁白.mp3");
                    await PendingSelection(3);
                    await NarrowShot(lang,"02-mixed");
                    await Tap("[data-picker-preview]");
                    await PreviewCount(4,4);
                    await NarrowShot(lang,"03-review");
                    if(lang!="ja")
                    {
                        await Tap(Preview+" [data-aa-close]");
                        await Until("!"+Has(Preview)+"&&!"+Has(Mixed)+"&&!"+Has(Entry),"close review "+lang);
                        await Task.Delay(300);
                        continue;
                    }
                    await BackToPicker();
                    await Tap("[data-picker-clear]");
                    await PickerCount(4,true);
                    await Recursive(false);
                    await PickerCount(2,true);
                    await NarrowShot(lang,"04-direct-only");
                    await Tap(Mixed+" [data-picker-confirm][data-current=true]:not(:disabled)");
                    await Until("!"+Has(Preview)+"&&!"+Has(Mixed)+"&&!"+Has(Entry),"current folder submitted");
                    await Until("document.querySelectorAll('.cs-gallery-card').length>=3","two direct items visible",18000);
                    await Task.Delay(480);
                    await Shot("ja-05-complete");
                }
                catch(Exception e)
                {
                    Check(false,"narrow "+lang);
                    Log("narrow-error-"+lang,new {detail=e.ToString(),state=await Js("AddProbe.state()")});
                    await Shot(lang+"-failure");
                    if((await Js(Has("[data-aa-close]"))).GetBoolean())await Tap("[data-aa-close]");
                    else if((await Js(Has(Entry))).GetBoolean())await Key("Escape");
                    await Task.Delay(400);
                }
            }
        }
        finally {await Js("document.documentElement.lang="+JsonSerializer.Serialize(original??"zh-CN"));}
        using var db=DatabaseFactory.Open();
        using var command=db.CreateCommand();
        command.CommandText="SELECT path FROM images ORDER BY id";
        using var reader=command.ExecuteReader();
        var added=new List<string>();
        bool seedRetained=false;
        while(reader.Read())
        {
            var path=reader.GetString(0);
            if(string.Equals(path,seededCover,StringComparison.OrdinalIgnoreCase))seedRetained=true;
            else added.Add(Path.GetRelativePath(addRoot,path));
        }
        var expected=new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            Path.Combine("旅行","封面.jpg"), Path.Combine("旅行","旁白.mp3") };
        var errors=await Js("AddProbe.errors");
        Log("narrow-summary",new {added,seedRetained,errors,confirmations=addCommits.Count,sessions=addSessions.Count});
        if(zhOnly)
        {
            Check(seedRetained && added.Count==0 && errors.GetArrayLength()==0 && addSessions.Count==1 &&
                addCommits.Count==0,"Chinese narrow picker released without an unintended import");
            return;
        }
        Check(seedRetained && added.Count==2 && expected.SetEquals(added) && addCommits.Count==1,
            "one nonrecursive current-folder confirmation added only the cover and narration");
        Check(errors.GetArrayLength()==0 && addSessions.Distinct().Count()==4,
            "four independent language mounts without page errors");
    }

    private async Task NarrowShot(string lang,string view)
    {
        var label=lang+"-"+view;
        await AddShot(label);
        var layout=await Js("""
          (()=>{
            const panel=document.querySelector('[data-view=preview],[data-mixed-picker]');
            const buttons=Array.from(panel.querySelectorAll('[data-picker-preview],[data-picker-confirm],[data-aa-confirm],[data-aa-back],[data-aa-close]'));
            const clipped=buttons.filter(b=>{
              const r=b.getBoundingClientRect();
              return !r.width||!r.height||r.left<0||r.top<0||r.right>innerWidth+1||r.bottom>innerHeight+1||
                b.scrollWidth>b.clientWidth+2||b.scrollHeight>b.clientHeight+2;
            }).map(b=>b.outerHTML.slice(0,110));
            return {lang:document.documentElement.lang,overflow:panel.scrollWidth-panel.clientWidth,
              clipped,actions:buttons.map(b=>b.textContent.trim()),
              label:panel.querySelector('[data-picker-confirm],[data-aa-confirm]').textContent.trim()};
          })()
          """);
        Log(label+"-bounds",layout);
        if(view=="01-current")
        {
            var caption=lang switch {
                "en"=>"Add this folder", "zh-Hant"=>"新增目前資料夾", "ja"=>"このフォルダーを追加", _=>"添加当前目录" };
            Check(layout.GetProperty("label").GetString()==caption,lang+" current folder copy");
        }
        Check(layout.GetProperty("lang").GetString()==lang && layout.GetProperty("overflow").GetInt32()<=2 &&
            layout.GetProperty("clipped").GetArrayLength()==0,label+" localized controls in bounds");
    }

    private async Task VerifyImportDemand()
    {
        await OpenPicker("light","demand");
        await CheckGuardsAndShift();
        await EnterFolder("深层","二层");
        await Until(Has("[data-picker-confirm][data-current=true]:not(:disabled)"),"recursive nested folder available");
        await Recursive(false);
        await CheckGuard("nested-only with recursion disabled");
        await Recursive(true);
        await ToggleEntry("二层");
        await PendingSelection(1);
        await Task.Delay(700); // exceed both historical debounce intervals
        await AddShot("demand-no-scan");
        Check(addPlans.Count==0&&addCommits.Count==0&&!addRequests.Contains("pickerAvailability"),
            "no recursive probe, plan or import on navigation, range clicks or explicit folder checks");

        // Use the actual buttons. An observer reacts to their first appearance
        // so even a fast disk can cancel before the first indexing batch.
        await Js("""
          (()=>{
            const q=s=>document.querySelector(s);
            const d=AddProbe.demand={preview:false,expanded:false,stop:false,phases:[]};
            d.watcher=new MutationObserver(()=>{
              const cancel=q('[data-cancel-scan]');
              if(!d.preview&&cancel){d.preview=true;cancel.click();return}
              const phase=q('.folder-feedback')?.dataset.phase;
              if(phase&&d.phases.at(-1)!==phase)d.phases.push(phase);
              if(phase!=='scanning'||d.stop)return;
              if(!d.expanded&&q('.folder-summary')){
                d.expanded=true;
                d.hidden=!q('[data-mixed-picker],[data-view=preview]');
                q('.folder-summary').click();
                return;
              }
              const button=q('[data-cancel-import]');
              if(button){d.stop=true;button.click()}
            });
            d.watcher.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-phase']});
          })()
          """);
        try
        {
            await Tap("[data-picker-preview]");
            await Until("AddProbe.demand.preview&&"+Has(Mixed),"preview cancellation returns to the selection");
            await PendingSelection(1);
            Check(addPlans.Count==1&&addCommits.Count==0,"preview did not submit");
            await Tap("[data-picker-confirm]");
            await Until(Has(".folder-feedback[data-phase=cancelled]"),"island accepted scan cancellation",15000);
            await Shot("demand-cancelled");
            for(int i=0;i<60&&addRequests.Count(x=>x=="pickerEnd")<1;i++)await Task.Delay(40);
            Check((await Js("AddProbe.demand.hidden&&AddProbe.demand.stop")).GetBoolean()&&
                addCommits.Count==1&&addRequests.Count(x=>x=="importMixed")==1&&
                addRequests.Count(x=>x=="cancelFolderImport")==2&&addRequests.Contains("pickerEnd"),
                "picker closed before scan, preview and island both cancelled, session released");
            using(var db=DatabaseFactory.Open())
            using(var cmd=db.CreateCommand())
            {
                cmd.CommandText="SELECT count(*) FROM images";
                Check(Convert.ToInt64(cmd.ExecuteScalar())==1,"cancelled scans kept only the seed row");
            }
            await CheckExpired("previewPage",new{id=addPlans[^1],filter="all",recursive=true,offset=0});
            await CheckExpired("pickerPage",new{session=addSessions[^1],requestId=Guid.NewGuid(),dirId="expired",filter="all",query="",offset=0});

            await OpenPicker("dark");
            await SelectTravel("dark");
            await SubmitTravel("dark");
            await OpenPicker("light");
            var prior=addPlans.Count;
            await ToggleEntry("连选");
            await EnterFolder("连选","影像-1.jpg");
            await ToggleEntry("影像-2.jpg");
            await PendingSelection(1);
            await Tap("[data-picker-confirm]");
            await Until(Has(".folder-feedback[data-phase=completed]")+"&&document.querySelectorAll('.cs-gallery-card').length>=8",
                "direct quick add refreshed the gallery",18000);
            for(int i=0;i<60&&addRequests.Count(x=>x=="pickerEnd")<3;i++)await Task.Delay(40);
            await Shot("demand-direct-complete");
            using(var db=DatabaseFactory.Open())
            using(var cmd=db.CreateCommand())
            {
                cmd.CommandText="SELECT path FROM images";
                using var reader=cmd.ExecuteReader();
                var files=new List<string>();
                while(reader.Read())files.Add(reader.GetString(0));
                var expected=new[]{"影像-1.jpg","影像-3.jpg","影像-4.jpg"};
                Check(files.Count==8&&expected.All(name=>files.Contains(Path.Combine(addRoot,"连选",name))),
                    "direct folder import respects the excluded child and prior preview exclusions");
            }
            var report=await Js("({phases:AddProbe.demand.phases,errors:AddProbe.errors,hidden:AddProbe.demand.hidden})");
            Log("demand-summary",new{report,requests=addRequests,plans=addPlans,commits=addCommits,sessions=addSessions.Count});
            Check(report.GetProperty("errors").GetArrayLength()==0&&addPlans.Count==prior&&
                addRequests.Count(x=>x=="importMixed")==2&&addRequests.Count(x=>x=="confirmImport")==1&&
                addRequests.Count(x=>x=="pickerEnd")==addSessions.Count,
                "direct submission skips preview; one reviewed commit and no leaked session");
        }
        finally { await Js("AddProbe.demand.watcher.disconnect()"); }
    }

    private async Task VerifyAddAssets(MainWindow host)
    {
        if(!App.TestRunUsesIsolatedData || !Directory.Exists(addRoot) ||
            Environment.GetEnvironmentVariable("IR_ADD_ASSETS_TEST_ROOT")!=addRoot)
            throw new InvalidOperationException("Test picker root unavailable.");
        await Until(Has(".cs-gallery-card")+"&&!"+Has(".cs-startup-handoff"),"isolated gallery ready",50000);
        bool narrow=Environment.GetEnvironmentVariable("IR_AA_NARROW")=="1";
        int width=narrow?960:1440,height=narrow?700:900;
        // Production min width is 980. Only this isolated, unshown-to-user test
        // window opts into the smaller viewport. Do not emulate browser size.
        if(narrow)host.MinWidth=Math.Min(host.MinWidth,width);
        for(int i=0;i<3;i++)
        {
            var view=await Js("[innerWidth,innerHeight]");
            var dw=width-view[0].GetInt32();
            var dh=height-view[1].GetInt32();
            if(dw==0 && dh==0)break;
            host.Width=Math.Max(host.MinWidth,host.ActualWidth+dw);
            host.Height=Math.Max(host.MinHeight,host.ActualHeight+dh);
            await Task.Delay(380);
        }
        Check((await Js($"innerWidth==={width}&&innerHeight==={height}")).GetBoolean(),$"native {width}x{height} viewport");
        await Js(AddProbe);
        core.WebMessageReceived+=ObserveAdd;
        try
        {
            if(ImportDemandQa)
            {
                await VerifyImportDemand();
                return;
            }
            if(narrow)
            {
                await VerifyNarrow();
                return;
            }
            foreach(string theme in new[]{"light","dark"})
            {
                try
                {
                    await OpenPicker(theme);
                    if(theme=="light")await CheckGuardsAndShift();
                    if(PickerViews && theme=="light")
                    {
                        try { await VerifyPickerViews(); }
                        catch(Exception ex)
                        {
                            Check(false,"picker view controls");
                            Log("views-failure",new{detail=ex.ToString(),state=await Js("AddProbe.state()")});
                            await Shot("views-failure");
                            if((await Js(Has(Preview))).GetBoolean())await BackToPicker();
                            if((await Js(Has("[data-picker-clear]:not(:disabled)"))).GetBoolean())
                                await Tap("[data-picker-clear]");
                            await GoRoot();
                        }
                    }
                    if(PickerViews && theme=="dark")
                        Check((await Js(Has(ViewMode("grid")+"[aria-pressed=true]"))).GetBoolean(),
                            "next picker session restores grid mode");
                    await InspectCurrent(theme);
                    await SelectTravel(theme);
                    await SubmitTravel(theme);
                }
                catch(Exception error)
                {
                    Check(false,"add assets "+theme);
                    Log(theme+"-failure",new{detail=error.ToString(),state=await Js("AddProbe.state()")});
                    await Shot(theme+"-failure");
                    if((await Js(Has("[data-aa-close]"))).GetBoolean())
                    {
                        await Tap("[data-aa-close]");
                        await Task.Delay(450);
                    }
                }
            }
            var errors=await Js("AddProbe.errors");
            Log("add-summary",new {errors,plans=addPlans.Count,distinctPlans=addPlans.Distinct().Count(),
                sessions=addSessions.Count,ended=addRequests.Count(x=>x=="pickerEnd"),
                confirmations=addCommits.Count,failures});
            Check(errors.GetArrayLength()==0 && addCommits.Count==2 &&
                addSessions.Count>0 && addRequests.Count(x=>x=="pickerEnd")>=addSessions.Count,
                "no page exception, both submissions completed, picker sessions released");
        }
        finally
        {
            core.WebMessageReceived-=ObserveAdd;
            await Js("window.AddProbe?.detach()");
        }
    }

}
