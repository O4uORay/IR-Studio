using System.Runtime.InteropServices;
using System.Text.Json;
namespace IRSnap;

internal record Command(string Id,string SourceTitle,string Scope,Keys Default=Keys.None)
{
    internal string DisplayScope => !InterfaceLanguage.English ? Scope : Scope switch { "全局"=>"Global", "截图"=>"Capture", "贴图"=>"Pin", _=>Scope };
    internal string Title => !InterfaceLanguage.English ? SourceTitle : Id switch
    {
        "capture" => "Capture",
        "full" => "Full screen",
        "delay" => "3 s delay",
        "repeat" => "Last area",
        "silent" => "Quick monitor capture",
        "game" => "Quick active window capture",
        "paste" => "Pin",
        "show" => "Toggle all pins",
        "unlock" => "Disable click-through",
        "copy" => "Copy selection",
        "cancel" => "Cancel",
        "save" => "Save as",
        "original" => "Save unmarked selection",
        "pin" => "Pin",
        "hex" => "Copy HEX",
        "rgb" => "Copy RGB",
        "whole" => "Select screen",
        "target" => "Window or control",
        "undo" => "Undo",
        "redo" => "Redo",
        "remove" => "Delete markup",
        "select" => "Select and move",
        "rect" => "Rectangle",
        "ellipse" => "Ellipse",
        "arrow" => "Arrow",
        "pen" => "Ink",
        "highlight" => "Highlighter",
        "text" => "Text",
        "number" => "Number",
        "pixel" => "Pixelate",
        "blur" => "Blur",
        "library" => "Save to library",
        "forge" => "Image Forge",
        "pinCopy" => "Copy",
        "pinSave" => "Save as",
        "lock" => "Lock",
        "through" => "Pass through",
        "rotate" => "Rotate",
        "flip" => "Flip",
        "reset" => "Actual size",
        "fold" => "Collapse",
        "crop" => "Crop",
        "locate" => "Reveal source",
        "close" => "Close",
        _ => SourceTitle
    };
}
internal record Binding(Keys Key,bool Enabled=true);
internal sealed class Options
{
    internal static string Root=Path.Combine(AppContext.BaseDirectory,"SnapData");
    internal static string FileName=>Path.Combine(Root,"options.json");
    internal static Options Current=new();
    public Dictionary<string,Binding> KeysById {get;set;}=new();
    public bool Follow {get;set;}
    public bool ExitWithIR {get;set;}
    public bool Resident {get;set;}=true;
    public bool AllowPreviewGlobalHotkeys {get;set;}
    public bool Notifications {get;set;}
    public bool Sound {get;set;}
    public bool History {get;set;}
    public int Limit {get;set;}=20;
    public int Days {get;set;}=7;
    public string Folder {get;set;}=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),"IR Snap");
    public Engine Method {get;set;}
    public Rectangle Last {get;set;}
    public List<int> Colors {get;set;}=[];
    internal Binding Get(Command c)=>KeysById.GetValueOrDefault(c.Id,new Binding(c.Default));
    internal bool HasEnabledGlobalHotkeys()=>Commands.Any(c=>c.Scope=="全局"&&Get(c) is {Enabled:true,Key:not Keys.None});
    internal string? Match(string scope,Keys key)=>Commands.FirstOrDefault(c=>c.Scope==scope&&Get(c) is {Enabled:true} b&&key!=Keys.None&&b.Key==key)?.Id;
    internal static Options CreateFreshDefault()
    {
        // Only seed brand-new installations. Explicit opt-outs and custom keys survive upgrades.
        var fresh = new Options { AllowPreviewGlobalHotkeys = true };
        fresh.KeysById["paste"] = new Binding(Keys.Alt | Keys.Q, true);
        fresh.KeysById["capture"] = new Binding(Keys.Alt | Keys.E, true);
        return fresh;
    }
    internal static Options Load() => File.Exists(FileName)
        ? JsonSerializer.Deserialize<Options>(File.ReadAllText(FileName)) ?? new()
        : CreateFreshDefault();
    internal void Save()
    {
        Directory.CreateDirectory(Root);
        string tmp=FileName+"."+Guid.NewGuid().ToString("N");
        try{File.WriteAllText(tmp,JsonSerializer.Serialize(this));File.Move(tmp,FileName,true);}
        finally{File.Delete(tmp);}
    }
    internal static readonly Command[] Commands=[
        new("capture","截图","全局"),new("full","全屏截图","全局"),new("delay","延迟 3 秒","全局"),
        new("repeat","上次区域","全局"),new("silent","静默秒截显示器","全局"),new("game","静默截取前台窗口","全局"),
        new("paste","贴图","全局"),new("show","显示或隐藏全部贴图","全局"),new("unlock","解除穿透","全局"),
        new("copy","完成复制","截图",Keys.Enter),new("cancel","取消","截图",Keys.Escape),
        new("save","另存为","截图",Keys.Control|Keys.S),new("original","保存无标注选区","截图"),new("pin","贴图","截图",Keys.P),
        new("hex","复制 HEX","截图",Keys.C),new("rgb","复制 RGB","截图",Keys.Shift|Keys.C),
        new("whole","选择全屏","截图",Keys.Control|Keys.A),new("target","窗口或控件","截图",Keys.Tab),
        new("undo","撤销","截图",Keys.Control|Keys.Z),new("redo","重做","截图",Keys.Control|Keys.Y),
        new("remove","删除标注","截图",Keys.Delete),new("select","选择与移动","截图",Keys.V),
        new("rect","矩形","截图",Keys.R),new("ellipse","椭圆","截图",Keys.E),new("arrow","箭头","截图",Keys.A),
        new("pen","画笔","截图",Keys.B),new("highlight","荧光笔","截图",Keys.H),new("text","文字","截图",Keys.T),
        new("number","序号","截图",Keys.N),new("pixel","马赛克","截图",Keys.M),new("blur","模糊","截图"),
        new("library","保存并入库","截图"),new("forge","图片工坊","截图"),
        new("pinCopy","复制","贴图",Keys.Control|Keys.C),new("pinSave","另存为","贴图",Keys.Control|Keys.S),
        new("lock","锁定","贴图",Keys.L),new("through","穿透","贴图"),new("rotate","旋转","贴图",Keys.R),
        new("flip","翻转","贴图",Keys.F),new("reset","实际大小","贴图",Keys.D0),new("fold","收起","贴图",Keys.Space),
        new("crop","裁剪","贴图",Keys.X),new("locate","定位来源","贴图"),new("close","关闭","贴图",Keys.Escape)];
}

