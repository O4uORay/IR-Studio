using System.Reflection;
using System.Text.Json;
using System.Windows.Threading;
using RI.DesktopHost;
using RI.Infrastructure.Data;

internal static class StudioOptionsSmoke
{
    internal static int Run()
    {
        using var run=TestRunDirectory.Create("studio-options");
        run.UseAsDatabaseDirectory();
        DatabaseFactory.Initialize();
        var root=TestWorkspacePaths.ValidatePath(TestWorkspacePaths.ScratchRoot,run.Root);
        var files=new[]{"assistant-access-v1.json","assistant-chat-v1.json","assistant-history-v1.bin","AssistantClients/profiles.json"};
        if(StudioOptions.Legacy(root)!=new StudioOptions())throw new InvalidOperationException("New profiles must be off");
        foreach(var file in files)
        {
            var dir=Directory.CreateDirectory(Path.Combine(root,Guid.NewGuid().ToString("N"))).FullName;
            var path=Path.Combine(dir,file);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path,"{}");
            if(StudioOptions.Legacy(dir)!=new StudioOptions(true,false))throw new InvalidOperationException("Lost legacy "+file);
        }
        var layout=Path.Combine(root,"desktop-widgets-v1.json");
        const string layoutData="""{"version":1,"hidden":true,"items":[]}""";
        File.WriteAllText(layout,layoutData);
        if(StudioOptions.Legacy(root)!=new StudioOptions(false,true))throw new InvalidOperationException("Lost widget layout");
        var access=Path.Combine(root,"assistant-access-v1.json");
        File.WriteAllText(access,"""{"enabled":true,"port":38219,"futureOption":"preserve","secret":"synthetic-not-a-key"}""");
        if(StudioOptions.Load()!=new StudioOptions(true,true))throw new InvalidOperationException("Upgrade failed");
        // Never start a provider or listener. Verify only the local state transition.
        new StudioOptions().Save();
        if(StudioOptions.Load()!=new StudioOptions())throw new InvalidOperationException("Explicit off overwritten by legacy detection");
        IrAssistantHost.PrepareManualEnable();
        using var saved=JsonDocument.Parse(File.ReadAllText(access));
        var config=saved.RootElement;
        if(config.GetProperty("enabled").GetBoolean() ||
           config.GetProperty("port").GetInt32()!=38219 || config.GetProperty("futureOption").GetString()!="preserve" ||
           config.GetProperty("secret").GetString()!="synthetic-not-a-key" || File.ReadAllText(layout)!=layoutData)
            throw new InvalidOperationException("MCP restore or layout preservation failed");
        foreach(var value in new[]{new StudioOptions(true,false),new StudioOptions(false,true),new StudioOptions(true,true),new StudioOptions()})
        {
            value.Save();
            if(StudioOptions.Load()!=value)throw new InvalidOperationException("Options persistence failed");
        }
        Console.WriteLine("STUDIO_OPTIONS=PASS (legacy detection, explicit off, independent restore, retained layout, no MCP restart)");
        return 0;
    }
}

