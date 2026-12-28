using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Screen=System.Windows.Forms.Screen;

namespace RI.DesktopHost;

public partial class MainWindow
{
    internal CoreWebView2Environment SheetEnvironment=>_environment!;
    internal Action SheetMedia(CoreWebView2 core)=>LocalMediaRequests.Attach(core,_bridge!);
    internal Task<object> SheetVoice(string language,bool probe,bool active)=>DictateJournal(language,probe,active);
    internal void EndSheetVoice()=>_journalVoice?.Stop();
}

// A single short-lived editor. Only the primary page owns notebook & journal writes.
internal sealed class WidgetSheet : Window
{
    [DllImport("user32")] private static extern bool SetWindowPos(nint h,nint z,int x,int y,int w,int height,uint flags);
    private readonly WebView2 view=new();
    private readonly MainWindow studio;
    private readonly WidgetHost host;
    private readonly WidgetSpec anchor;
    private readonly object request;
    private EmbeddedWebPage? page;
    private Action? detach;
    private bool finished,ready,speaking,revealed,placed;
    private readonly System.Windows.Threading.DispatcherTimer deadline=new(){Interval=TimeSpan.FromSeconds(15)};
    private nint hwnd;
    [DllImport("user32")] private static extern bool GetWindowRect(nint hwnd,out Bounds bounds);
    [StructLayout(LayoutKind.Sequential)]private struct Bounds{public int X,Y,Right,Bottom;}
    private nint TrackMove(nint h,int msg,nint wp,nint lp,ref bool handled){
        if(msg==0x112&&((int)wp&0xfff0)==0xf030&&ready){
            handled=true;view.CoreWebView2?.PostWebMessageAsJson("{\"event\":\"sheetCancel\"}");
        }
        return 0;
    }
    private void Reveal(){
        if(revealed||finished)return;
        revealed=true;deadline.Stop();
        Place(desiredHeight);
        Activate();view.Focus();
    }
    private int desiredHeight=392;
    internal WidgetSheet(MainWindow studio,WidgetHost host,WidgetSpec anchor,string kind,string target,string day){
        this.studio=studio;this.host=host;this.anchor=anchor;
        request=new {anchor=anchor.Id,kind,target,day};
        Title="IR Studio";Width=558;Height=desiredHeight;
        WindowStyle=WindowStyle.None;ResizeMode=ResizeMode.NoResize;
        ShowInTaskbar=false;Topmost=anchor.Top;ShowActivated=false;
        // Keep the first native surface out of view until its web content is laid out.
        Left=System.Windows.SystemParameters.VirtualScreenLeft-1200;
        Top=System.Windows.SystemParameters.VirtualScreenTop-1100;
        WindowStartupLocation=WindowStartupLocation.Manual;
        Background=System.Windows.Media.Brushes.WhiteSmoke;
        Content=view;
        SourceInitialized+=(_,_)=>{
            hwnd=new WindowInteropHelper(this).Handle;
            HwndSource.FromHwnd(hwnd)?.AddHook(TrackMove);
        };
        deadline.Tick+=(_,_)=>{deadline.Stop();if(!revealed&&!finished){host.Event("error",new{});Finish();}};
        DpiChanged+=(_,_)=>Dispatcher.BeginInvoke(new Action(()=>{if(!finished)Place(desiredHeight);}));
        Loaded+=(_,_)=>{deadline.Start();Load();};
        Closing+=(_,e)=>{
            if(!finished&&ready){
                e.Cancel=true;
                view.CoreWebView2?.PostWebMessageAsJson("{\"event\":\"sheetCancel\"}");
            }
        };
        Closed+=(_,_)=>{
            finished=true;deadline.Stop();
            if(hwnd!=0)HwndSource.FromHwnd(hwnd)?.RemoveHook(TrackMove);
            if(speaking)studio.EndSheetVoice();
            detach?.Invoke();view.Dispose();
        };
    }
    private void Place(int height){
        desiredHeight=Math.Clamp(height,320,720);
        if(!revealed||hwnd==0||finished)return;
        var a=anchor.Bounds;
        var keep=GetWindowRect(hwnd,out var current)&&placed;
        var area=(keep?Screen.FromHandle(hwnd):Screen.FromRectangle(a)).WorkingArea;
        var dpi=VisualTreeHelper.GetDpi(this).DpiScaleX;
        int Px(int n)=>(int)Math.Round(n*dpi);
        int w=Math.Min(area.Width,Px(558)),h=Math.Min(area.Height,Px(desiredHeight));
        Width=w/dpi;Height=h/dpi;
        int x=a.Left+(a.Width-w)/2,y=a.Top+Px(anchor.Kind=="island"?50:36);
        if(a.Right+w+Px(8)<=area.Right){x=a.Right+Px(8);y=a.Top;}
        else if(a.Left-w-Px(8)>=area.Left){x=a.Left-w-Px(8);y=a.Top;}
        else if(y+h>area.Bottom)y=a.Bottom-h-Px(46);
        if(keep){x=current.X;y=current.Y;}
        placed=true;
        SetWindowPos(hwnd,0,Math.Clamp(x,area.Left,area.Right-w),
            Math.Clamp(y,area.Top,area.Bottom-h),w,h,0x14);
    }
    private async void Load(){
        try{
            await view.EnsureCoreWebView2Async(studio.SheetEnvironment);
            if(finished)return;
            var core=view.CoreWebView2;
            core.Settings.IsNonClientRegionSupportEnabled=true;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreDevToolsEnabled=App.TestRunUsesIsolatedData;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            detach=studio.SheetMedia(core);
            core.WebMessageReceived+=Receive;
            core.ProcessFailed+=(_,e)=>{
                if(!finished&&e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited){ready=false;host.Event("error",new{});Finish();}
            };
            page=new EmbeddedWebPage(core,pagePath:"/widget-sheet.html");
            page.Navigate();
        }catch(Exception ex){
            App.Trace("Desktop editor: "+ex.GetType().Name);
            if(!finished){host.Event("error",new{});Finish();}
        }
    }
    internal object Inspect(JsonElement args){
        if(!App.TestRunUsesIsolatedData)throw new InvalidOperationException();
        if(revealed&&args.TryGetProperty("move",out var move)&&move.GetBoolean()){
            var area=Screen.FromHandle(hwnd).WorkingArea;
            SetWindowPos(hwnd,0,area.Left+96,area.Top+84,0,0,0x15);
        }
        GetWindowRect(hwnd,out var b);
        return new{revealed,ready,x=b.X,y=b.Y,width=b.Right-b.X,height=b.Bottom-b.Y};
    }
    internal void Finish(){if(!finished){finished=true;Close();}}
    internal void Reply(JsonElement reply){
        if(!finished)view.CoreWebView2?.PostWebMessageAsJson(reply.GetRawText());
    }
    private async void Receive(object? sender,CoreWebView2WebMessageReceivedEventArgs e){
        if(finished||page?.Accepts(e)!=true)return;
        string id="";
        try{
            using var doc=JsonDocument.Parse(e.WebMessageAsJson);
            var msg=doc.RootElement;
            id=msg.GetProperty("id").GetString()!;
            var method=msg.GetProperty("method").GetString();
            var args=msg.GetProperty("args");
            object result=true;
            switch(method){
                case "sheetOpen":ready=true;host.Event("sheet",new {id,method,args=request});return;
                case "sheetPlan" or "sheetEntry" or "sheetAssets" or "sheetClock":
                    host.Event("sheet",new {id,method,args});return;
                case "sheetReady":Reveal();break;
                case "sheetHeight":Place(args.GetProperty("height").GetInt32());break;
                case "sheetClose":Finish();return;
                case "journalVoice":
                    speaking=true;
                    try{result=await studio.SheetVoice(args.GetProperty("language").GetString()=="en"?"en":"zh",args.GetProperty("probe").GetBoolean(),IsActive);}
                    finally{speaking=false;}
                    break;
                case "journalVoiceStop":if(speaking)studio.EndSheetVoice();break;
                default:throw new ArgumentException();
            }
            if(!finished)view.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new{id,result},WidgetHost.Json));
        }catch(Exception ex){
            App.Trace("Widget sheet: "+ex.GetType().Name);
            if(!finished)view.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new{id,error="Editor unavailable"}));
        }
    }
}
