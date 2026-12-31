using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;

namespace RI.DesktopHost;

// An ACP client for Google's unmodified personal-use CLI. Never import or parse
// credentials from the user's regular Google, Antigravity or Gemini profile.
internal sealed class AntigravityAccount(string root) : IIrAccount, ILocalClient
{
    public ClientLocator Locator {get;set;}=new("antigravity");
    private readonly string _home=Path.GetFullPath(root);
    private readonly SemaphoreSlim _gate=new(1,1);
    private readonly CancellationTokenSource _life=new();
    private string Marker=>Path.Combine(_home,"ir-google-linked");
    private string Workspace=>Path.Combine(_home,"workspace");
    private static AccountInfo Off(string detail)=>new(false,detail,[]);
    public bool Available=>Locator.Available;

    public Task<AccountInfo> CheckAsync(CancellationToken ct)
    {
        if(!Available)return Task.FromResult(Off("未找到本机 Antigravity 命令行客户端"));
        if(!File.Exists(Marker))return Task.FromResult(Off("使用 Google 账号连接 Antigravity"));
        return ConnectAsync(null,ct);
    }

    public Task<AccountInfo> LoginAsync(Action<string> notice,CancellationToken ct)=>ConnectAsync(notice,ct);

    private async Task<AccountInfo> ConnectAsync(Action<string>? notice,CancellationToken ct)
    {
        try{
            return await RunAsync(notice!=null?300:45,false,async (wire,hello,token)=>{
                if(notice!=null){
                    var offered=hello.TryGetProperty("authMethods",out var methods)&&
                        methods.EnumerateArray().Any(x=>AntigravityWire.Text(x,"id")=="oauth-personal");
                    if(!offered)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("Google 组件未提供个人账号登录，请检查版本", "Google component does not support personal sign-in. Check its version."));
                    notice("请在 Google 官方网页完成授权。若浏览器没有置前，可查看浏览器标签页。");
                    await wire.CallAsync("authenticate",new {methodId="oauth-personal"},token);
                }
                var ready=await wire.CallAsync("session/new",new {cwd=Workspace,mcpServers=Array.Empty<object>()},token);
                if(AntigravityWire.Text(ready,"sessionId")=="")throw new InvalidOperationException("无法创建 Google 对话");
                var models=AntigravityWire.Models(ready);
                if(notice!=null)File.WriteAllText(Marker,"ACP v1",Encoding.UTF8);
                return new AccountInfo(true,"已通过 Google Antigravity 连接",models);
            },ct);
        }catch(AntigravityAuthRequired){
            return Off("需要使用 Google 账号完成授权");
        }
    }

    public async Task LogoutAsync(CancellationToken ct)
    {
        if(!File.Exists(Marker))return;
        try{
            await RunAsync(30,false,async (wire,hello,token)=>{
                if(!hello.TryGetProperty("agentCapabilities",out var caps)||!caps.TryGetProperty("auth",out var auth)||
                   !auth.TryGetProperty("logout",out var logout)||logout.ValueKind!=JsonValueKind.Object)
                    throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("当前 Google 组件不支持退出，请检查组件版本", "This Google component cannot sign out. Check its version."));
                await wire.CallAsync("logout",new {},token);
                return true;
            },ct);
        }catch(AntigravityAuthRequired){/* The provider has already ended the login. */}
        File.Delete(Marker);
    }

    public async Task<string> AskAsync(AccountRequest request,CancellationToken ct)
    {
        if(!File.Exists(Marker))throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请先连接 Google 账号", "Connect your Google account first."));
        try{
            return await RunAsync(180,request.AllowTools,async (wire,hello,token)=>{
                if(request.ImageJpeg!=null){
                    SingleImage.Question(request);
                    if(!AntigravityWire.CanReadImages(hello))throw new InvalidOperationException(SingleImage.Unsupported);
                }
                var servers=Array.Empty<object>();
                if(request.AllowTools){
                    var endpoint=request.Endpoint;
                    if(endpoint==null||endpoint.Scheme!="http"||endpoint.Host!="127.0.0.1"||endpoint.AbsolutePath!="/mcp"||
                       endpoint.UserInfo!=""||endpoint.Query!=""||endpoint.Fragment!=""||
                       string.IsNullOrWhiteSpace(request.Token)||request.Token.Any(char.IsControl)||
                       !hello.GetProperty("agentCapabilities").TryGetProperty("mcpCapabilities",out var supported)||
                       !supported.TryGetProperty("http",out var http)||http.ValueKind!=JsonValueKind.True)
                        throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无法建立受限图库连接，请检查图库权限", "Cannot establish a restricted library connection. Check permissions."));
                    servers=[new {type="http",name="ir_studio",url=endpoint.AbsoluteUri,
                        headers=new[]{new {name="Authorization",value="Bearer "+request.Token}}}];
                }
                // Use a fresh session so the temporary MCP grant is never reused
                // across turns. Pass only the IR-visible conversation, as text.
                var session=await wire.CallAsync("session/new",new {cwd=Workspace,mcpServers=servers},token);
                return await wire.AskAsync(session,request,token);
            },ct);
        }catch(AntigravityAuthRequired){throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("Google 登录已过期，请重新连接", "Google sign-in expired. Reconnect your account."));}
    }

    private static void PrepareDirectory(string path)
    {
        Directory.CreateDirectory(path);
        if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("Google 账号目录不能为链接", "Google account folder cannot be a link."));
    }

    private void PrepareHome(bool allowTools)
    {
        PrepareDirectory(_home);
        foreach(string name in new[]{"workspace","tmp","roaming","local","ir-identity","ir-identity/ir-data"})
            PrepareDirectory(Path.Combine(_home,name));
        // This app-created profile is intentionally different from ~/.gemini.
        // The CLI owns its own OAuth state. Only this dedicated settings file
        // controls filesystem, network, shell and allowed IR tools.
        var allowed=new[]{"ir_status","ir_search","ir_inspect","ir_albums","ir_preview","ir_organize"};
        var deny=new List<string>{"command(*)","read_file(*)","write_file(*)","read_url(*)","execute_url(*)"};
        if(!allowTools)deny.Add("mcp(*)");
        var policy=new {
            toolPermission="request-review",agentMode="",enableTerminalSandbox=true,
            allowNonWorkspaceAccess=false,historySize=0,showThinking=false,sharedServer="off",disableSlashCommands=true,
            permissions=new {
                deny, ask=Array.Empty<string>(),
                allow=allowTools?allowed.Select(name=>$"mcp(ir_studio/{name})").ToArray():Array.Empty<string>()
            }
        };
        var dest=Path.Combine(_home,"ir-identity","ir-data","settings.json");
        var tmp=dest+"."+Guid.NewGuid().ToString("N")+".tmp";
        try{File.WriteAllBytes(tmp,JsonSerializer.SerializeToUtf8Bytes(policy));File.Move(tmp,dest,true);}
        finally{if(File.Exists(tmp))File.Delete(tmp);}
    }

    private ProcessStartInfo Launch(string binary)
    {
        var p=new ProcessStartInfo(binary){
            WorkingDirectory=Workspace,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardInputEncoding=new UTF8Encoding(false),StandardOutputEncoding=new UTF8Encoding(false),
            StandardErrorEncoding=new UTF8Encoding(false)
        };
        p.Environment.Clear();
        foreach(var key in new[]{"SystemRoot","WINDIR","PATHEXT","ComSpec","SystemDrive","OS","PROCESSOR_ARCHITECTURE"})
            if(Environment.GetEnvironmentVariable(key) is string value)p.Environment[key]=value;
        p.Environment["PATH"]=Environment.SystemDirectory;
        p.Environment["HOME"]=p.Environment["USERPROFILE"]=_home;
        p.Environment["LOCALAPPDATA"]=Path.Combine(_home,"local");
        p.Environment["APPDATA"]=Path.Combine(_home,"roaming");
        p.Environment["TEMP"]=p.Environment["TMP"]=Path.Combine(_home,"tmp");
        foreach(var arg in new[]{"acp","--process-per-session","--disable-telemetry","--sandbox",
            "--include-default-customizations=false","--gemini-dir","ir-identity","--app-data-dir","ir-data","--log-file","NUL"})
            p.ArgumentList.Add(arg);
        return p;
    }

    private async Task<T> RunAsync<T>(int seconds,bool tools,
        Func<AntigravityWire,JsonElement,CancellationToken,Task<T>> action,CancellationToken ct)
    {
        using var timer=CancellationTokenSource.CreateLinkedTokenSource(ct,_life.Token);
        timer.CancelAfter(TimeSpan.FromSeconds(seconds));
        var token=timer.Token;
        await _gate.WaitAsync(token);
        try{
            using var file=await Task.Run(Locator.OpenTrusted,token).ConfigureAwait(false);
            token.ThrowIfCancellationRequested();
            PrepareHome(tools);
            using var process=new Process{StartInfo=Launch(file.Name)};
            if(!process.Start())throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("Google 官方组件未能启动", "Could not start the official Google component."));
            try{
                // Never reflect provider logs or callback URLs into the chat.
                _=process.StandardError.BaseStream.CopyToAsync(Stream.Null,token);
                var wire=new AntigravityWire(process.StandardOutput,process.StandardInput);
                var ready=await wire.CallAsync("initialize",new {protocolVersion=1,
                    clientInfo=new{name="ir-studio",version="1.2.0"},
                    clientCapabilities=new{fs=new{readTextFile=false,writeTextFile=false},terminal=false}},token);
                if(ready.GetProperty("protocolVersion").GetInt32()!=1)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("Google 组件版本不兼容", "Incompatible Google component version."));
                return await action(wire,ready,token);
            }
            finally{
                try{
                    process.StandardInput.Close();
                    using var grace=new CancellationTokenSource(1200);
                    await process.WaitForExitAsync(grace.Token);
                }catch(Exception ex)when(ex is OperationCanceledException or IOException or InvalidOperationException){}
                if(!process.HasExited)try{process.Kill(true);}catch(Exception ex)when(ex is InvalidOperationException or System.ComponentModel.Win32Exception){}
            }
        }
        catch(OperationCanceledException)when(!ct.IsCancellationRequested&&!_life.IsCancellationRequested){
            throw new TimeoutException(global::IRSnap.InterfaceLanguage.Text("Google 授权或响应超时，请重试", "Google authorization or response timed out. Try again."));
        }
        catch(Exception e)when(e is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception or JsonException or KeyNotFoundException){
            throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("无法启动 Google 组件或读取它的响应，请检查本机组件与登录状态。", "Cannot start or read the Google component. Check installation and sign-in."));
        }
        finally{_gate.Release();}
    }

    public void Dispose()=>_life.Cancel();
}

internal sealed class AntigravityAuthRequired : Exception { }

