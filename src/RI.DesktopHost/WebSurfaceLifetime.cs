using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;

namespace RI.DesktopHost;

// Each workbench/viewer owns its own visibility and browser memory hint. Do not
// suspend a WebView: media, synchronization, notifications and IPC must stay live.
internal sealed class WebSurfaceLifetime : IDisposable
{
    private readonly Window window;
    private readonly CoreWebView2 core;
    private readonly Action? trim;
    private readonly DispatcherTimer delay = new(DispatcherPriority.Background)
        { Interval = TimeSpan.FromSeconds(12) };
    private bool? hidden;
    private bool low;
    private bool disposed;

    internal WebSurfaceLifetime(Window window,CoreWebView2 core,Action? trim=null)
    {
        this.window=window;
        this.core=core;
        this.trim=trim;
        window.IsVisibleChanged+=VisibilityChanged;
        window.StateChanged+=StateChanged;
        core.NavigationCompleted+=Navigated;
        core.IsDocumentPlayingAudioChanged+=AudioChanged;
        delay.Tick+=Reduce;
    }

    private bool Hidden => !window.IsVisible || window.WindowState==WindowState.Minimized;
    private void VisibilityChanged(object sender,DependencyPropertyChangedEventArgs args)=>Update();
    private void StateChanged(object? sender,EventArgs args)=>Update();
    private void Navigated(object? sender,CoreWebView2NavigationCompletedEventArgs args)
    {
        if (args.IsSuccess) Update(force:true);
    }
    private void Update(bool force=false)
    {
        if (disposed || (!force && hidden==Hidden)) return;
        hidden=Hidden;
        delay.Stop();
        if (hidden==true) delay.Start();
        else SetTarget(false);
        try
        {
            if (core.Source==EmbeddedWebPage.Origin+"/index.html" || core.Source==EmbeddedWebPage.Origin+"/viewer.html")
                core.PostWebMessageAsJson(hidden==true
                    ? "{\"event\":\"surfaceVisibility\",\"hidden\":true}"
                    : "{\"event\":\"surfaceVisibility\",\"hidden\":false}");
        }
        catch(Exception e) when(e is COMException or InvalidOperationException)
        { App.Trace("Surface visibility: "+e.GetType().Name); }
    }

    private bool PlayingAudio()
    {
        try { return core.IsDocumentPlayingAudio; }
        catch(Exception error) when(error is COMException or InvalidOperationException)
        { return true; }
    }
    private void AudioChanged(object? sender, object args)
    {
        if(disposed || hidden!=true)return;
        delay.Stop();
        if(PlayingAudio()) SetTarget(false);
        else delay.Start();
    }

    private void Reduce(object? sender,EventArgs args)
    {
        delay.Stop();
        if (disposed || !Hidden || PlayingAudio()) return;
        trim?.Invoke();
        SetTarget(true);
    }
    private void SetTarget(bool value)
    {
        if (value==low) return;
        try
        {
            core.MemoryUsageTargetLevel=value ? CoreWebView2MemoryUsageTargetLevel.Low : CoreWebView2MemoryUsageTargetLevel.Normal;
            low=value;
        }
        catch(Exception e) when(e is COMException or InvalidOperationException or NotImplementedException or NotSupportedException)
        { App.Trace("WebView memory hint: "+e.GetType().Name); }
    }

    public void Dispose()
    {
        if(disposed)return;
        disposed=true;
        delay.Stop();
        delay.Tick-=Reduce;
        window.IsVisibleChanged-=VisibilityChanged;
        window.StateChanged-=StateChanged;
        core.NavigationCompleted-=Navigated;
        core.IsDocumentPlayingAudioChanged-=AudioChanged;
    }
}
