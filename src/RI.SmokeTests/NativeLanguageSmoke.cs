using System.Text.Json;
using System.Text.RegularExpressions;
using IR.Distribution;
using IRSnap;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class NativeLanguageSmoke
{
    internal static readonly string[] Codes = ["zh","en","zh-Hant","ja"];
    internal static int Run()
    {
        using var run = TestRunDirectory.Create("native-languages");
        InterfaceLanguage.Initialize(run.Root);
        static string Slots(string input) => string.Join(",",Regex.Matches(input,@"\{\d+\}").Select(m=>m.Value).Order());
        foreach(var code in Codes)
        {
            if (InterfaceLanguage.Save(code) != code) throw new InvalidOperationException("Save language");
            InterfaceLanguage.Reload();
            if (InterfaceLanguage.Code != code || InterfaceLanguage.ReadProfile(run.Root) != code)
                throw new InvalidOperationException("Reload language "+code);
            foreach(var (source,row) in NativeStrings.Rows)
            {
                string value=NativeStrings.Get(source);
                if(string.IsNullOrWhiteSpace(value) || value.Contains('\uFFFD') || Slots(value)!=Slots(source)
                    || value.Count(c=>c=='|')!=source.Count(c=>c=='|'))
                    throw new InvalidDataException($"Catalog {code}: {source} => {value}");
            }
            foreach(var command in IRSnap.Options.Commands)
                if (!NativeStrings.Rows.ContainsKey(command.SourceTitle) || !NativeStrings.Rows.ContainsKey(command.Scope))
                    throw new InvalidDataException(command.Id);
            foreach (var key in new[]{"打开 IR Studio","上一首","播放","暂停","下一首","完全退出","笔记本提醒","打开 IR Studio 查看提醒","IR 查看器"})
                if(!NativeStrings.Rows.ContainsKey(key))throw new InvalidDataException(key);
            Console.WriteLine($"NATIVE_LANG={code} rows={NativeStrings.Rows.Count} tray={NativeStrings.Get("完全退出")} prompt={NativeStrings.Get("笔记本提醒")}");
        }
        Console.WriteLine("NATIVE_LANGUAGES=PASS");
        return 0;
    }
}

internal sealed partial class PhotoWallSmoke
{
    private async Task VerifyNativeLanguage(MainWindow host)
    {
        if(!App.TestRunUsesIsolatedData)throw new InvalidOperationException("Isolated profile required");
        var dir=DatabaseFactory.DataDirectory;
        InterfaceLanguage.Initialize(dir);
        var labels=new HashSet<string>();
        foreach(var code in NativeLanguageSmoke.Codes)
        {
            // Use the workbench's real persistence call. Wait for the response,
            // including the native dispatcher refresh, before painting the menu.
            await Js("(()=>{const id='native-qa-"+code+"';window.langReply=null;const receive=e=>{if(e.data?.id!==id)return;window.langReply=e.data;chrome.webview.removeEventListener('message',receive)};chrome.webview.addEventListener('message',receive);chrome.webview.postMessage({id,method:'setInterfaceLanguage',args:{language:'"+code+"'}})})()");
            await Until("window.langReply!=null","native persisted "+code,8000);
            Log("native reply",await Js("window.langReply"));
            Check(InterfaceLanguage.ReadProfile(dir)==code&&InterfaceLanguage.Code==code,"persisted "+code);
            var entries=host.WidgetMusic.TrayEntries();
            var quit=entries.Last().Label;
            Check(quit==NativeStrings.Get("完全退出")&&entries.Any(e=>e.Label==NativeStrings.Get("打开 IR Studio")),"native commands "+code);
            labels.Add(quit!);
            using var menu=new IrFluentMenu(entries);
            using var bitmap=menu.RenderPreviewBitmap();
            bitmap.Save(Path.Combine(output,"native-tray-"+code+".png"),System.Drawing.Imaging.ImageFormat.Png);
            // Only simulate playback state. No data file, media session or
            // system sound is started by this paint/tooltip check.
            var music=host.WidgetMusic;
            try
            {
                foreach(bool playing in new[]{false,true})
                {
                    music.Playback(true,playing);
                    var loaded=music.TrayEntries();
                    var card=loaded.Single(e=>e.MusicCard!=null).MusicCard!;
                    using var popup=new IrFluentMenu(loaded);
                    using var frame=popup.RenderPreviewBitmap();
                    var state=playing?"playing":"paused";
                    var previous=popup.MusicTip("music-prev");
                    var toggle=popup.MusicTip("music-play");
                    var next=popup.MusicTip("music-next");
                    Check(card.Playing==playing&&previous==NativeStrings.Get("上一首")&&next==NativeStrings.Get("下一首")&&
                        toggle==NativeStrings.Get(playing?"暂停":"播放"),"tray media "+state+" "+code);
                    frame.Save(Path.Combine(output,$"native-music-{state}-{code}.png"),System.Drawing.Imaging.ImageFormat.Png);
                    Log("simulated playback "+code,new {state,previous,toggle,next});
                }
            }
            finally {music.Playback(false,false);}
            var prompt=new StartupAgreementWindow(code){ ShowActivated=false,ShowInTaskbar=false };
            try
            {
                prompt.Show();
                await Task.Delay(120);
                prompt.UpdateLayout();
                Check(prompt.Panel.LanguageCode==code&&prompt.Panel.Agreement.IsChecked!=true&&!prompt.Panel.Continue.IsEnabled,"agreement "+code);
                AgreementCardSmoke.Capture(prompt,Path.Combine(output,"native-terms-"+code+".png"));
            }
            finally {prompt.Close();}
            Log("native "+code,new{quit,reminder=NativeStrings.Get("笔记本提醒"),labels=entries.Select(e=>e.Label)});
        }
        Check(labels.Count==4,"four tray languages");
    }
}
