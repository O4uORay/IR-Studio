using System.IO;
using System.Text.Json;
using System.Windows.Threading;
using RI.Infrastructure.Data;
using Rectangle = System.Drawing.Rectangle;
using Desktop = System.Windows.Forms.Screen;

namespace RI.DesktopHost;

internal sealed record WidgetSpec
{
    public string Id {get; init;} = Guid.NewGuid().ToString("N");
    public WidgetDecor? Decor {get;init;}
    public string Skin {get;init;}="mellow";
    public string Tone {get;init;}="auto";
    public int TextOpacity {get;init;}=100;
    public int Scale {get;init;}=100;
    public int? Radius {get;init;}
    public bool? Dense {get;init;}
    public bool? Shadow {get;init;}
    public bool Border {get;init;}=true;
    public bool Animate {get;init;}=true;
    public IslandOptions? Island {get;init;}
    public string Kind {get; init;} = "";
    public string Title {get; init;} = "";
    public string Date {get; init;} = "";
    public string SourceId {get; init;} = "";
    public bool Annual {get; init;}
    public bool Top {get; init;}
    public bool Visible {get; init;} = true;
    public int Opacity {get; init;} = 95;
    public string Mode {get; init;} = "free";
    public int X {get; init;}
    public int Y {get; init;}
    public int W {get; init;}
    public int H {get; init;}
    internal Rectangle Bounds => new(X,Y,W,H);
    internal WidgetSpec Place(Rectangle r)=>this with { X=r.X,Y=r.Y,W=r.Width,H=r.Height };
    internal void Validate()
    {
        if(!Guid.TryParseExact(Id,"N",out _) || Mode is not ("free" or "locked" or "pass") ||
           Kind is not ("month" or "agenda" or "todo" or "notes" or "anniversary" or "countdown" or "island") ||
           Opacity is < 15 or > 100 || Title==null || Title.Length>100 || Date==null || SourceId==null || SourceId.Length>80 ||
           (Kind is "anniversary" or "countdown" && !DateTime.TryParseExact(Date,"yyyy-MM-ddTHH:mm",
             System.Globalization.CultureInfo.InvariantCulture,System.Globalization.DateTimeStyles.None,out _)))
            throw new InvalidDataException("Invalid widget");
    }
}
internal sealed record WidgetLayout(WidgetSpec[] Items,bool Hidden=false,bool Keep=false,int Version=1);