internal sealed class Bindings(nint handle):IDisposable
{
    int next=200;
    Dictionary<Keys,(int Id,string Command)> registered=[];
    internal string? LastError {get;private set;}
    internal int RegisteredCount=>registered.Count;
    public string? Resolve(int id)=>registered.Values.FirstOrDefault(v=>v.Id==id).Command;
    internal static string Label(Keys key)=>key==Keys.None?"未设置":new KeysConverter().ConvertToInvariantString(key)??"";
    internal static string FormatRegisterFailure(Command c,Keys key,int win32Error)
    {
        string label=Label(key);
        return win32Error==1409
            ? (global::IRSnap.InterfaceLanguage.English ? $"{c.Title} · {label} is in use. Change it or retry in Preferences → Capture & pin." : $"{c.Title} · {label} 已被其他程序（或旧版 IR Snap）占用，请关闭占用程序或在 设置 → 截图与贴图 中更换/重试。")
            : (global::IRSnap.InterfaceLanguage.English ? $"{c.Title} · {label} failed (Win32 {win32Error}). Retry or choose another combination." : $"{c.Title} · {label} 注册失败（Win32={win32Error}），请更换组合或重试。");
    }
    internal static void Validate(Options options)
    {
        Dictionary<(string,Keys),Command> seen=[];
        foreach(var c in Options.Commands.OrderBy(c=>c.Scope=="全局"?0:1))
        {
            var b=options.Get(c);
            if(!b.Enabled||b.Key==Keys.None)continue;
            var code=b.Key&Keys.KeyCode;
            if(code is Keys.LWin or Keys.RWin or Keys.F12 or Keys.PrintScreen or Keys.ControlKey or Keys.ShiftKey or Keys.Menu ||
               b.Key is (Keys.Alt|Keys.Tab) or (Keys.Alt|Keys.F4) or (Keys.Control|Keys.Escape) or (Keys.Alt|Keys.Escape) or
                   (Keys.Control|Keys.Shift|Keys.Escape) or (Keys.Control|Keys.Alt|Keys.Delete))
                throw new Exception((global::IRSnap.InterfaceLanguage.English ? $"{c.Title} · Reserved shortcut" : $"{c.Title} · 系统保留键，请换组合"));
            if(c.Scope=="全局" && (b.Key&(Keys.Control|Keys.Alt))==0 && (code<Keys.F1 || code>Keys.F24))
                throw new Exception((global::IRSnap.InterfaceLanguage.English ? $"{c.Title} · Include Ctrl or Alt" : $"{c.Title} · 请加 Ctrl 或 Alt，避免占用输入键"));
            if(seen.TryGetValue((c.Scope,b.Key),out var other)||seen.TryGetValue(("全局",b.Key),out other))
                throw new Exception((global::IRSnap.InterfaceLanguage.English ? $"{c.Title} conflicts with {other.Title}. Reassign or disable one." : $"{c.Title} 与 {other.Title} 重复，请改绑或禁用其中之一"));
            seen[(c.Scope,b.Key)]=c;
        }
    }
    internal static bool IsPreviewChannelBuild =>
#if IR_DISABLE_GLOBAL_HOTKEYS
        true;
#else
        false;
#endif

