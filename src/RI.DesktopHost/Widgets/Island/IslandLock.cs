using System.Windows;
using ButtonBase=System.Windows.Controls.Primitives.ButtonBase;
using ScrollBar=System.Windows.Controls.Primitives.ScrollBar;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Point=System.Windows.Point;

namespace RI.DesktopHost;

internal partial class IslandWindow
{
    // Like desktop lyrics, use layered-window pass-through across applications.
    // A locked window no longer receives mouse-enter, so sample only while locked.
    private readonly DispatcherTimer pointer=new(DispatcherPriority.Background){Interval=TimeSpan.FromMilliseconds(65)};
    private bool inside,passing;
    private bool Locked=>spec.Mode!="free";
    private void RefreshLockLabels(){
        Chevron.ToolTip=expanded?T("收起","Collapse"):T("展开","Expand");
        Padlock.ToolTip=Locked?T("解锁","Unlock"):T("锁定位置，空白处穿透","Lock and pass clicks through the background");
        HideIsland.ToolTip=T("关闭灵动岛","Hide island");
        System.Windows.Automation.AutomationProperties.SetName(HideIsland, (string)HideIsland.ToolTip);
    }
    private void SetupLock(){
        RefreshLockLabels();
        HideIsland.Click+=(_,_)=>host.Control("hide",spec.Id);
        pointer.Tick+=(_,_)=>FollowPointer();
        Padlock.Click+=(_,_)=>host.Control("lock",spec.Id);
        Chevron.Click+=(_,_)=>{held=!expanded;Expand(held);};
        Shell.MouseEnter+=(_,_)=>{if(!Locked)Enter(true);};
        Shell.MouseLeave+=(_,_)=>{if(!Locked)Enter(false);};
    }
    private void Enter(bool value){
        if(inside==value)return;
        inside=value;
        HideIsland.Visibility=ShowIf(value);
        Padlock.Visibility=ShowIf(value||Locked);
        Chevron.Visibility=ShowIf(value||Locked);
        QueueHover(value);
    }
    private void ApplyLock(){
        Padlock.Content=Locked?"\uE72E":"\uE785";
        RefreshLockLabels();
        Head.Cursor=Locked?System.Windows.Input.Cursors.Arrow:System.Windows.Input.Cursors.Hand;
        pointer.IsEnabled=Locked&&IsVisible&&!closed;
        if(hwnd==0)return;
        if(Locked)FollowPointer();
        else{Pass(false);inside=Shell.IsMouseOver;}
        HideIsland.Visibility=ShowIf(inside);
        Padlock.Visibility=Chevron.Visibility=ShowIf(Locked||inside);
    }
    private void Pass(bool value){
        if(hwnd==0)return;
        var style=DesktopResidence.GetWindowLongW(hwnd,-20);
        var target=(value?style|0x20:style&~0x20)|0x80;
        if(style!=target)DesktopResidence.SetWindowLongW(hwnd,-20,target);
        passing=value;
    }
    private bool Interactive(Point pt){
        for(var node=InputHitTest(pt) as DependencyObject;node!=null&&node!=Shell;node=VisualTreeHelper.GetParent(node)){
            if(node is ButtonBase or System.Windows.Controls.Slider or ScrollBar or System.Windows.Controls.TextBox)return true;
            if(node is not Visual)break;
        }
        return false;
    }
    private void FollowPointer(){
        if(hwnd==0||closed||!IsVisible||IsMouseCaptureWithin)return;
        var cursor=System.Windows.Forms.Cursor.Position;
        var pt=PointFromScreen(new Point(cursor.X,cursor.Y));
        bool over=new Rect(Shell.TranslatePoint(new Point(),this),Shell.RenderSize).Contains(pt);
        Enter(over);
        var delay=over?24:80;
        if(pointer.Interval.TotalMilliseconds!=delay)pointer.Interval=TimeSpan.FromMilliseconds(delay);
        Pass(!over||!Interactive(pt));
    }
}
