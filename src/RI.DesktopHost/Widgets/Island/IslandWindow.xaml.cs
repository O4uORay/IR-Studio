using System.Globalization;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using Brush=System.Windows.Media.Brush;
using Color=System.Windows.Media.Color;
using Point=System.Windows.Point;
using RectPx=System.Drawing.Rectangle;
using Screen=System.Windows.Forms.Screen;
using HorizontalAlignment=System.Windows.HorizontalAlignment;
using VerticalAlignment=System.Windows.VerticalAlignment;

namespace RI.DesktopHost;

internal sealed record IslandOptions
{
    public string View {get;init;}="all";
    public bool Seconds {get;init;}
    public bool Date {get;init;}
    public bool Weekday {get;init;}
    public bool Hour12 {get;init;}
    public bool Progress {get;init;}=true;
    public bool Lyrics {get;init;}
    public bool HideDone {get;init;}
    public bool SortDone {get;init;}=true;
    public bool Duck {get;init;}
    public bool AvoidFull {get;init;}=true;
    public bool FullSound {get;init;}=true;
    public bool AtStart {get;init;}=true;
    public bool Quiet {get;init;}
    public string From {get;init;}="23:00";
    public string Until {get;init;}="07:00";
    public string Tone {get;init;}="dark";
}
internal partial class IslandWindow:Window
{
    private readonly WidgetHost host;
    private WidgetSpec spec;
    private IslandOptions options=new();
    private readonly DispatcherTimer tick=new(),hover=new(),feedback=new();
    private bool english,expanded,held,closed,dragged,quiet;
    private WidgetSkin? skin;
    private double motion=1;
    private int generation;
    private nint hwnd;
    private Point? down;
    private string T(string zh,string en)=>IRSnap.InterfaceLanguage.Text(zh,en);
    private static Brush Paint(string color)=>new SolidColorBrush((Color)System.Windows.Media.ColorConverter.ConvertFromString(color));
    private static Visibility ShowIf(bool yes)=>yes?Visibility.Visible:Visibility.Collapsed;
    private static string Get(JsonElement value,string key)=>value.ValueKind==JsonValueKind.Object&&value.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
    [StructLayout(LayoutKind.Sequential)]private struct Box{public int L,T,R,B;}
    [DllImport("user32")]private static extern nint GetForegroundWindow();
    [DllImport("user32")]private static extern bool GetWindowRect(nint window,out Box rect);
    [DllImport("user32")]private static extern bool SetWindowPos(nint window,nint after,int x,int y,int w,int h,uint flags);
    private RectPx Bounds(){
        GetWindowRect(hwnd,out var r);
        return RectPx.FromLTRB(r.L,r.T,r.R,r.B);
    }
    internal IslandWindow(WidgetHost owner, WidgetSpec item)
    {
        host=owner;spec=item;
        InitializeComponent();
        Cat.Data=Geometry.Parse(BrandLogo06.CombinedPath);
        SourceInitialized+=(_,_)=>{
            hwnd=new WindowInteropHelper(this).Handle;
            HwndSource.FromHwnd(hwnd)?.AddHook(Hook);Pass(false);Place(spec.Bounds);
        };
        Closing+=(_,e)=>{if(!closed){e.Cancel=true;Dispatcher.BeginInvoke(new Action(()=>host.Control("hide",spec.Id)));}};
        SetupLock();
        Head.MouseLeftButtonDown+=(_,e)=>{down=e.GetPosition(this);dragged=false;Head.CaptureMouse();};
        Head.MouseMove+=(_,e)=>{
            if(down is not Point p||e.LeftButton!=System.Windows.Input.MouseButtonState.Pressed||spec.Mode!="free")return;
            if((p-e.GetPosition(this)).Length<5)return;
            down=null;dragged=true;Head.ReleaseMouseCapture();
            try{DragMove();}catch(InvalidOperationException){}
            Place(Bounds(),true);
        };
        Head.MouseLeftButtonUp+=(_,_)=>{
            Head.ReleaseMouseCapture();
            if(down!=null&&!dragged){
                held=!held;
                Expand(held);
            }
            down=null;
        };
        Head.MouseRightButtonUp+=(_,_)=>Manage();
        hover.Tick+=(_,_)=>{
            hover.Stop();
            if(!held&&!HasAlert)Expand(inside);
        };
        feedback.Interval=TimeSpan.FromMilliseconds(1400);
        feedback.Tick+=(_,_)=>{feedback.Stop();UpdateClock();};
        tick.Tick+=(_,_)=>UpdateClock();
        IsVisibleChanged+=(_,_)=>{
            ApplyLock();
            if(IsVisible)UpdateClock();
            else {tick.Stop();hover.Stop();feedback.Stop();AnimateBars(false);held=false;Expand(false);}
        };
        Preferences.Click+=(_,_)=>Manage();
        Fold.Click+=(_,_)=>{held=false;Expand(false);};
        Add.Click+=(_,_)=>host.OpenSheet(spec.Id,DatePage?page:"event",day:focusDay);
        SetupPages();
        SetupPlayer();
        SetupReminders();
        Configure(item);
    }
    internal void Collapse(){
        held=false;
        Expand(HasAlert);
    }
    private void Manage()=>host.Event("manage",new{id=spec.Id},true);
    private nint Hook(nint h,int msg,nint wp,nint lp,ref bool handled){
        if(msg==0x112&&(((int)wp&0xfff0)==0xf020 || Locked&&((int)wp&0xfff0) is 0xf000 or 0xf010)){handled=true;return 0;}
        if(msg==0x21&&!Deck.IsMouseOver){handled=true;return 3;} // MA_NOACTIVATE
        if(msg==0x84){
            var pt=PointFromScreen(new Point((short)(long)lp,(short)((long)lp>>16)));
            var rect=new Rect(Shell.TranslatePoint(new Point(),this),Shell.RenderSize);
            if(!rect.Contains(pt)||Locked&&!IsMouseCaptureWithin&&!Interactive(pt)){handled=true;return -1;}
        }
        if(msg==0x7e || msg==0x1a&&wp==47)
            Dispatcher.BeginInvoke(new Action(()=>{if(!closed)Place(Bounds());}));
        return 0;
    }
    internal void Place(RectPx wanted,bool snap=false){
        if(hwnd==0)return;
        var r=Bounds();
        var area=(wanted.IsEmpty?Screen.PrimaryScreen!:Screen.FromRectangle(wanted)).WorkingArea;
        var scale=VisualTreeHelper.GetDpi(this).DpiScaleX;
        int edge=(int)(10*scale), threshold=(int)(32*scale);
        var x=wanted.IsEmpty?area.Left+(area.Width-r.Width)/2:wanted.Left;
        var y=wanted.IsEmpty?area.Top+edge:wanted.Top;
        var bottom=area.Bottom-r.Height;
        var right=area.Right-r.Width;
        if(snap){
            if(x<area.Left+threshold)x=area.Left+edge;
            if(x>right-threshold)x=right-edge;
            if(y<area.Top+threshold)y=area.Top+edge;
            if(y>bottom-threshold)y=bottom-edge;
            if(Math.Abs(x+r.Width/2-area.Left-area.Width/2)<threshold)x=area.Left+(area.Width-r.Width)/2;
        }
        x=Math.Clamp(x,area.Left,Math.Max(area.Left,right));
        y=Math.Clamp(y,area.Top,Math.Max(area.Top,bottom));
        Shell.HorizontalAlignment=x<=area.Left+threshold?HorizontalAlignment.Left:x>=right-threshold?HorizontalAlignment.Right:HorizontalAlignment.Center;
        Shell.VerticalAlignment=y>=bottom-threshold?VerticalAlignment.Bottom:VerticalAlignment.Top;
        SetWindowPos(hwnd,0,x,y,0,0,0x15);
        host.Moved(spec.Id,Bounds());
    }
    private void QueueHover(bool enter){
        hover.Stop();
        if(held||HasAlert||!IsVisible)return;
        hover.Interval=TimeSpan.FromMilliseconds(enter?140:440);hover.Start();
    }
    private double CompactWidth=>Math.Min(342,222+(Locked?28:0)+(options.Seconds?20:0)+(options.Hour12?20:0)+(options.Date||options.Weekday?42:0));
    private void Expand(bool open,bool immediately=false){
        hover.Stop();
        bool changingState=open!=expanded;
        expanded=open;
        Chevron.Content=open?"\uE70E":"\uE70D";
        Chevron.ToolTip=open?T("收起","Collapse"):T("展开","Expand");
        if(open&&page!="home"&&!pageReady&&!pageRequested)RequestPage();
        var revision=++generation;
        if(open)ContentStack.Visibility=Visibility.Visible;
        // A notification opens only the alert. Hover previews controls. Click pins the full sheet.
        bool minimal=HasAlert;
        // Fix the content measure during the transition: only the clip and the header change.
        ContentStack.Width=minimal?272:300;
        UpdatePages(minimal);
        List.MaxHeight=held?hasMusic?150:175:90;
        if(open&&List.Visibility==Visibility.Visible&&Rows.Children.Count==0)BuildRows(DateTimeOffset.Now.ToUnixTimeMilliseconds());
        ContentStack.Measure(new System.Windows.Size(330,double.PositiveInfinity));
        var height=open?Math.Min(416,Math.Max(111,ContentStack.DesiredSize.Height+42)):40;
        var length=TimeSpan.FromMilliseconds(immediately||!IsVisible||motion==0?0:Math.Clamp(motion,.5,1.35)*(changingState?(open?240:185):175));
        void Finish(){
            if(generation!=revision)return;
            if(!open){
                ContentStack.Visibility=Visibility.Collapsed;
                if(page!="home"&&!Deck.HasDraft){
                    host.Event("islandPage",new {id=spec.Id,kind="home",step=0});
                    pageReady=pageRequested=false;
                }
            }
        }
        void Ease(DependencyProperty property,double to,bool finish=false){
            double from=(double)Shell.GetValue(property);
            Shell.BeginAnimation(property,null);Shell.SetValue(property,to);
            if(length==TimeSpan.Zero||Math.Abs(from-to)<.1){if(finish)Finish();return;}
            var animation=new DoubleAnimation(from,to,length){
                EasingFunction=new CubicEase{EasingMode=EasingMode.EaseOut},FillBehavior=FillBehavior.Stop};
            if(finish)animation.Completed+=(_,_)=>Finish();
            Shell.BeginAnimation(property,animation,HandoffBehavior.SnapshotAndReplace);
        }
        Ease(WidthProperty,open?(minimal?302:330):CompactWidth);
        Ease(HeightProperty,height,true);
        ContentStack.BeginAnimation(OpacityProperty,null);
        if(changingState&&length!=TimeSpan.Zero)ContentStack.BeginAnimation(OpacityProperty,new DoubleAnimation(
            open?0:1,open?1:0,TimeSpan.FromMilliseconds(length.TotalMilliseconds*.75)){FillBehavior=FillBehavior.Stop});
        if(IsVisible)UpdateLabel(DateTimeOffset.Now,CultureInfo.GetCultureInfo(IRSnap.InterfaceLanguage.CultureTag));
        ScheduleTick();
    }
    internal void Configure(WidgetSpec item){
        var next=item.Island??new();
        if(options!=next)last=null;
        spec=item;options=next;
        Topmost=HasAlert||item.Top;
        SetColors();Expand(expanded,true);
    }
    private void SetColors(){
        skin?.Apply(this,Shell,spec);
        ApplyLock();
        double scale=Math.Clamp(skin?.Scale??100,90,115)/100d;
        Rows.LayoutTransform=Head.LayoutTransform=scale==1?Transform.Identity:new ScaleTransform(scale,scale);
        DayActions.Margin=skin?.Dense==true?new Thickness(0,2,0,2):new Thickness(0,5,0,5);
    }
    internal void Release(){
        closed=true;pointer.Stop();tick.Stop();hover.Stop();feedback.Stop();AnimateBars(false);
        if(hwnd!=0)HwndSource.FromHwnd(hwnd)?.RemoveHook(Hook);
        Close();
    }
}