    internal static bool GlobalHotkeysAllowedFor(Options? options) =>
        !IsPreviewChannelBuild || (options?.AllowPreviewGlobalHotkeys ?? false);

    internal static bool GlobalHotkeysAllowed => GlobalHotkeysAllowedFor(Options.Current);

    private static IEnumerable<Command> GlobalCommandsFor(Options options) => GlobalHotkeysAllowedFor(options)
        ? Options.Commands.Where(c => c.Scope == "全局")
        : Array.Empty<Command>();
    public void Apply(Options options,bool persist=true)
    {
        Validate(options);
        Dictionary<Keys,(int Id,string Command)> staged=[];
        try
        {
            foreach(var c in GlobalCommandsFor(options))
            {
                var b=options.Get(c);
                if(!b.Enabled||b.Key==Keys.None)continue;
                if(registered.TryGetValue(b.Key,out var old)){staged[b.Key]=(old.Id,c.Id);continue;}
                uint mods=0x4000u|(b.Key.HasFlag(Keys.Alt)?1u:0)|(b.Key.HasFlag(Keys.Control)?2u:0)|(b.Key.HasFlag(Keys.Shift)?4u:0);
                if(!Native.RegisterHotKey(handle,++next,mods,(uint)(b.Key&Keys.KeyCode)))
                {
                    int err=Marshal.GetLastWin32Error();
                    throw new Exception(FormatRegisterFailure(c,b.Key,err));
                }
                staged[b.Key]=(next,c.Id);
            }
            if(persist)options.Save();
        }
        catch(Exception ex)
        {
            LastError=ex.Message;
            foreach(var pair in staged.Where(x=>!registered.ContainsKey(x.Key)))Native.UnregisterHotKey(handle,pair.Value.Id);
            throw;
        }
        foreach(var pair in registered.Where(x=>!staged.ContainsKey(x.Key)))Native.UnregisterHotKey(handle,pair.Value.Id);
        registered=staged;Options.Current=options;LastError=null;
    }
    internal string? ApplyBestEffort(Options options)
    {
        List<string> errors=[];
        Dictionary<Keys,(int Id,string Command)> staged=[];
        foreach(var c in GlobalCommandsFor(options))
        {
            var b=options.Get(c);
            if(!b.Enabled||b.Key==Keys.None)continue;
            if(registered.TryGetValue(b.Key,out var old)){staged[b.Key]=(old.Id,c.Id);continue;}
            uint mods=0x4000u|(b.Key.HasFlag(Keys.Alt)?1u:0)|(b.Key.HasFlag(Keys.Control)?2u:0)|(b.Key.HasFlag(Keys.Shift)?4u:0);
            if(!Native.RegisterHotKey(handle,++next,mods,(uint)(b.Key&Keys.KeyCode)))
            {
                int err=Marshal.GetLastWin32Error();
                errors.Add(FormatRegisterFailure(c,b.Key,err));
                continue;
            }
            staged[b.Key]=(next,c.Id);
        }
        foreach(var pair in registered.Where(x=>!staged.ContainsKey(x.Key)))Native.UnregisterHotKey(handle,pair.Value.Id);
        registered=staged;Options.Current=options;
        LastError=errors.Count>0?string.Join("；",errors):null;
        return LastError;
    }
    public void Dispose(){foreach(var p in registered.Values)Native.UnregisterHotKey(handle,p.Id);registered.Clear();}
}


