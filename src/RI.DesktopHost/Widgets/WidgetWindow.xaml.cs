using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using RectPx=System.Drawing.Rectangle;
using MonitorArea=System.Windows.Forms.Screen;
using Point=System.Windows.Point;
using Button=System.Windows.Controls.Button;
using Brush=System.Windows.Media.Brush;
using Color=System.Windows.Media.Color;

namespace RI.DesktopHost;

internal partial class WidgetWindow : Window
{
    private readonly WidgetHost hub;
    private readonly int ordinal;
    private WidgetSpec spec;
    private nint handle;
    private bool released,english;
    private WidgetSkin? skin;
    private string T(string zh,string en)=>IRSnap.InterfaceLanguage.Text(zh,en);
    internal bool Countdown=>spec.Kind=="countdown";
    internal bool HasDraft=>Panel.HasDraft;
    internal bool IsClock=>spec.Kind is "anniversary" or "countdown";
    [DllImport("user32.dll")]private static extern int GetWindowLongW(nint h,int index);
    [DllImport("user32.dll")]private static extern int SetWindowLongW(nint h,int index,int value);
    [DllImport("user32.dll")]private static extern bool SetWindowPos(nint h,nint after,int x,int y,int w,int height,uint flags);
    [StructLayout(LayoutKind.Sequential)]private struct Box{public int Left,Top,Right,Bottom;}
    [DllImport("user32.dll")]private static extern bool GetWindowRect(nint h,out Box rect);
    private RectPx BoundsPx(){
        GetWindowRect(handle,out var b);
        return RectPx.FromLTRB(b.Left,b.Top,b.Right,b.Bottom);
    }
    internal WidgetWindow(WidgetHost host,WidgetSpec item,int index)
    {
        hub=host;spec=item;ordinal=index;
        InitializeComponent();
        Header.MouseLeftButtonDown+=(_,e)=>{
            if(spec.Mode!="free"||e.LeftButton!=MouseButtonState.Pressed||e.Handled)return;
            if(e.OriginalSource is DependencyObject child)
                for(var p=child;p!=null && p!=Header;p=VisualTreeHelper.GetParent(p))if(p is Button)return;
            try{DragMove();}catch(InvalidOperationException){}
        };
        ToIsland.Click+=(_,_)=>hub.Control("foldToIsland",spec.Id);
        Pin.Click+=(_,_)=>hub.Control("top",spec.Id);
        Lock.Click+=(_,_)=>hub.Control("lock",spec.Id);
        Dismiss.Click+=(_,_)=>hub.Control("hide",spec.Id);
        Manage.Click+=(_,_)=>hub.Event("manage",new{id=spec.Id},true);
        Panel.Attach(hub,spec);
        SourceInitialized+=(_,_)=>{
            handle=new WindowInteropHelper(this).Handle;
            HwndSource.FromHwnd(handle)?.AddHook(Hook);
            ApplyMode();Restore(spec.Bounds);
        };
        SizeChanged+=(_,_)=>{
            Panel.UpdateSize();
        };
        Closing+=(_,e)=>{if(!released){e.Cancel=true;hub.Control("hide",spec.Id);}};
    }
    private nint Hook(nint hwnd,int message,nint wp,nint lp,ref bool handled)
    {
        if(message==0x112&&((int)wp&0xfff0)==0xf020){handled=true;return 0;}
        if(message==0x84){
            if(spec.Mode=="pass"){handled=true;return -1;}
            if(spec.Mode=="free"){
                var p=PointFromScreen(new Point((short)(long)lp,(short)((long)lp>>16)));
                int edge=DesktopLyrics.Edge(p.X,p.Y,ActualWidth,ActualHeight);
                if(edge!=1){handled=true;return edge;}
            }
        }
        if(message==0x112 && spec.Mode!="free" && ((int)wp&0xfff0) is 0xf000 or 0xf010){handled=true;return 0;}
        if(message==0x232)hub.Moved(spec.Id,BoundsPx());
        if(message==0x7e || message==0x1a && wp==47)
            Dispatcher.BeginInvoke(new Action(()=>{if(!released)Restore(BoundsPx());}));
        return 0;
    }
    internal void Restore(RectPx wanted)
    {
        if(handle==0)return;
        var screen=wanted.IsEmpty?MonitorArea.PrimaryScreen!:MonitorArea.FromRectangle(wanted);
        var area=screen.WorkingArea;
        var scale=VisualTreeHelper.GetDpi(this).DpiScaleX;
        int Px(double n)=>(int)Math.Round(n*scale);
        var w=Math.Min(area.Width,Math.Max(Px(MinWidth),wanted.IsEmpty?Px(328):wanted.Width));
        var h=Math.Min(area.Height,Math.Max(Px(MinHeight),wanted.IsEmpty?Px(spec.Kind=="month"?376:IsClock?228:300):wanted.Height));
        var destination=wanted.IsEmpty?hub.PlaceNew(spec.Id,area,w,h,Px(16),ordinal):wanted;
        var x=destination.X;
        var y=destination.Y;
        SetWindowPos(handle,0,Math.Clamp(x,area.Left,area.Right-w),Math.Clamp(y,area.Top,area.Bottom-h),w,h,0x14);
        hub.Moved(spec.Id,BoundsPx());
    }
    private void ApplyMode()
    {
        if(handle==0)return;
        var style=GetWindowLongW(handle,-20)|0x80;
        SetWindowLongW(handle,-20,spec.Mode=="pass"?style|0x20:style&~0x20);
        Header.Cursor=spec.Mode=="free"?System.Windows.Input.Cursors.SizeAll:System.Windows.Input.Cursors.Arrow;
    }
    internal void Configure(WidgetSpec next){
        var changed=spec.Date!=next.Date||spec.Annual!=next.Annual||spec.Title!=next.Title;
        spec=next;
        Topmost=next.Top;
        ApplyMode();
        UpdateChrome();
        if(changed&&IsClock)Tick();
    }
    internal void Release(){
        released=true;
        if(handle!=0)HwndSource.FromHwnd(handle)?.RemoveHook(Hook);
        Close();
    }
    internal void Tick()=>Panel.Tick();
    internal void Saved(bool success)=>Panel.Saved(success);
    internal void Render(JsonElement data){
        english=data.GetProperty("english").GetBoolean();
        skin=WidgetSkin.Read(data);
        Panel.Configure(spec,english,skin);
        if(Panel.Render(data))UpdateChrome();
    }
    internal void RefreshLanguage(){ Panel.RefreshLanguage(); UpdateChrome(); }
    private void UpdateChrome(){
        Heading.Text=spec.Title.Length>0?spec.Title:Panel.LinkedTitle()??(spec.Kind switch{
            "month"=>T("月历","Calendar"),"agenda"=>T("今日日程","Today"),"todo"=>T("待办清单","Tasks"),
            "notes"=>T("随手记","Notes"),"anniversary"=>T("纪念日","Anniversary"),_=>T("倒计时","Countdown")});
        Title="IR · "+Heading.Text;
        skin?.Apply(this,PanelFrame,spec);
        PanelFrame.Padding=skin?.Dense==true?new Thickness(9,6,9,8):new Thickness(12,10,12,12);
        ToIsland.Visibility=spec.Kind is "agenda" or "todo"?Visibility.Visible:Visibility.Collapsed;
        ToIsland.ToolTip=T("收进灵动岛","Fold into mini island");
        Pin.ToolTip=spec.Top?T("取消置顶","Unpin"):T("置顶","Always on top");
        Pin.Opacity=spec.Top?1:.58;
        Pin.SetResourceReference(BackgroundProperty,spec.Top?"Tint":"Clear");
        Lock.Content=spec.Mode=="free"?"\uE785":"\uE72E";
        Lock.ToolTip=spec.Mode=="free"?T("锁定布局","Lock layout"):T("解锁","Unlock");
        Dismiss.ToolTip=T("隐藏组件","Hide widget");
        Manage.ToolTip=T("管理小组件","Manage widgets");
        Panel.Configure(spec,english,skin);
    }
}
