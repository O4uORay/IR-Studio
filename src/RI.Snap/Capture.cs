using System.Diagnostics;
using System.ComponentModel;
using System.Drawing.Imaging;
using System.Collections.Concurrent;

namespace IRSnap;
internal enum Engine { Auto, BitBlt, DXGI, WGC, PrintWindow }
internal static class Capture
{
    static readonly ConcurrentDictionary<Engine,byte> busy=new();
    internal static string Last {get;private set;}="";
    internal static Bitmap Gdi(Rectangle r,nint window=0,bool print=false)
    {
        var b=new Bitmap(r.Width,r.Height,PixelFormat.Format32bppRgb);
        try
        {
            using var g=Graphics.FromImage(b);
            var dc=g.GetHdc();
            try
            {
                if(print)
                {
                    if(window==0 || !Native.PrintWindow(window,dc,2))throw new IOException(global::IRSnap.InterfaceLanguage.Text("窗口拒绝绘制", "Window refused capture"));
                }
                else
                {
                    var src=Native.GetDC(window);
                    if(src==0)throw new Win32Exception();
                    try
                    {
                        if(!Native.BitBlt(dc,0,0,r.Width,r.Height,src,r.X,r.Y,0x40CC0020))
                            throw new Win32Exception();
                    }
                    finally{Native.ReleaseDC(window,src);}
                }
            }
            finally{g.ReleaseHdc(dc);}
            return b;
        }
        catch{b.Dispose();throw;}
    }
    internal static async Task<Bitmap> Take(Rectangle r,nint window,Engine preferred,bool silent)
    {
        var log=new List<string>();
        var timer=Stopwatch.StartNew();
        // Window-only providers must never silently widen a request to a whole screen.
        Engine[] plan=window!=0 ? [Engine.WGC,Engine.PrintWindow] :
            silent ? [Engine.DXGI,Engine.WGC,Engine.BitBlt] : [Engine.BitBlt,Engine.DXGI,Engine.WGC];
        if(preferred!=Engine.Auto && plan.Contains(preferred))
            plan=[preferred,..plan.Where(e=>e!=preferred)];
        foreach(var engine in plan)
        {
            if(!busy.TryAdd(engine,0)){log.Add(engine+global::IRSnap.InterfaceLanguage.Text(" 忙", " busy"));continue;}
            var start=timer.ElapsedMilliseconds;
            var operation=Task.Run(async ()=>{
                try
                {
#if LAB
                    if(Lab.Source==0)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无合成窗口", "No composited window"));
                    if(engine==Engine.DXGI)throw new NotSupportedException(global::IRSnap.InterfaceLanguage.Text("独立测试不采集物理输出", "Physical capture disabled for isolated tests"));
                    if(engine==Engine.BitBlt)return Gdi(new Rectangle(Point.Empty,r.Size),Lab.Source);
                    if(engine==Engine.WGC)return await Gpu.Window(r,Lab.Source);
                    return Gdi(r,Lab.Source,true);
#else
                    return engine switch
                    {
                        Engine.DXGI=>Gpu.Duplicate(r),
                        Engine.WGC=>await Gpu.Window(r,window),
                        Engine.PrintWindow=>Gdi(r,window,true),
                        _=>Gdi(r)
                    };
#endif
                }
                finally{busy.TryRemove(engine,out _);}
            });
            string status;
            try
            {
                var img=await operation.WaitAsync(TimeSpan.FromMilliseconds(engine switch {
                    Engine.PrintWindow=>160,Engine.WGC=>260,Engine.DXGI=>150,_=>180}));
                log.Add((global::IRSnap.InterfaceLanguage.English ? $"{engine} {timer.ElapsedMilliseconds-start} ms OK" : $"{engine} {timer.ElapsedMilliseconds-start} ms 成功"));
                Last=string.Join(" → ",log);
                return img;
            }
            catch(TimeoutException)
            {
                status=global::IRSnap.InterfaceLanguage.Text("超时", "Timed out");
                _=operation.ContinueWith(t=>{if(t.IsCompletedSuccessfully)t.Result.Dispose();else _=t.Exception;},TaskScheduler.Default);
            }
            catch(Exception ex){
#if LAB
                File.AppendAllText("engine.log",ex.ToString()+"\n");
#endif
                status=$"{ex.GetType().Name} 0x{ex.HResult:X8}";}
            log.Add($"{engine} {timer.ElapsedMilliseconds-start} ms {status}");
        }
        Last=string.Join(" → ",log);
        throw new IOException(Last);
    }
}
