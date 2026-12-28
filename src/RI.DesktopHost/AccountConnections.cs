using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

internal sealed partial class IrAssistantHost
{
    private static readonly string AccountRoot=Path.Combine(DatabaseFactory.DataDirectory,"AssistantClients");
    private static readonly string PreferencePath=Path.Combine(AccountRoot,"profiles.json");
    private sealed record Preferences(string Provider,string Model,string[] Connected,string[]? Previous=null,Dictionary<string,string>? Manual=null);

    // Only an explicit choice in this personal preview can select an earlier
    // official-client profile. Never copy credentials or read client token files.
    private static readonly string EarlierRoot=Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"..","IR Studio Codex MCP-02","PreviewData","AssistantClients"));
    private readonly HashSet<string> _previous=new(StringComparer.Ordinal);
    private static bool EarlierAvailable(){
        try{
            if(App.TestRunUsesIsolatedData)return false;
            var old=new DirectoryInfo(EarlierRoot);
            if(!old.Exists||old.Parent?.Parent==null||
               !Path.GetFullPath(DatabaseFactory.DataDirectory).TrimEnd(Path.DirectorySeparatorChar).Equals(
               Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"PreviewData")),StringComparison.OrdinalIgnoreCase))return false;
            for(var f=old;f!=null;f=f.Parent)if(f.Attributes.HasFlag(FileAttributes.ReparsePoint))return false;
            return File.Exists(Path.Combine(old.Parent.Parent.FullName,".ir-studio-preview-data"));
        }catch{return false;}
    }
    private IIrAccount ClientFor(string key,bool previous){
        var folder=Path.Combine(previous?EarlierRoot:AccountRoot,key switch{
            "codex"=>"OpenAI","antigravity"=>"Google","claude"=>"Anthropic",_=>throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("账号类型无效", "Invalid account type"))
        });
        if(previous&&(!EarlierAvailable()||!Directory.Exists(folder)||new DirectoryInfo(folder).Attributes.HasFlag(FileAttributes.ReparsePoint)))
            throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("未找到该客户端的旧版登录，可在新版单独登录。", "No previous sign-in found. Sign in separately in this version."));
        IIrAccount client=key switch{
            "codex"=>new CodexAccount(folder),"antigravity"=>new AntigravityAccount(folder),_=>new ClaudeCodeAccount(folder)
        };
        if(client is ILocalClient next&&_clients[key] is ILocalClient current)next.Locator=current.Locator;
        return client;
    }
    private void Adopt(string key,IIrAccount client,bool link){
        _clients[key].Dispose();
        _clients[key]=client;
        if(link)_previous.Add(key);else _previous.Remove(key);
    }
    private readonly Dictionary<string,IIrAccount> _clients=new(){
        ["codex"]=new CodexAccount(Path.Combine(AccountRoot,"OpenAI")),
        ["antigravity"]=new AntigravityAccount(Path.Combine(AccountRoot,"Google")),
        ["claude"]=new ClaudeCodeAccount(Path.Combine(AccountRoot,"Anthropic"))
    };
    private readonly Dictionary<string,AccountInfo> _info=new();
    private static string Label(string id)=>id switch{
        "codex"=>"Codex","antigravity"=>"Antigravity","claude"=>"Claude Code","custom"=>"自定义 API",_=>"本地指令"
    };
    private bool CustomReady=>JsonSerializer.SerializeToElement(_chat.Settings(),Json).GetProperty("model").GetString() is {Length:>0};
    private string _provider="local",_model="",_notice="";
    private CancellationTokenSource? _signIn;
    private string CurrentModel=>_provider=="custom"?
        JsonSerializer.SerializeToElement(_chat.Settings(),Json).GetProperty("model").GetString()??"":_model;
    private object[] AccountViews()=>_clients.Select(x=>{
        var info=_info.GetValueOrDefault(x.Key);
        var available=x.Value.Available;
        var locator=(x.Value as ILocalClient)?.Locator;
        return (object)new{id=x.Key,label=Label(x.Key),available,linked=_previous.Contains(x.Key),connected=available&&info?.Connected==true,
            manual=locator?.ManualPath!=null,availabilityHint=locator?.Hint??"",availabilityState=locator?.State??(available?"ready":"missing"),
            detail=!available?locator?.Hint??"未检测到官方客户端":info?.Detail??""};
    }).ToArray();

    // Preferences contain only a routing label, selected model, linked client names and manual native CLI paths.
    // Each original client stores its own login in a separate private profile.
    private void WritePreferences()
    {
        Directory.CreateDirectory(AccountRoot);
        var temp=PreferencePath+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{
            File.WriteAllBytes(temp,JsonSerializer.SerializeToUtf8Bytes(new Preferences(
                _provider,_model,_info.Where(a=>a.Value.Connected).Select(a=>a.Key).ToArray(),_previous.ToArray(),
                _clients.Where(c=>c.Value is ILocalClient {Locator.ManualPath:not null})
                    .ToDictionary(c=>c.Key,c=>((ILocalClient)c.Value).Locator.ManualPath!)),Json));
            File.Move(temp,PreferencePath,true);
        }finally{if(File.Exists(temp))File.Delete(temp);}
    }
    private async Task DetectClientsAsync(Dictionary<string,string>? saved=null)
    {
        var found=await Task.WhenAll(_clients.Where(c=>c.Value is ILocalClient).Select(async c=>{
            var locator=((ILocalClient)c.Value).Locator;
            var choice=saved?.GetValueOrDefault(c.Key)??locator.ManualPath;
            return await Task.Run(()=>ClientLocator.Detect(c.Key,choice));
        }));
        foreach(var location in found){
            var client=(ILocalClient)_clients[location.Key];
            if(!string.Equals(client.Locator.Executable,location.Executable,StringComparison.OrdinalIgnoreCase))
                _info.Remove(location.Key);
            client.Locator=location;
        }
    }
    private async Task<object> ChooseClientAsync(string key,ILocalClient client,bool auto)
    {
        if(_info.GetValueOrDefault(key)?.Connected==true)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先断开此客户端，再更换程序。", "Disconnect this client before changing its executable."));
        var path=auto?null:await ClientLocator.ChooseAsync(key);
        if(!auto&&path==null)return View();
        var next=await Task.Run(()=>ClientLocator.Detect(key,path));
        if(!auto&&!next.Available)throw new IrToolException(next.Hint);
        var old=client.Locator;
        client.Locator=next;
        _info.Remove(key);
        try{
            if(_provider==key)await ActivateAsync("local");else WritePreferences();
        }catch{client.Locator=old;throw;}
        _notice=auto?"已恢复自动检测。":"已验证所选程序。请使用官方登录完成授权。";
        return View();
    }
    private async Task CheckClientsAsync(IEnumerable<string> keys)
    {
        async Task<(string,AccountInfo)> Probe(string key){
            var client=_clients[key];
            if(!client.Available)return (key,new(false,"缺少官方组件",[]));
            using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(35));
            try{return (key,await client.CheckAsync(timeout.Token));}
            catch{return (key,new(false,"无法验证当前连接，请刷新或重新登录",[]));}
        }
        foreach(var (key,info) in await Task.WhenAll(keys.Where(_clients.ContainsKey).Distinct().Select(Probe)))_info[key]=info;
    }
    private static string ModelFor(AccountInfo info,string? selected)=>
        info.Models.FirstOrDefault(m=>m.Slug==selected)?.Slug??info.Models.FirstOrDefault()?.Slug??"";
    private async Task RestoreProviderAsync()
    {
        Preferences? prefs=null;
        try{
            if(File.Exists(PreferencePath)){
                var file=new FileInfo(PreferencePath);
                if(file.Length>32768||file.Attributes.HasFlag(FileAttributes.ReparsePoint))throw new IOException();
                prefs=JsonSerializer.Deserialize<Preferences>(File.ReadAllBytes(PreferencePath),Json)??throw new IOException();
            }
        }catch{
            await DetectClientsAsync();
            _provider="local";_model="";
            _notice="未能读取连接偏好，当前仅使用本地指令。";
            return;
        }
        await DetectClientsAsync(prefs?.Manual);
        if(prefs==null){_provider=CustomReady?"custom":"local";return;}
        try{
            foreach(var id in prefs.Previous??[]){
                if(_clients.ContainsKey(id))Adopt(id,ClientFor(id,true),true);
            }
            await CheckClientsAsync(prefs.Connected);
            if(prefs.Provider=="custom"&&CustomReady)_provider="custom";
            else if(_info.TryGetValue(prefs.Provider,out var info)&&info.Connected){
                var selected=ModelFor(info,prefs.Model);
                if(selected!=prefs.Model){
                    await ResetAccessAsync();
                    _notice="原模型已不可用，已选择当前可用模型并关闭图库授权。";
                }
                _provider=prefs.Provider;
                _model=selected;
                if(selected!=prefs.Model)WritePreferences();
            }else if(prefs.Provider!="local"){
                await ResetAccessAsync();
                _notice="上次的连接暂不可用，已切换为本地指令。请检查账号。";
            }
        }catch{
            _provider="local";_model="";
            _notice="未能读取连接偏好，当前仅使用本地指令。";
        }
    }
    private async Task ResetAccessAsync()
    {
        if(_settings.AllowChatTools)await ChangeAsync(_settings with {AllowChatTools=false},true);
        else Invalidate();
        if(_settings.RememberHistory)IrChatHistory.Clear();
    }
    private async Task ActivateAsync(string key,string? model=null)
    {
        string selected="";
        if(key=="custom"&&!CustomReady)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先保存模型配置", "Save model settings first."));
        if(key is not ("custom" or "local")){
            if(!_info.TryGetValue(key,out var info)||!info.Connected)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先完成账号授权", "Finish account authorization first."));
            if(model!=null&&!info.Models.Any(m=>m.Slug==model))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("此模型暂不可用，请刷新状态", "Model unavailable. Refresh the status."));
            selected=ModelFor(info,model);
        }
        await ResetAccessAsync();
        _provider=key;
        _model=selected;
        WritePreferences();
        _notice=key=="local"?"已切换到本地指令。":
            key=="codex"&&_model==""?"Codex 已登录，但模型尚未就绪，请点刷新状态。":
            "已切换到 "+Label(key)+"。如需整理素材，请在图库权限中允许模型调用。";
    }
    private async Task<object> AccountActionAsync(JsonElement args)
    {
        var action=args.GetProperty("action").GetString();
        var key=args.TryGetProperty("id",out var id)?id.GetString()??"":"";
        if(_turn!=null)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先停止当前回复再切换账号。", "Stop the current response before switching accounts."));
        _notice="";
        if(action is "local" or "custom"){await ActivateAsync(action);return View();}
        if(action=="refresh"){
            await DetectClientsAsync();
            // Refresh existing IR connections only. Discovering a new installation
            // never starts a client or probes its user account.
            await CheckClientsAsync(_info.Where(c=>c.Value.Connected).Select(c=>c.Key).ToArray());
            _notice="已刷新官方客户端连接状态。";
            if(_clients.ContainsKey(_provider)){
                var detail=_info.GetValueOrDefault(_provider);
                if(detail?.Connected!=true)await ActivateAsync("local");
                else if(_model!=ModelFor(detail,_model))await ActivateAsync(_provider);
            }
            WritePreferences();
            return View();
        }
        if(!_clients.TryGetValue(key,out var client))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请选择受支持的官方客户端", "Choose a supported official client."));
        if(action is "locate" or "auto"){
            if(args.EnumerateObject().Any(x=>x.Name is not ("id" or "action")))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请在本机窗口中选择程序。", "Select the executable in the local window."));
            if(client is not ILocalClient local)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("当前连接不支持手动指定。", "This connection does not support manual selection."));
            return await ChooseClientAsync(key,local,action=="auto");
        }
        if(action=="install"){
            var link=key switch{
                "claude"=>"https://code.claude.com/docs/en/setup",
                "antigravity"=>"https://antigravity.google/docs/getting-started/?tab=cli",
                _=>"https://developers.openai.com/codex/app/"
            };
            Process.Start(new ProcessStartInfo(link){UseShellExecute=true})?.Dispose();
            return View();
        }
        if(!client.Available)throw new IrToolException((client as ILocalClient)?.Locator.Hint??global::IRSnap.InterfaceLanguage.Text("未找到本机客户端。", "Local client not found."));
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(65));
        switch(action){
            case "reuse":
                if(_info.GetValueOrDefault(key)?.Connected==true)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("这个客户端已经连接。", "This client is already connected."));
                var shared=ClientFor(key,true);
                AccountInfo linked;
                try{linked=await shared.CheckAsync(timeout.Token);}
                catch{shared.Dispose();throw;}
                if(!linked.Connected){
                    shared.Dispose();
                    throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("未找到有效的登录状态，请重新登录。", "No active session found. Sign in again."));
                }
                Adopt(key,shared,true);
                _info[key]=linked;
                await ActivateAsync(key);
                _notice=global::IRSnap.InterfaceLanguage.Text(
                    "已沿用 "+Label(key)+" 的登录状态。断开此连接不会退出原客户端。请核对图库授权。",
                    "Using your existing "+Label(key)+" session. Disconnecting here does not sign out the original client. Review library access.");
                break;
            case "login":
                if(_previous.Contains(key)){
                    client=ClientFor(key,false);
                    Adopt(key,client,false);
                }
                using(var login=new CancellationTokenSource(TimeSpan.FromMinutes(5))){
                    _signIn=login;
                    try{
                        var info=await client.LoginAsync(message=>{
                            if(!login.IsCancellationRequested)ReportAccountProgress(message);
                        },login.Token);
                        login.Token.ThrowIfCancellationRequested();
                        _info[key]=info;
                        if(info.Connected)await ActivateAsync(key);
                        else _notice=info.Detail;
                    }catch(OperationCanceledException){_notice=global::IRSnap.InterfaceLanguage.Text("已取消或授权超时。可关闭授权页后重新登录。", "Authorization canceled or timed out. Close the page and try again.");}
                    finally{_signIn=null;}
                }
                break;
            case "logout":
                if(_previous.Contains(key))Adopt(key,ClientFor(key,false),false);
                else await client.LogoutAsync(timeout.Token);
                _info.Remove(key);
                if(_provider==key)await ActivateAsync("local");else WritePreferences();
                _notice="已断开 IR 中的 "+Label(key)+" 连接。";
                break;
            case "switch":
                _info[key]=await client.CheckAsync(timeout.Token);
                await ActivateAsync(key);
                break;
            case "model":
                if(key!=_provider)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先切换账号", "Switch accounts first."));
                await ActivateAsync(key,args.GetProperty("model").GetString());
                break;
            default:throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("未知账号操作", "Unknown account action"));
        }
        return View();
    }

    private async Task<string> ClientAskAsync(JsonElement args,Action<string> delta,CancellationToken ct,byte[]? imageJpeg=null)
    {
        if(!_clients.TryGetValue(_provider,out var client)||!_info.TryGetValue(_provider,out var info)||!info.Connected)
            throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先在偏好设置中登录", "Sign in under Preferences first."));
        if(_provider=="codex"&&string.IsNullOrWhiteSpace(_model))
            throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("Codex 还没有返回可用模型，请在 AI 与 MCP 设置里刷新状态。", "Codex has not returned any models. Refresh under AI & MCP."));
        var msgs=args.GetProperty("messages");
        if(msgs.GetArrayLength() is <1 or >16||msgs.GetRawText().Length>320000||
           msgs.EnumerateArray().Any(m=>m.GetProperty("role").GetString() is not ("user" or "assistant")||
              string.IsNullOrWhiteSpace(m.GetProperty("content").GetString())))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请缩短对话或新建聊天。", "Shorten the conversation or start a new chat."));
        var policy=_settings;
        bool tools=policy.AllowChatTools&&imageJpeg==null;
        int calls=0,previews=0,proposals=0;
        async Task<object> Scoped(string name,JsonElement data,CancellationToken token,bool imageBlock)
        {
            using var linked=CancellationTokenSource.CreateLinkedTokenSource(token,ct);
            if(!ReferenceEquals(policy,_settings)||!tools||
                Interlocked.Increment(ref calls)>12||
                name=="ir_preview"&&Interlocked.Increment(ref previews)>3||
                name=="ir_organize"&&Interlocked.Increment(ref proposals)>1)
                throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("当前操作未授权或已达本轮上限", "Permission denied or turn limit reached."));
            var output=await ToolAsync(name,data,"chat",linked.Token).ConfigureAwait(false);
            if(imageBlock&&name=="ir_preview"){
                var value=JsonSerializer.SerializeToElement(output,Json);
                return new IrPreview(value.GetProperty("data").GetBytesFromBase64());
            }
            return output;
        }
        // Only the two ACP/CLI clients need a loopback endpoint. It is distinct
        // from the persistent external service and dies with this one request.
        IrGalleryServer? server=null;
        IrConnection? temporary=null;
        using var lease=CancellationTokenSource.CreateLinkedTokenSource(ct);
        try{
            if(tools&&_provider!="codex"){
                server=new IrGalleryServer(()=>temporary,(name,data,cancel)=>Scoped(name,data,cancel,true));
                await Task.Run(()=>server.StartAsync(0),ct);
                temporary=new(Convert.ToHexString(RandomNumberGenerator.GetBytes(32)),server.Port,lease.Token);
            }
            var request=new AccountRequest(_model,args,delta,(name,data)=>Scoped(name,data,ct,false),
                tools,temporary==null?null:new Uri(Url(temporary.Port)),temporary?.Token,imageJpeg);
            return await client.AskAsync(request,ct);
        }finally{
            lease.Cancel();
            temporary=null;
            if(server!=null)await server.DisposeAsync();
        }
    }
}
