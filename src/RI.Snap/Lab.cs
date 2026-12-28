#if LAB
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Text.Json;
namespace IRSnap;

static class Lab
{
    [DllImport("user32")]static extern nint GetThreadDesktop(uint id);
    [DllImport("kernel32")]static extern uint GetCurrentThreadId();
    [DllImport("user32",CharSet=CharSet.Unicode)]static extern bool GetUserObjectInformation(nint h,int i,System.Text.StringBuilder s,int n,out int needed);
    [DllImport("user32")]static extern bool PostMessage(nint h,int m,nint w,nint l);
    internal static nint Source;
    static void Check(bool ok,string reason){if(!ok)throw new Exception(reason+" "+Marshal.GetLastWin32Error());}
    [STAThread]static void Main()
    {
        try
        {
            var name=new System.Text.StringBuilder(160);
            Check(GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()),2,name,320,out _) && name.ToString().StartsWith("IRPerf") && name.Length==38,"test desktop only");
            File.AppendAllText("lab-run.log","hidden desktop + memory DIB sink\n");
            ApplicationConfiguration.Initialize();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            using var form=new Target();
            Application.Run(form);
        }
        catch(Exception e){File.AppendAllText("lab-run.log",e.ToString());Environment.ExitCode=1;}
    }
    sealed class Target:Form
    {
        readonly Panel panel=new(){Bounds=new(125,125,720,440),BackColor=Color.DarkOrange};
        readonly TaskCompletionSource<bool>[] turns=Enumerable.Range(0,32).Select(_=>new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously)).ToArray();
        int count;
        readonly List<double[]> samples=[];
        readonly Point p=new(341,246);
        readonly Rectangle screen=new(0,0,1440,900);
        Stopwatch watch=new();
        public Target()
        {
            StartPosition=FormStartPosition.Manual;FormBorderStyle=FormBorderStyle.None;
            Bounds=screen;BackColor=Color.RoyalBlue;Controls.Add(panel);AutoScaleMode=AutoScaleMode.None;
        }
        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);Source=Handle;Bounds=screen;
            await Task.Delay(170);
            Check(Native.RegisterHotKey(Handle,611,0x4007,0x87),"hotkey");
            Check(!Native.RegisterHotKey(panel.Handle,612,0x4007,0x87),"conflict");
            var proc=Process.GetCurrentProcess();
            object Stat(){proc.Refresh();return new{working=proc.WorkingSet64,privateBytes=proc.PrivateMemorySize64,handles=proc.HandleCount,gdi=GetGuiResources(proc.Handle,0),user=GetGuiResources(proc.Handle,1),cpu=proc.TotalProcessorTime.TotalMilliseconds};}
            var baseline=Stat();
            for(int i=0;i<turns.Length;i++)
            {
                watch=Stopwatch.StartNew();
                Check(PostMessage(Handle,Native.HotKey,611,0x870006),"trigger");
                await turns[i].Task.WaitAsync(TimeSpan.FromSeconds(6));await Task.Delay(50);
            }
            Native.UnregisterHotKey(Handle,611);
            Check(Native.RegisterHotKey(panel.Handle,612,0x4007,0x87),"release");
            Native.UnregisterHotKey(panel.Handle,612);
            using(var sheet=new Overlay(IRSnap.Capture.Gdi(screen,Handle),screen,(_,_)=>{})){
                sheet.Begin(p);
                sheet.Press(new(100,84));sheet.MoveTo(new(512,351));sheet.Release(new(512,351));
                Check(sheet.Area==new Rectangle(100,84,412,267),"free");
                sheet.Press(new(250,200));sheet.MoveTo(new(280,230));sheet.Release(new(280,230));
                Check(sheet.Area==new Rectangle(130,114,412,267),"move");
                sheet.Press(new(542,381));sheet.MoveTo(new(563,410));sheet.Release(new(563,410));
                Check(sheet.Area.Size==new Size(433,296),"resize");
                sheet.TestEdit();
                sheet.FullImage=new Bitmap(2880,1800);
                using var full=sheet.Render(true);Check(full.Size==new Size(1200,840),"native pixels");
                sheet.Close();
            }
            await Measure();
            foreach(var route in new[]{"Esc","right","dispose","save","pin"})
            {
                string done="";
                using var f=new Overlay(IRSnap.Capture.Gdi(screen,Source),screen,(_,id)=>done=id);
                f.Begin(p);f.Press(p);f.MoveTo(new(490,435));f.Update();
                if(route is "pin" or "save")f.Release(new(490,435));
                f.TestClose(route);
                Check(f.IsDisposed&&f.CleanExit&&(route is not ("pin" or "save")||route==done),route);
                File.AppendAllText("lab-run.log","clean "+route+"\n");
            }
            await Extras(this);
            GC.Collect();GC.WaitForPendingFinalizers();
            await Task.Delay(2500);var before=Stat();await Task.Delay(3000);var after=Stat();
            File.WriteAllText("metrics.json",JsonSerializer.Serialize(new{samples,baseline,before,after},new JsonSerializerOptions{WriteIndented=true}));
            Close();
        }
        static async Task Measure()
        {
            using var scene=IRSnap.Capture.Gdi(new(0,0,1440,900),Source);
            foreach(var dims in new[]{new Size(1440,900),new Size(2560,1440)})
            {
                using var canvas=new Overlay(new Bitmap(scene,dims),new(Point.Empty,dims),(_,_)=>{});
                canvas.Begin(new Point(220,215));
                canvas.Update();
                var times=new List<double>();var gaps=new List<double>();var bytes=new List<long>();
                var items=new List<string>();
                for(int j=0;j<32;j++)
                {
                    var a=new Point(60+j,48+j);
                    canvas.Press(a);
                    long last=Stopwatch.GetTimestamp(),start=last;
                    for(int i=0;i<12;i++)
                    {
                        if(j<4)
                        {
                            // Pace input only. Measure completion-to-completion, never the requested sleep.
                            while(Stopwatch.GetElapsedTime(start).TotalMilliseconds<(i+1)*1000d/60)Thread.SpinWait(32);
                        }
                        var dest=new Point(dims.Width/2+i*30+j,dims.Height/2+i*15);
                        var mem=GC.GetAllocatedBytesForCurrentThread();var stamp=Stopwatch.GetTimestamp();
                        canvas.MoveTo(dest);canvas.Update();
                        times.Add(Stopwatch.GetElapsedTime(stamp).TotalMilliseconds);
                        bytes.Add(GC.GetAllocatedBytesForCurrentThread()-mem);
                        if(j<4)
                        {
                            if(i>0)gaps.Add(Stopwatch.GetElapsedTime(last).TotalMilliseconds);
                            last=Stopwatch.GetTimestamp();
                        }
                    }
                    canvas.Release(new(dims.Width/2+330+j,dims.Height/2+165));canvas.Update();
                    items.Add($"{canvas.Cursor==Cursors.Cross}/{canvas.Capture}");
                    Check(canvas.Cursor!=Cursors.Cross&&!canvas.Capture,"cursor after drag");
                    await Task.Delay(5);
                }
                canvas.Close();
                File.WriteAllText("drag"+dims.Width+".json",JsonSerializer.Serialize(new{times,gaps,bytes,items}));
            }
        }
        [DllImport("user32")]static extern int GetGuiResources(nint proc,int code);
        protected override void WndProc(ref Message m)
        {
            if(m.Msg==Native.HotKey&&m.WParam==611){Run();return;}
            base.WndProc(ref m);
        }
        async void Run(){try{await Sample();}catch(Exception ex){turns[count].TrySetException(ex);}} async Task Sample()
        {
            var bmp=await IRSnap.Capture.Take(screen,0,Engine.Auto,false);
            using var sheet=new Overlay(bmp,screen,(_,_)=>{});
            sheet.Begin(p);
            double opened=watch.Elapsed.TotalMilliseconds;
            watch.Restart();sheet.MoveTo(new(50,50));sheet.Update();
            Check(sheet.Area==screen,"top-level target "+sheet.Area);
            sheet.MoveTo(p);sheet.Update();
            var highlight=watch.Elapsed.TotalMilliseconds/2;
            Check(sheet.Area==panel.Bounds,"child target "+sheet.Area);
            sheet.Press(p);sheet.Release(p);sheet.Update();
            Check(sheet.Selected&&!sheet.IsDisposed,"single click");
            watch.Restart();sheet.Press(p,2);
            double copied=watch.Elapsed.TotalMilliseconds;
            Check(sheet.IsDisposed&&sheet.CleanExit,"double-click finish");
            using var result=Native.MemoryCopy;Native.MemoryCopy=null;
            Check(result?.Size==panel.Size,"clipboard size");
            var px=result!.GetPixel(100,100);
            Check(px.R==255&&px.G==140&&px.B==0,"clipboard color "+px);
            if(count==0)
            {
                File.AppendAllText("lab-run.log","DIB matches panel\n");
                using var free=new Overlay(IRSnap.Capture.Gdi(screen,Handle),screen,(_,_)=>{});
                free.Begin(p);free.Press(new(15,15));free.MoveTo(new(205,117));free.Release(new(205,117));
                free.Press(new(40,55),2);
                using var test=Native.MemoryCopy;Native.MemoryCopy=null;
                Check(test?.Size==new Size(190,102),"double-click inside selection");
            }
            samples.Add([opened,highlight,copied]);
            turns[count++].SetResult(true);
        }
    }
    [DllImport("user32")]static extern int GetGuiResources(nint proc,int code); static async Task Extras(Form owner)
    {
        Options.Root=Path.Combine(Environment.CurrentDirectory,"LabSettings");
        var prior=Native.GetForegroundWindow();
        using(var quick=await IRSnap.Capture.Take(owner.Bounds,0,Engine.BitBlt,true))
        {
            var file=await Task.Run(()=>Files.Export(quick,Options.Root));
            using var stored=Files.Open(file);
            Check(stored.GetPixel(205,218).R==255&&Native.GetForegroundWindow()==prior,"silent");
            File.AppendAllText("lab-run.log","silent export ok, foreground unchanged, "+IRSnap.Capture.Last+"\n");
        }
        using(var keys=new Bindings(owner.Handle))
        {
            Options a=new();a.KeysById["capture"]=new(Keys.Control|Keys.Alt|Keys.Shift|Keys.F24);
            keys.Apply(a);
            Check(Options.Load().Match("全局",a.KeysById["capture"].Key)=="capture","save");
            Options conflict=Options.Load();conflict.KeysById["paste"]=a.KeysById["capture"];
            bool bad=false;try{keys.Apply(conflict);}catch{bad=true;}
            Check(bad,"duplicate");
            bad=false;conflict.KeysById["paste"]=new(Keys.Alt|Keys.F4);try{keys.Apply(conflict);}catch{bad=true;}
            Check(bad,"reserved");
            using var tmp=new Control();
            Check(Native.RegisterHotKey(tmp.Handle,702,0x4007,0x86),"block");
            conflict.KeysById["capture"]=new(Keys.Control|Keys.Alt|Keys.Shift|Keys.F23);conflict.KeysById.Remove("paste");
            bad=false;try{keys.Apply(conflict);}catch{bad=true;}
            Check(bad&&!Native.RegisterHotKey(tmp.Handle,703,0x4007,0x87),"keep");
            Native.UnregisterHotKey(tmp.Handle,702);
            keys.Apply(conflict);Check(Native.RegisterHotKey(tmp.Handle,703,0x4007,0x87),"unbind");
            Native.UnregisterHotKey(tmp.Handle,703);
            conflict.KeysById["capture"]=new(Keys.F3,false);keys.Apply(conflict);
            Check(Native.RegisterHotKey(tmp.Handle,704,0x4007,0x86),"disable");Native.UnregisterHotKey(tmp.Handle,704);
            conflict.KeysById["capture"]=new(Keys.None);keys.Apply(conflict);
            Check(Options.Load().KeysById["capture"].Key==Keys.None,"clear");
            using var prefs=new Preferences(keys);
            prefs.Show();prefs.Update();prefs.Close();
        }
        var pins=new List<Pin>();
        var process=Process.GetCurrentProcess();
        void Report(string stage){process.Refresh();File.AppendAllText("pins.log",$"{stage} {process.WorkingSet64} {process.HandleCount} {GetGuiResources(process.Handle,0)} {GetGuiResources(process.Handle,1)}\n");}
        Report("before");
        for(int i=0;i<6;i++){
            var pin=new Pin(Files.Open("marks.png"),null,(_,_)=>{});pins.Add(pin);pin.Show();
            pin.Act("flip");pin.Act("rotate");pin.Act("reset");pin.Act("fold");pin.Act("fold");pin.Act("through");
            Check((Native.GetWindowLongW(pin.Handle,-20)&32)!=0,"through");pin.Recover();
            Check((Native.GetWindowLongW(pin.Handle,-20)&32)==0,"recover");
        }
        Report("six");
        foreach(var pin in pins){pin.Hide();pin.Show();pin.Close();Check(pin.IsDisposed,"pins");}
        Report("closed");
        Options.Current.History=true;
        using(var test=Files.Open("marks.png"))Files.Record(test);
        Check(Files.Items().Any(),"history");Files.Trim(true);Check(!Files.Items().Any()&&File.Exists("marks.png"),"clear history");
        File.AppendAllText("lab-run.log","keys preferences pin history ok\n");
        foreach(var e in new[]{Engine.PrintWindow,Engine.WGC})
        {
            try{using var bm=await IRSnap.Capture.Take(owner.Bounds,Source,e,true);
                File.AppendAllText("lab-run.log",IRSnap.Capture.Last+" "+bm.GetPixel(210,210)+"\n");}
            catch(Exception ex){File.AppendAllText("lab-run.log",ex.Message+"\n");}
        }
    }
}
#endif




