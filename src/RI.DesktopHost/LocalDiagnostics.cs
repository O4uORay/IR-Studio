using System.Collections.Specialized;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using RI.Infrastructure.Data;
using Timer = System.Threading.Timer;

namespace RI.DesktopHost;

internal static class LocalDiagnostics
{
    private static DiagnosticStore? _store;
    private static Timer? _watch;
    private static long _lastPulse, _sample;
    private static int _stallReported, _fatal;
    private static DispatcherTimer? _beat;
    private static bool _hasFrame, _startedReact;
    private static string Text(string zh, string en) => global::IRSnap.InterfaceLanguage.Text(zh,en);

    internal static void Begin(string dataDirectory)
    {
        var service = new DiagnosticStore(dataDirectory);
        try
        {
            service.Begin();
            _store=service;
            service.Mark(DiagnosticArea.App);
            AppDomain.CurrentDomain.UnhandledException += Unhandled;
        }
        catch { try { service.Dispose(); } catch { } }
    }

    internal static void End()
    {
        _watch?.Dispose();
        _beat?.Stop();
        AppDomain.CurrentDomain.UnhandledException -= Unhandled;
        try { Interlocked.Exchange(ref _store,null)?.End(Volatile.Read(ref _fatal)==0); } catch { }
    }

    private static void Unhandled(object sender,UnhandledExceptionEventArgs e)
    {
        // Do not suppress the original exception or restart the application.
        Interlocked.Exchange(ref _fatal,1);
        TryRecord(DiagnosticSignal.ManagedCrash,DiagnosticArea.App,e.ExceptionObject as Exception,true);
    }

    private static void TryRecord(DiagnosticSignal signal,DiagnosticArea area,Exception? error,bool warn)
    {
        try { _store?.Record(signal,area,error,warn); } catch { /* Diagnostics must not recursively fail. */ }
    }

    internal static void Fault(DiagnosticSignal signal,DiagnosticArea area,Exception? error=null,bool warn=true)
    {
        if (_store==null) return;
        if (error is OperationCanceledException) return;
        if (error is Microsoft.Data.Sqlite.SqliteException or DataSafetyException) signal=DiagnosticSignal.Database;
        else if (error is IOException or UnauthorizedAccessException) signal=DiagnosticSignal.Storage;
        if (warn) TryRecord(signal,area,error,true);
        else _=Task.Run(()=>TryRecord(signal,area,error,false));
    }

    internal static void StartupFailure(Exception? ex=null) =>
        Fault(_startedReact && !_hasFrame ? DiagnosticSignal.FirstFrame : DiagnosticSignal.Startup, DiagnosticArea.Workspace,ex);

    internal static void RendererReady(string runtime) => _store?.Renderer(runtime);
    internal static void ReactReady() => _startedReact=true;

    internal static void FrameReady()
    {
        _hasFrame=true;
        if (_store==null || _beat!=null) return;
        _lastPulse=_sample=Environment.TickCount64;
        _beat=new DispatcherTimer(DispatcherPriority.Normal){Interval=TimeSpan.FromSeconds(5)};
        _beat.Tick+=(_,_)=>{Interlocked.Exchange(ref _lastPulse,Environment.TickCount64);Interlocked.Exchange(ref _stallReported,0);};
        _beat.Start();
        _watch=new Timer(_=>
        {
            var now=Environment.TickCount64;
            var delta=now-Interlocked.Exchange(ref _sample,now);
            // Sleep/resume or a stopped sampling thread is not evidence of a blocked UI.
            if(delta>15000){Interlocked.Exchange(ref _lastPulse,now);return;}
            if(now-Interlocked.Read(ref _lastPulse)>60000 && Interlocked.Exchange(ref _stallReported,1)==0)
                TryRecord(DiagnosticSignal.HostSlow,DiagnosticArea.Workspace,null,false);
        },null,5000,5000);
    }

    internal static void RendererFault(CoreWebView2ProcessFailedKind kind)
    {
        switch(kind)
        {
            case CoreWebView2ProcessFailedKind.BrowserProcessExited:
                Fault(DiagnosticSignal.BrowserExit,DiagnosticArea.Workspace);break;
            case CoreWebView2ProcessFailedKind.RenderProcessExited:
                Fault(DiagnosticSignal.RendererExit,DiagnosticArea.Workspace);break;
            case CoreWebView2ProcessFailedKind.RenderProcessUnresponsive:
                Fault(DiagnosticSignal.RendererSlow,DiagnosticArea.Workspace,warn:false);break;
        }
    }

    internal static DiagnosticArea? Operation(string method)
    {
        var area = method switch {
            "getSnapshot" or "refreshSnapshot" or "rescanLibrary" or "addLibraryFolder" or "previewDrop" or "previewFolder" or "confirmImport" => DiagnosticArea.Library,
            "cutSave" or "cutProbe" or "cutOpen" or "openCutWindow" => DiagnosticArea.Cut,
            "openPrismWindow" or "imageEditorSave" or "imageEditorExport" or "cutoutRun" => DiagnosticArea.Prism,
            "sketchbookExportPng" or "sketchbookSavePage" => DiagnosticArea.Drawing,
            "saveUiSettings" or "mediaCacheClear" => DiagnosticArea.Storage,
            "irSyncStart" or "irSyncStop" => DiagnosticArea.Phone,
            "app:ready" => DiagnosticArea.Workspace,
            _ => (DiagnosticArea?)null
        };
        if(area.HasValue)_store?.Mark(area.Value);
        return area;
    }

    internal static async Task<object> RequestAsync(JsonElement args)
    {
        var action=args.TryGetProperty("action",out var op)?op.GetString():null;
        var id=args.TryGetProperty("id",out var raw)?raw.GetString()??"":"";
        var store=_store;
        try
        {
            if(store==null)throw new IOException();
            switch(action)
            {
                case "status":return await Task.Run(()=>store.ListReports());
                case "ack":return await Task.Run(()=>{store.Acknowledge(id);return store.ListReports();});
                case "generate":return await Task.Run(()=>{
                    var record=store.Record(DiagnosticSignal.Manual,DiagnosticArea.App,null,false);
                    return new {id=record!.Id,state=store.ListReports()};
                });
                case "clear":return await Task.Run(()=>store.ListReports(clear:true));
                case "copy":
                    var path=await Task.Run(()=>store.CheckedPath(id));
                    if(App.TestRunUsesIsolatedData)return new {copied=false};
                    try
                    {
                        await System.Windows.Application.Current.Dispatcher.InvokeAsync(()=>
                            System.Windows.Clipboard.SetFileDropList(new StringCollection{path}));
                        return new {copied=true};
                    }
                    catch { return new {copied=false}; }
                case "folder":
                    if(!App.TestRunUsesIsolatedData)
                        Process.Start(new ProcessStartInfo(store.Folder){UseShellExecute=true})?.Dispose();
                    return true;
                case "webError":
                    Fault(DiagnosticSignal.WebError,DiagnosticArea.Workspace,warn:false);
                    return true;
                default:throw new InvalidOperationException();
            }
        }
        catch
        {
            throw new InvalidOperationException(Text("本地诊断不可用，请检查存储空间和目录权限。","Local diagnostics unavailable. Check disk space and folder permissions."));
        }
    }
}