internal sealed partial class PhotoWallSmoke
{
    private async Task VerifyOptions(MainWindow host)
    {
        RequirePrivateDesktop();
        if(!App.TestRunUsesIsolatedData || Environment.GetEnvironmentVariable("IR_OPTIONS_QA")!="1")
            throw new InvalidOperationException("Requires tagged and isolated IR_OPTIONS_QA");
        var data=TestWorkspacePaths.ValidateSeededDataDirectory(DatabaseFactory.DataDirectory);
        if(!string.Equals(Path.GetDirectoryName(WidgetHost.LayoutPath),data,StringComparison.OrdinalIgnoreCase) ||
           File.Exists(WidgetHost.LayoutPath)||File.Exists(Path.Combine(data,"assistant-access-v1.json")))
            throw new InvalidOperationException("Clean options fixture required.");
        await Until("!!document.querySelector('.cs-gallery-card')&&!document.querySelector('.cs-startup-handoff')",
            "optional features gallery ready",50000);
        await CareViewport(host,1440,900);
        await CareSettings();
        const string bothOff="!document.querySelector('[data-widget-launch],[data-ai-toggle],[data-ai-tab],[data-image-ai-toggle]')";
        await Until("document.querySelectorAll('[data-studio-option]:enabled').length===2&&"+bothOff,
            "clean profile has switches but no optional entries");
        Check(host.Widgets==null&&!host.AssistantCreated&&!host.McpRunning,"clean profile allocates no optional host");
        var music=host.WidgetMusic;
        // Hidden seed layout uses the actual widget lifetime without placing anything on the user's desktop.
        var savedLayout=JsonSerializer.Serialize(new WidgetLayout([new WidgetSpec {Kind="month",Title="IR QA"}],Hidden:true),WidgetHost.Json);
        File.WriteAllText(WidgetHost.LayoutPath,savedLayout);
        var labels=new HashSet<string>();
        foreach(var (code,tag) in new[]{("zh","zh-CN"),("zh-Hant","zh-Hant"),("ja","ja"),("en","en")})
        {
            await Js("(()=>{const channel=new BroadcastChannel('ir.ui.language');channel.postMessage('"+code+"');channel.close()})()");
            await Until("document.documentElement.lang==='"+tag+"'","options locale "+code);
            await Js("document.querySelector('.ir-studio-options').scrollIntoView({block:'center'})");
            await Task.Delay(220);
            var output=await Js("""
                (()=>{const section=document.querySelector('.ir-studio-options'),buttons=[...section.querySelectorAll('[data-studio-option]')];
                    return {title:section.querySelector('h3').textContent,labels:buttons.map(x=>x.getAttribute('aria-label')),
                        overflow:section.scrollWidth>section.clientWidth+1}})()
                """);
            Log("option-labels-"+code,output);
            labels.Add(output.GetProperty("title").GetString()!);
            Check(!output.GetProperty("overflow").GetBoolean(),"options fit "+code);
            await Shot("options-"+code);
        }
        Check(labels.Count==4,"four distinct localized options headings");
        async Task Toggle(string feature,bool enabled)
        {
            var selector="[data-studio-option="+feature+"]";
            await Js("document.querySelector('"+selector+"').click()");
            await Until("!!document.querySelector('"+selector+":enabled[aria-checked="+(enabled?"true":"false")+"]')",
                "saved "+feature+" "+enabled);
            var persisted=await Task.Run(StudioOptions.Load);
            Check((feature=="assistant"?persisted.Assistant:persisted.Widgets)==enabled,"authoritative readback "+feature);
        }
        await Toggle("assistant",true);
        await Until("!!document.querySelector('[data-ai-toggle]')&&!!document.querySelector('[data-ai-tab]')","assistant entries visible");
        Check(!host.McpRunning&&!host.AssistantCreated,"assistant toggle does not connect accounts or bind a port");
        await Toggle("widgets",true);
        await Until("!!document.querySelector('[data-widget-launch]')","widget entry visible");
        for(int n=0;n<100 && host.Widgets==null;n++)await Task.Delay(60);
        var widgets=host.Widgets??throw new InvalidOperationException("Widget restore missing");
        Check(widgets.HasItems&&widgets.Hidden&&!widgets.IslandActive,"existing hidden layout restored without a widget window");
        await Shot("options-enabled");
        await Toggle("assistant",false);
        Check(!host.McpRunning&&!host.AssistantCreated&&host.Widgets==widgets,"independent assistant teardown");
        await Toggle("widgets",false);
        await Until(bothOff,"disabled entries removed");
        bool Running(string name)=>((DispatcherTimer)typeof(WidgetHost).GetField(name,
            BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(widgets)!).IsEnabled;
        Check(host.Widgets==null&&!Running("seconds")&&!Running("save")&&File.ReadAllText(WidgetHost.LayoutPath)==savedLayout,
            "native widget clocks stopped and layout unchanged");
        Check(ReferenceEquals(music,host.WidgetMusic),"main music instance retained");
        await Toggle("widgets",true);
        for(int n=0;n<100 && host.Widgets==null;n++)await Task.Delay(60);
        Check(host.Widgets?.HasItems==true&&host.Widgets!=widgets,"re-enable creates a fresh widget host");
        await Toggle("widgets",false);
        await Key("Escape");
        await Until("!document.querySelector('.cs-settings-nav')","options panel closed");
        Check(await Task.Run(StudioOptions.Load)==new StudioOptions(),"explicit off survives fresh settings load");
        Log("options-complete",new {failures,providersStarted=false,networkTested=false});
    }
}