internal sealed class WidgetHost : IDisposable
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly MainWindow owner;
    private WidgetSheet? sheet;
    internal void OpenSheet(string id,string kind="event",string target="",string day=""){
        if(sheet!=null){sheet.Activate();return;}
        var item=layout.Items.FirstOrDefault(i=>i.Id==id);
        if(item==null||disposed)return;
        sheet=new WidgetSheet(owner,this,item,kind,target,day);
        sheet.Closed+=(_,_)=>sheet=null;
        sheet.Show();
    }
    private IslandWindow? island;
    private readonly DesktopResidence residence;
    private void RestoreWidgets(){
        foreach(var w in windows.Values)DesktopResidence.Raise(w);
        if(island!=null)DesktopResidence.Raise(island);
    }
    internal void RefreshLanguage()
    {
        foreach (var window in windows.Values) window.RefreshLanguage();
        island?.RefreshLanguage();
    }
    internal bool IslandActive=>island?.IsVisible==true;
    internal bool IslandDuck=>IslandActive&&layout.Items.Any(i=>i.Kind=="island"&&i.Island?.Duck==true);
    internal void ClearPlayer()=>island?.UpdateMusic(JsonSerializer.SerializeToElement(new {
        active=false,title="",artist="",playing=false,duration=0,volume=1,muted=false,mode="order",lyrics=false,art=""}));
    internal MusicDesktop Music=>owner.WidgetMusic;
    private readonly Dictionary<string,WidgetWindow> windows = new();
    private readonly DispatcherTimer seconds = new() { Interval=TimeSpan.FromSeconds(1) };
    private readonly DispatcherTimer save = new() { Interval=TimeSpan.FromMilliseconds(350) };
    internal static string LayoutPath => Path.Combine(DatabaseFactory.DataDirectory,"desktop-widgets-v1.json");
    private readonly string file = LayoutPath;
    private WidgetLayout layout = new([]);
    private bool dirty,failed,disposed;
    internal bool Keep => layout.Keep && layout.Items.Any(i=>i.Visible);
    internal bool HasItems => layout.Items.Length!=0;
    internal bool Hidden => layout.Hidden;
    internal bool HasDraft=>island?.HasDraft==true||sheet!=null||windows.Values.Any(w=>w.HasDraft);
    internal void RevealDrafts(){
        if(sheet!=null){sheet.Activate();return;}
        if(island?.HasDraft==true){island.Reveal();return;}
        layout=layout with { Hidden=false, Items=layout.Items.Select(i=>
           windows.TryGetValue(i.Id,out var w)&&w.HasDraft ? i with {Visible=true,Mode="locked"}:i).ToArray()};
        Apply();Changed();Event("draft",new {},true);
    }
    // All rectangles are physical screen pixels, including negative monitor coordinates.
    internal Rectangle PlaceNew(string id,Rectangle area,int width,int height,int gap,int ordinal){
        var occupied=layout.Items.Where(i=>i.Id!=id && i.Visible && !i.Bounds.IsEmpty).Select(i=>i.Bounds).ToArray();
        var right=area.Right-width-gap;
        var top=area.Top+gap;
        var xs=occupied.Select(r=>r.Left-gap-width).Append(right).Distinct().OrderByDescending(v=>v);
        var ys=occupied.Select(r=>r.Bottom+gap).Append(top).Distinct().OrderBy(v=>v).ToArray();
        foreach(var x in xs)foreach(var y in ys){
            var candidate=new Rectangle(x,y,width,height);
            if(area.Contains(candidate)&&!occupied.Any(candidate.IntersectsWith))return candidate;
        }
        return new Rectangle(right-gap*(ordinal%5),top+gap*(ordinal%9),width,height);
    }
    internal WidgetHost(MainWindow owner)
    {
        this.owner=owner;
        residence=new(RestoreWidgets);
        seconds.Tick+=(_,_)=>{foreach(var w in windows.Values)if(w.IsVisible)w.Tick();};
        save.Tick+=(_,_)=>Flush();
        try
        {
            if(File.Exists(file)){
                var loaded=JsonSerializer.Deserialize<WidgetLayout>(File.ReadAllText(file),Json);
                if(loaded is not { Version:1, Items:not null } || loaded.Items.DistinctBy(i=>i.Id).Count()!=loaded.Items.Length)
                    throw new InvalidDataException();
                foreach(var item in loaded.Items)item.Validate();
                layout=loaded;
            }
        }
        catch(Exception){ failed=true; }
    }

    internal object State()=>State(layout,failed);
    internal static object State(WidgetLayout layout, bool failed)=>new { layout.Items,layout.Hidden,layout.Keep,failed,
        startup=!App.TestRunUsesIsolatedData && IR.Components.FileIntegration.WidgetStartup(AppContext.BaseDirectory) };
    private void Changed()
    {
        dirty=true;
        save.Stop();save.Start();
        owner.WidgetEvent("state",State());
    }
    private void Flush()
    {
        save.Stop();
        if(!dirty || failed)return;
        try{
            string tmp=file+".tmp-"+Guid.NewGuid().ToString("N");
            File.WriteAllText(tmp,JsonSerializer.Serialize(layout,Json));
            File.Move(tmp,file,true);
            dirty=false;
        }catch(Exception){owner.WidgetEvent("error",new{});}
    }
    internal void Moved(string id,Rectangle bounds)
    {
        if(disposed)return;
        int index=Array.FindIndex(layout.Items,w=>w.Id==id);
        if(index<0 || layout.Items[index].Bounds==bounds)return;
        layout.Items[index]=layout.Items[index].Place(bounds);
        Changed();
    }
    internal void Event(string action,object data,bool restore=false)
    {
        if(action=="music"&&owner.SendOwnedCommand(data))return;
        if(restore&&!App.TestRunUsesIsolatedData)owner.RestoreStudio();
        owner.WidgetEvent(action,data);
    }
    internal void Control(string op,string id=""){
        if(failed||disposed)return;
        if(island?.HasDraft==true&&(op=="hideAll"||op=="hide"&&layout.Items.Any(c=>c.Id==id&&c.Kind=="island"))){RevealDrafts();return;}
        switch(op){
            case "foldToIsland":
                if(!layout.Items.Any(i=>i.Id==id&&i.Kind is "agenda" or "todo"))return;
                if(windows.TryGetValue(id,out var draft)&&draft.HasDraft){
                    Event("draft",new {},true);return;
                }
                var list=layout.Items.Select(i=>i.Id==id?i with {Visible=false}:i.Kind=="island"?i with{Visible=true}:i).ToList();
                if(!list.Any(i=>i.Kind=="island")){
                    var source=layout.Items.First(i=>i.Id==id);
                    list.Add(source with{Id=Guid.NewGuid().ToString("N"),Kind="island",Title="",Top=true,Visible=true,
                        Mode="free",Opacity=Math.Max(55,source.Opacity),Island=new(){Tone=source.Tone},X=0,Y=0,W=0,H=0});
                }
                layout=layout with{Items=list.ToArray(),Hidden=false};
                Apply();island?.Collapse();Changed();return;
            case "hideAll":layout=layout with {Hidden=true};break;
            case "showAll":layout=layout with {Hidden=false, Items=layout.Hidden && layout.Items.Any(w=>w.Visible)
                ?layout.Items:layout.Items.Select(w=>w with {Visible=true}).ToArray()};break;
            case "unlock":layout=layout with {Items=layout.Items.Select(w=>w with {Mode="free"}).ToArray()};break;
            default:
                int index=Array.FindIndex(layout.Items,w=>w.Id==id);
                if(index<0)return;
                var i=layout.Items[index];
                layout.Items[index]=op switch{
                    "hide"=>i with{Visible=false},
                    "lock"=>i with{Mode=i.Mode=="free"?"locked":"free"},
                    "top"=>i with{Top=!i.Top},
                    _=>throw new ArgumentException()
                };
                break;
        }
        Apply();Changed();
    }
    private void Apply()
    {
        var capsule=layout.Items.FirstOrDefault(i=>i.Kind=="island");
        if(capsule==null||!capsule.Visible||layout.Hidden){
            island?.Release();island=null;
        }else{
            island??=new IslandWindow(this,capsule);
            island.Configure(capsule);
            if(!island.IsVisible)island.Show();
        }
        foreach(var id in windows.Keys.ToArray()){
            if(layout.Items.Any(i=>i.Id==id))continue;
            windows[id].Release();windows.Remove(id);
        }
        for(int n=0;n<layout.Items.Length;n++){
            var item=layout.Items[n];
            if(item.Kind=="island")continue;
            if(layout.Hidden||!item.Visible){
                if(windows.TryGetValue(item.Id,out var old))old.Hide();
                continue;
            }
            if(!windows.TryGetValue(item.Id,out var w)){
                w=new WidgetWindow(this,item,n);
                windows.Add(item.Id,w);
            }
            w.Configure(item);
            if(!w.IsVisible)w.Show();
        }
        owner.PushIslandAvailability();
        residence.Watch(IslandActive||windows.Values.Any(w=>w.IsVisible));
        var clocks=windows.Values.Where(w=>w.IsVisible&&w.IsClock).ToArray();
        seconds.Interval=TimeSpan.FromSeconds(clocks.Any(w=>w.Countdown)?1:30);
        seconds.IsEnabled=clocks.Length>0;
    }

    internal object Request(JsonElement args)
    {
        ObjectDisposedException.ThrowIf(disposed,this);
        var op=args.GetProperty("op").GetString();
        if(op=="get"){if(!failed)Apply();return State();}
        if(op=="audible")return island?.Audible??true;
        if(failed)throw new InvalidDataException("Widget layout unavailable");
        var id=args.TryGetProperty("id",out var k)?k.GetString()??"":"";
        switch(op){
            case "artPut":return WidgetArt.Store(args.GetProperty("data").GetString()!);
            case "artRead":return WidgetArt.Read(id);
            case "exportSkin":return WidgetArt.Export(owner,args.GetProperty("preset"));
            case "sheetTest" when App.TestRunUsesIsolatedData:return sheet?.Inspect(args)??new{closed=true};
            case "sheetReply":sheet?.Reply(args.GetProperty("reply"));return true;
            case "saved":
                if(layout.Items.Any(c=>c.Kind=="island"&&c.Id==id))island?.Saved(args.GetProperty("ok").GetBoolean());
                if(windows.TryGetValue(id,out var editor))editor.Saved(args.GetProperty("ok").GetBoolean());
                return true;
            case "islandMusic":island?.UpdateMusic(args.GetProperty("player"));return true;
            case "islandDone":island?.Celebrate();return true;
            case "islandTest" when App.TestRunUsesIsolatedData:return island?.Inspect(args)??new {active=false};
            case "feed":
                if(island!=null && args.GetProperty("cards").TryGetProperty(layout.Items.First(i=>i.Kind=="island").Id,out var feed))
                    island.Render(feed);
                foreach(var pair in args.GetProperty("cards").EnumerateObject())
                    if(windows.TryGetValue(pair.Name,out var w)&&w.IsVisible)w.Render(pair.Value);
                return true;
            case "add":
            case "set":
                var spec=args.GetProperty("item").Deserialize<WidgetSpec>(Json)??throw new ArgumentException();
                if(op=="add"){
                    if(spec.Kind=="island"&&layout.Items.Any(i=>i.Kind=="island"))throw new InvalidOperationException("One island");
                    spec=spec with {Id=Guid.NewGuid().ToString("N"),X=0,Y=0,W=0,H=0,Visible=!(spec.Kind is "countdown" or "anniversary"&&args.TryGetProperty("islandOnly",out var only)&&only.ValueKind==JsonValueKind.True)};
                    spec.Validate();
                    layout=layout with {Items=[..layout.Items,spec], Hidden=false};
                }else{
                    int index=Array.FindIndex(layout.Items,i=>i.Id==spec.Id && i.Kind==spec.Kind);
                    if(index<0)throw new InvalidOperationException("Widget no longer exists");
                    if(spec.Kind=="island"&&!spec.Visible&&island?.HasDraft==true)throw new InvalidOperationException("WIDGET_DRAFT");
                    spec.Validate();
                    layout.Items[index]=spec.Place(layout.Items[index].Bounds);
                    if(spec.Visible)layout=layout with{Hidden=false};
                }
                if(args.TryGetProperty("matchSkin",out var match)&&match.ValueKind==JsonValueKind.True){
                    var tone=spec.Kind=="island"?spec.Island?.Tone??"dark":spec.Tone;
                    layout=layout with{Items=layout.Items.Select(w=>w with{
                        Decor=spec.Decor,Skin=spec.Skin,Tone=tone,TextOpacity=spec.TextOpacity,Scale=spec.Scale,Radius=spec.Radius,
                        Border=spec.Border,Dense=spec.Dense,Shadow=spec.Shadow,Animate=spec.Animate,
                        Island=w.Kind=="island"?(w.Island??new IslandOptions()) with{Tone=tone}:w.Island
                    }).ToArray()};
                }
                break;
            case "keep":layout=layout with {Keep=args.GetProperty("value").GetBoolean()};break;
            case "startup":
                if(App.TestRunUsesIsolatedData)throw new InvalidOperationException("Unavailable in test profiles");
                IR.Components.FileIntegration.SetWidgetStartup(AppContext.BaseDirectory,args.GetProperty("value").GetBoolean());
                return State();
            case "remove":
                if((windows.TryGetValue(id,out var removing)&&removing.HasDraft)||(island?.HasDraft==true&&layout.Items.Any(c=>c.Id==id&&c.Kind=="island")))
                    throw new InvalidOperationException("WIDGET_DRAFT");
                layout=layout with{Items=layout.Items.Where(i=>i.Id!=id).ToArray()};break;
            case "reset":
                if(island!=null&&layout.Items.Any(i=>i.Kind=="island"&&i.Id==id))island.Place(default);
                else if(windows.TryGetValue(id,out var window))window.Restore(default);
                else layout=layout with{Items=layout.Items.Select(i=>i.Id==id?i.Place(default):i).ToArray()};
                break;
            case "hideAll" or "showAll" or "unlock" or "top" or "lock" or "hide":
                Control(op,id);return State();
            case "desktopTest" when App.TestRunUsesIsolatedData:RestoreWidgets();return true;
            case "restoreTest" when App.TestRunUsesIsolatedData:
                owner.Show();return true;
            case "diagnose" when App.TestRunUsesIsolatedData:
                return new { owner.IsVisible, keep=Keep, host=Environment.ProcessId };
            case "inspect" when App.TestRunUsesIsolatedData:
                return windows.Values.Select(win=>win.Inspect(args)).ToArray();
            default:throw new ArgumentException("Unknown widget action");
        }
        Apply();Changed();Flush();
        return State();
    }

    internal void PrepareDisable()
    {
        if (HasDraft) { RevealDrafts(); throw new InvalidOperationException("WIDGET_DRAFT"); }
        Flush();
        if (dirty) throw new IOException("WIDGET_SAVE_FAILED");
    }

    public void Dispose()
    {
        if(disposed)return;
        disposed=true;sheet?.Finish();residence.Dispose();seconds.Stop();Flush();island?.Release();island=null;
        foreach(var w in windows.Values)w.Release();
        windows.Clear();
    }
}

public partial class MainWindow
{
    private WidgetHost? _widgets;
    internal WidgetHost? Widgets=>_widgets;
    internal MusicDesktop WidgetMusic=>_music??=new MusicDesktop(this);
    internal void WidgetEvent(string action,object data){
        if(_closed)return;
        try{WebView.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { @event="desktopWidget",action,data },_json));}
        catch(InvalidOperationException){ }
    }
    private object WidgetRequest(JsonElement args)
    {
        if (!WidgetsEnabled) throw new InvalidOperationException("WIDGETS_DISABLED");
        // The gallery asks for state on every launch. Leave timers and native hooks
        // unallocated until a layout exists or the user requests an action.
        if (_widgets is null && args.GetProperty("op").GetString() == "get" && !File.Exists(WidgetHost.LayoutPath))
        {
            PushIslandAvailability();
            return WidgetHost.State(new WidgetLayout([]), false);
        }
        return (_widgets ??= new WidgetHost(this)).Request(args);
    }
}
