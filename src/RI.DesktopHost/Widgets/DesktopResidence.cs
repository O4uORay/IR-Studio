using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;

namespace RI.DesktopHost;

// Observe only foreground changes. Reassert visible widgets after the desktop
// comes forward. Never show a user-hidden window or activate the studio.
internal sealed class DesktopResidence : IDisposable
{
    private delegate void WinEvent(nint hook,uint code,nint h,int obj,int child,uint thread,uint time);
    [DllImport("user32")] private static extern nint SetWinEventHook(uint low,uint high,nint module,WinEvent call,uint pid,uint tid,uint flags);
    [DllImport("user32")] private static extern bool UnhookWinEvent(nint hook);
    [DllImport("user32")] private static extern nint GetShellWindow();
    [DllImport("user32")] private static extern nint GetForegroundWindow();
    [DllImport("user32",CharSet=CharSet.Unicode)] private static extern int GetClassName(nint h,StringBuilder text,int max);
    [DllImport("user32")] private static extern bool IsIconic(nint h);
    [DllImport("user32")] private static extern bool ShowWindow(nint h,int cmd);
    [DllImport("user32")] private static extern bool SetWindowPos(nint h,nint z,int x,int y,int w,int height,uint flags);
    [DllImport("user32")] internal static extern int GetWindowLongW(nint h,int index);
    [DllImport("user32")] internal static extern int SetWindowLongW(nint h,int index,int style);
    private readonly WinEvent callback;
    private readonly DispatcherTimer settle=new(){Interval=TimeSpan.FromMilliseconds(220)};
    private readonly Action restore;
    private nint hook;
    internal DesktopResidence(Action restore){
        this.restore=restore;
        callback=Foreground;
        settle.Tick+=(_,_)=>{settle.Stop();if(hook!=0&&Desktop(GetForegroundWindow()))restore();};
    }
    internal void Watch(bool visible){
        if(visible&&hook==0&&!App.TestRunUsesIsolatedData)hook=SetWinEventHook(3,3,0,callback,0,0,0);
        if(!visible)Dispose();
    }
    internal static bool Desktop(nint h){
        if(h==0)return false;
        if(h==GetShellWindow())return true;
        var name=new StringBuilder(48);
        GetClassName(h,name,name.Capacity);
        return name.ToString() is "WorkerW" or "Progman";
    }
    private void Foreground(nint token,uint code,nint h,int obj,int child,uint thread,uint time){
        if(hook!=0&&Desktop(h)){settle.Stop();settle.Start();}
    }
    internal static void Raise(Window win){
        if(!win.IsVisible)return;
        var h=new WindowInteropHelper(win).Handle;
        if(h==0)return;
        if(IsIconic(h))ShowWindow(h,4); // SW_SHOWNOACTIVATE
        SetWindowPos(h,win.Topmost?-1:0,0,0,0,0,0x0013);
    }
    public void Dispose(){
        settle.Stop();
        if(hook!=0){UnhookWinEvent(hook);hook=0;}
    }
}
