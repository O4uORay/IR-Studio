using System.Collections.Concurrent;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

// All external operations go back through the active gallery, which owns
// the selection, visibility filters, group membership and undo snapshot.
internal sealed partial class IrAssistantHost(Action<object> post, Func<long,CancellationToken,byte[]> thumbnail, Action<JsonElement>? verifyImage=null) : IDisposable
{
    private sealed record Access(bool Enabled=false, int Port=38219, string Scope="selection",
        bool AllowDrafts=false, bool AllowPreview=false, bool AllowChatTools=false, bool RememberHistory=false, string? Secret=null);
    private static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web);
    private static readonly string FileName=Path.Combine(DatabaseFactory.DataDirectory,"assistant-access-v1.json");
    private readonly SemaphoreSlim _configure=new(1,1);
    private readonly ConcurrentDictionary<string,TaskCompletionSource<JsonElement>> _requests=new();
    private readonly IrAssistantChat _chat=new();
    private volatile Access _settings=new();
    private volatile IrConnection? _connection;
    private CancellationTokenSource _generation=new();
    private volatile bool _closed;
    private IrGalleryServer? _server;
    private CancellationTokenSource? _turn;
    private string _turnId="";
    private string _warning="";
    private bool _loaded;
    private bool _providersRestored;
    private static string Url(int port)=>$"http://127.0.0.1:{port}/mcp";
    private static string Seal(string token)=>Convert.ToBase64String(ProtectedData.Protect(
        System.Text.Encoding.UTF8.GetBytes(token),null,DataProtectionScope.CurrentUser));
    private static string Open(string secret)=>System.Text.Encoding.UTF8.GetString(
        ProtectedData.Unprotect(Convert.FromBase64String(secret),null,DataProtectionScope.CurrentUser));
    // A fresh profile has no MCP listener to restore. Do not construct account clients,
    // the HTTP chat service or read its separate profile just to report that fact.
    internal static object? InitialBootstrap() =>
        File.Exists(FileName) ? null : Bootstrap(false, new Access());

    private static object Bootstrap(bool enabled, Access access) => new { enabled, scope = access.Scope };

    internal bool CanApproveImage=>!_closed&&_settings.AllowDrafts;
    internal bool IsRunning=>_connection!=null&&!_closed;
    private void ReportAccountProgress(string text)=>post(new {@event="irAccountProgress",text});
    private object View()
    {
        var values=JsonSerializer.SerializeToElement(_chat.Settings(),Json);
        var p=_settings;
        return new {provider=_provider,activeModel=CurrentModel,
            activeAccount=_clients.ContainsKey(_provider)?_provider:"",
            accounts=AccountViews(),models=_info.GetValueOrDefault(_provider)?.Models??Array.Empty<AccountModel>(),
            accountNotice=_notice,canReuse=EarlierAvailable(),geminiAvailable=_clients["antigravity"].Available,
            enabled=p.Enabled&&_server!=null, p.Port, url=Url(p.Port),p.Scope,p.AllowPreview,p.AllowDrafts,p.AllowChatTools,p.RememberHistory,
            warning=_warning,hasKey=values.GetProperty("hasKey"),model=values.GetProperty("model"),baseUrl=values.GetProperty("baseUrl")};
    }
    private static void Write(Access access)
    {
        var tmp=FileName+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{File.WriteAllText(tmp,JsonSerializer.Serialize(access,Json));File.Move(tmp,FileName,true);}
        finally{if(File.Exists(tmp))File.Delete(tmp);}
    }
    private void Invalidate()
    {
        _turn?.Cancel();
        foreach(var task in _requests.Values)task.TrySetCanceled();
    }
    private async Task ChangeAsync(Access next,bool persist)
    {
        if(_closed)throw new OperationCanceledException();
        if(next.Port is <1024 or >65535||next.Scope is not ("selection" or "visible"))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请检查端口和授权范围", "Check port and permissions."));
        if(next.Enabled&&next.Secret==null)
            next=next with {Secret=Seal(Convert.ToHexString(RandomNumberGenerator.GetBytes(32)))};
        var token=next.Enabled?Open(next.Secret!):null;
        if(next.Enabled&&token?.Length!=64)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请重新生成令牌", "Regenerate the token."));
        var prev=_server;
        var active=prev;
        if(!next.Enabled)active=null;
        else if(prev==null||next.Port!=_settings.Port){
            var boundPort=next.Port;
            active=new IrGalleryServer(()=>!_closed&&_connection is { } live&&live.Port==boundPort?live:null,
                (name,args,ct)=>ToolAsync(name,args,"mcp",ct));
            try{await Task.Run(()=>active.StartAsync(next.Port));}
            catch{throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("本机 MCP 端口无法启动，请检查端口是否被占用。", "Cannot start local MCP service. Check whether the port is in use."));}
        }
        try{
            if(_closed)throw new OperationCanceledException();
            if(persist)Write(next);
        }catch{
            if(active!=prev&&active!=null)await active.DisposeAsync();
            throw;
        }
        Invalidate();
        _connection=null;
        _generation.Cancel();
        _generation.Dispose();
        _generation=new();
        _server=active;
        _settings=next;
        if(token!=null)_connection=new IrConnection(token,next.Port,_generation.Token);
        if(active!=prev&&prev!=null)await prev.DisposeAsync();
    }
    private async Task LoadAsync()
    {
        _loaded=true;
        if(!File.Exists(FileName))return;
        try{
            var info=new FileInfo(FileName);
            if(info.Length>8192||info.Attributes.HasFlag(FileAttributes.ReparsePoint))throw new IOException();
            var next=JsonSerializer.Deserialize<Access>(File.ReadAllText(FileName),Json)??new();
            if(next.Enabled&&next.Secret==null)throw new IOException();
            await ChangeAsync(next,false);
        }catch{
            _warning="无法恢复上次连接，本次 MCP 已关闭。请检查设置并重新开启。";
        }
    }
    public async Task<object> Request(string method,JsonElement args)
    {
        if(method=="irAssistantResult"){
            if(_requests.TryRemove(args.GetProperty("requestId").GetString()!,out var task)){
                if(args.TryGetProperty("error",out var error))task.TrySetException(new IrToolException(SafeError(error.GetString())));
                else if(args.TryGetProperty("result",out var result))task.TrySetResult(result.Clone());
                else task.TrySetException(new IrToolException(global::IRSnap.InterfaceLanguage.Text("图库没有返回结果", "No library results")));
            }
            return true;
        }
        if(method=="irAssistantAccount"&&args.GetProperty("action").GetString()=="cancel"){
            _signIn?.Cancel();
            return View();
        }
        if(method=="irAssistantStop"){
            if(args.GetProperty("requestId").GetString()==_turnId)_turn?.Cancel();
            return true;
        }
        await _configure.WaitAsync();
        try{
            if(_closed)throw new OperationCanceledException();
            if(!_loaded) await LoadAsync();
            if(_closed)throw new OperationCanceledException();
            // Register the local MCP listener, if explicitly enabled, without
            // launching external clients when the gallery first mounts.
            if(method=="irAssistantBootstrap") return Bootstrap(IsRunning, _settings);
            if(!_providersRestored){
                await RestoreProviderAsync();
                if(_closed)throw new OperationCanceledException();
                _providersRestored=true;
            }
            switch(method){
                case "irAssistantSettings":return View();
                case "irAssistantAccount":return await AccountActionAsync(args);
                case "irAssistantHistory":
                    if(!_settings.RememberHistory)return Array.Empty<string>();
                    return await Task.Run(IrChatHistory.Read);
                case "irAssistantRecord":
                    if(_settings.RememberHistory)
                        await Task.Run(()=>IrChatHistory.Write(args.GetProperty("messages")));
                    return true;
                case "irAssistantSave":
                    var old=_settings;
                    bool Flag(string key,bool fallback)=>args.TryGetProperty(key,out var x)?x.GetBoolean():fallback;
                    var next=old with {
                        Enabled=Flag("enabled",old.Enabled),
                        Port=args.TryGetProperty("port",out var port)?port.GetInt32():old.Port,
                        Scope=args.TryGetProperty("scope",out var scope)?scope.GetString()??"selection":old.Scope,
                        AllowDrafts=Flag("allowDrafts",old.AllowDrafts),AllowPreview=Flag("allowPreview",old.AllowPreview),
                        AllowChatTools=Flag("allowChatTools",old.AllowChatTools),
                        RememberHistory=Flag("rememberHistory",old.RememberHistory)
                    };
                    if(args.TryGetProperty("baseUrl",out _)||args.TryGetProperty("model",out _)||
                       args.TryGetProperty("key",out _)||args.TryGetProperty("clearKey",out _)){
                        if(next!=old)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("模型和权限请分别保存。", "Save model and permission changes separately."));
                        // Changing a provider must never carry over the previous provider's grant.
                        if(old.AllowChatTools){
                            next=old with {AllowChatTools=false};
                            await ChangeAsync(next,true);
                            old=next;
                        }
                        Invalidate();
                        _chat.Configure(args);
                        _provider=CustomReady?"custom":"local";
                        _model="";
                        _notice="";
                        WritePreferences();
                        if(old.RememberHistory)IrChatHistory.Clear();
                    }
                    if(old.RememberHistory&&(!next.RememberHistory||next.Scope!=old.Scope||next.AllowChatTools!=old.AllowChatTools))
                        IrChatHistory.Clear();
                    if(next!=old)await ChangeAsync(next,true);
                    _warning="";
                    return View();
                case "irAssistantRotate":
                    await ChangeAsync(_settings with {Secret=Seal(Convert.ToHexString(RandomNumberGenerator.GetBytes(32)))},true);
                    return View();
                case "irAssistantCopy":
                    var secret=_connection?.Token;
                    if(secret==null||_server==null)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先启用 MCP", "Enable MCP first."));
                    var text=args.GetProperty("kind").GetString()=="token"?secret:
                        "[mcp_servers.ir_studio]\nurl = \""+Url(_settings.Port)+"\"\nhttp_headers = { Authorization = \"Bearer "+secret+"\" }\n";
                    var packet=new System.Windows.DataObject();
                    packet.SetText(text);
                    packet.SetData("ExcludeClipboardContentFromMonitorProcessing",new MemoryStream(new byte[4]));
                    System.Windows.Clipboard.SetDataObject(packet,true);
                    return true;
            }
        }finally{_configure.Release();}
        if(method=="irAssistantTest")return await _chat.TestAsync();
        if(method is not ("irAssistantAsk" or "irAssistantImage"))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("未知助手操作", "Unknown assistant action"));
        if(_turn!=null)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请等待当前回复结束", "Wait for the current reply to finish."));
        using var turn=new CancellationTokenSource(TimeSpan.FromMinutes(3));
        var requestId=args.GetProperty("requestId").GetString()!;
        _turn=turn;
        _turnId=requestId;
        try{
            if(!args.TryGetProperty("provider",out var provider)||provider.GetString()!=_provider||
               !args.TryGetProperty("model",out var model)||model.GetString()!=CurrentModel)
                throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("当前账号或模型已变化，请重新打开聊天。", "Account or model changed. Reopen the chat."));
            if(method=="irAssistantImage")return await ImageAskAsync(args,turn.Token);
            void Delta(string text){
                if(!turn.IsCancellationRequested)post(new {@event="irAssistantDelta",requestId,text});
            }
            var answer=_provider=="custom"
                ? await _chat.AskAsync(args,Delta,(name,data)=>ToolAsync(name,data,"chat",turn.Token),_settings.AllowChatTools,turn.Token)
                : await ClientAskAsync(args,Delta,turn.Token);
            turn.Token.ThrowIfCancellationRequested();
            return answer;
        }finally{_turn=null;_turnId="";}
    }

    // Only allow short, path-free business messages back to external clients.
    private static string SafeError(string? s)=>s is {Length:>0 and <=140}&&!s.Contains('\\')&&!s.Contains('/')&&!s.Contains(':')?s:"素材不可用，请检查授权范围和请求参数。";
    private async Task<JsonElement> DispatchAsync(string name,JsonElement args,Access policy,string source,CancellationToken ct)
    {
        if(_requests.Count>=10)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请求过多，请稍后再试", "Too many requests. Try later."));
        var id=Guid.NewGuid().ToString("N");
        var task=new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        if(!_requests.TryAdd(id,task))throw new InvalidOperationException();
        try{
            post(new {@event="irAssistantRequest",requestId=id,name,args,scope=policy.Scope,source});
            return await task.Task.WaitAsync(TimeSpan.FromSeconds(18),ct).ConfigureAwait(false);
        }finally{_requests.TryRemove(id,out _);}
    }

    private async Task<object> ToolAsync(string name,JsonElement args,string source,CancellationToken ct)
    {
        var policy=_settings;
        void Guard(){
            ct.ThrowIfCancellationRequested();
            if(_closed||!ReferenceEquals(policy,_settings)||(source=="mcp"?!policy.Enabled:!policy.AllowChatTools))throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("授权已关闭或发生变化", "Access disabled or changed."));
            if(name=="ir_preview"&&!policy.AllowPreview)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先授权缩略图预览", "Allow thumbnail previews first."));
            if(name=="ir_organize"&&!policy.AllowDrafts)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("请先在 IR 中允许生成整理草稿", "Allow organization drafts in IR first."));
        }
        Guard();
        if(name is not ("ir_status" or "ir_search" or "ir_inspect" or "ir_albums" or "ir_preview" or "ir_organize")||
           args.ValueKind!=JsonValueKind.Object||args.GetRawText().Length>32768)throw new IrToolException("工具或参数无效");
        var data=await DispatchAsync(name,args,policy,source,ct).ConfigureAwait(false);
        Guard();
        if(name!="ir_preview")return data;
        var id=args.GetProperty("id").GetInt64();
        if(data.GetProperty("id").GetInt64()!=id)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("此素材未授权", "Access to this item was not granted."));
        var bytes=await Task.Run(()=>thumbnail(id,ct),ct).ConfigureAwait(false);
        // A selection, hidden folder or private state can change during decoding.
        var final=await DispatchAsync(name,args,policy,source,ct).ConfigureAwait(false);
        Guard();
        if(final.GetProperty("id").GetInt64()!=id)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("素材选择已变化", "Media selection changed."));
        if(source=="chat")return new {mimeType="image/jpeg",data=Convert.ToBase64String(bytes)};
        return new IrPreview(bytes);
    }

    // A feature switch never grants MCP access. Leave credentials, provider
    // preferences and saved transcripts intact, including unknown profile fields.
    internal static void PrepareManualEnable()
    {
        if (!File.Exists(FileName)) return;
        var info = new FileInfo(FileName);
        if (info.Length > 8192 || (info.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("ASSISTANT_CONFIG");
        var data = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(FileName))?.AsObject()
            ?? throw new InvalidDataException("ASSISTANT_CONFIG");
        var keys = data.Select(pair=>pair.Key).Where(key=>key.Equals("enabled", StringComparison.OrdinalIgnoreCase)).ToArray();
        if (!keys.Any(key=>data[key]?.GetValue<bool>()==true)) return;
        foreach (var key in keys) data[key]=false;
        var temp = FileName+"."+Guid.NewGuid().ToString("N")+".tmp";
        try { File.WriteAllText(temp,data.ToJsonString()); File.Move(temp,FileName,true); }
        finally { if (File.Exists(temp)) File.Delete(temp); }
    }

    private Task? _shutdown;
    internal Task ShutdownAsync() => _shutdown ??= StopAsync();
    public void Dispose() => _ = ShutdownAsync();

    private async Task StopAsync()
    {
        _closed=true;
        _connection=null;
        _generation.Cancel();
        Invalidate();
        _signIn?.Cancel();
        var server=_server;
        _server=null;
        var stopped=server?.DisposeAsync().AsTask() ?? Task.CompletedTask;
        _chat.Dispose();
        // An in-flight account setup can still own clients. Let it observe
        // cancellation before disposing the final set of account handles.
        await _configure.WaitAsync().ConfigureAwait(false);
        try
        {
            foreach (var client in _clients.Values) client.Dispose();
            _generation.Dispose();
        }
        finally { _configure.Release(); }
        await stopped.ConfigureAwait(false);
    }
}
