using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;


namespace RI.DesktopHost;

internal interface ILocalClient
{
    ClientLocator Locator { get; set; }
}

// Discovery is passive. Do not invoke an executable, a shell wrapper or a
// version probe to determine whether a command-line client is installed.
internal sealed record ClientLocator(string Key, string? ManualPath=null, string? Executable=null,
    string State="missing", string? Version=null)
{
    internal bool Available=>Executable!=null;
    internal static string FileName(string key)=>key switch{
        "codex"=>"codex.exe","antigravity"=>"agy.exe","claude"=>"claude.exe",
        _=>throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("未知客户端", "Unknown client"))
    };
    internal string Hint=>State switch{
        "ready"=>"已验证本机客户端 "+FileName(Key)+(Version==null?"":" · "+Version),
        "invalid"=>"检测到同名文件，但路径、文件类型或发布者签名未通过验证。请选择官方安装的 "+FileName(Key),
        "lost"=>"指定的客户端不可用，请重新选择或恢复自动检测。",
        "desktop"=>"已安装 Antigravity 桌面版，尚未找到 agy.exe 命令行客户端。",
        _=>"未检测到本机 "+FileName(Key)+"，可手动选择或查看官方安装说明。"
    };
    internal static async Task<string?> ChooseAsync(string key)
    {
        var app=System.Windows.Application.Current??throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("请在 IR 中选择本机客户端。", "Choose a local client in IR."));
        return await app.Dispatcher.InvokeAsync(()=>{
            var exe=FileName(key);
            var picker=new Microsoft.Win32.OpenFileDialog{Title=global::IRSnap.InterfaceLanguage.Text("选择本机官方客户端 ", "Select official local client ")+exe,Filter=exe+"|"+exe,
                CheckFileExists=true,CheckPathExists=true,Multiselect=false,AddExtension=false,
                DereferenceLinks=false,RestoreDirectory=true,AddToRecent=false};
            return picker.ShowDialog(app.MainWindow)==true?picker.FileName:null;
        });
    }

    private static string Local=>Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    private static string Home=>Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    private static string Programs=>Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
    private static string Roaming=>Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
    private static IEnumerable<string> Candidates(string key)
    {
        var name=FileName(key);
        if(key=="codex"){
            var bin=Path.Combine(Local,"OpenAI","Codex","bin");
            FileInfo[] versions=[];
            try{
                if(LocalDrive(bin)&&Directory.Exists(bin)&&!LinkedParents(new DirectoryInfo(bin)))
                    versions=new DirectoryInfo(bin).EnumerateDirectories()
                        .Where(d=>d.Name.Length is >=8 and <=64 && d.Name.All(char.IsAsciiHexDigit)&&!d.Attributes.HasFlag(FileAttributes.ReparsePoint))
                        .Select(d=>new FileInfo(Path.Combine(d.FullName,name))).Where(f=>f.Exists)
                        .OrderByDescending(f=>f.LastWriteTimeUtc).Take(12).ToArray();
            }catch(Exception ex)when(ex is IOException or UnauthorizedAccessException){}
            foreach(var f in versions)yield return f.FullName;
            yield return Path.Combine(bin,name);
            var npm=Path.Combine(Roaming,"npm","node_modules","@openai","codex");
            foreach(var arch in new[]{"x86_64","aarch64"}){
                var tail=Path.Combine("vendor",arch+"-pc-windows-msvc","codex",name);
                yield return Path.Combine(npm,tail);
                yield return Path.Combine(npm,"node_modules","@openai",arch=="x86_64"?"codex-win32-x64":"codex-win32-arm64",tail);
            }
        }else if(key=="antigravity"){
            foreach(var parent in new[]{Path.Combine(Local,"Programs"),Programs}){
                foreach(var sub in new[]{"Antigravity","Google/Antigravity","Antigravity CLI"}){
                    yield return Path.Combine(parent,sub,"bin",name);
                    yield return Path.Combine(parent,sub,"resources","app","bin",name);
                    yield return Path.Combine(parent,sub,name);
                }
            }
            yield return Path.Combine(Home,".antigravity","bin",name);
        }else{
            yield return Path.Combine(Local,"Programs","Claude Code",name);
            yield return Path.Combine(Programs,"Claude Code",name);
            yield return Path.Combine(Roaming,"npm","node_modules","@anthropic-ai","claude-code",name);
        }
        yield return Path.Combine(Home,".local","bin",name);
        yield return Path.Combine(Local,"Microsoft","WinGet","Links",name);
        foreach(var target in new[]{EnvironmentVariableTarget.User,EnvironmentVariableTarget.Machine,EnvironmentVariableTarget.Process}){
            foreach(var item in (Environment.GetEnvironmentVariable("PATH",target)??"").Split(';',StringSplitOptions.RemoveEmptyEntries)){
                var dir=Environment.ExpandEnvironmentVariables(item.Trim().Trim('"'));
                if(!Path.IsPathFullyQualified(dir)||dir.Contains('%'))continue;
                yield return Path.Combine(dir,name);
            }
        }
    }

    private static bool LocalDrive(string path)
    {
        if(!Path.IsPathFullyQualified(path)||path.Length<3||!char.IsAsciiLetter(path[0])||path[1]!=':'||
            path.AsSpan(2).Contains(':')||path.Any(char.IsControl))return false;
        return new DriveInfo(path[..3]).DriveType==DriveType.Fixed;
    }
    private static bool LinkedParents(DirectoryInfo? dir)
    {
        for(;dir!=null;dir=dir.Parent)
            if(dir.Attributes.HasFlag(FileAttributes.ReparsePoint))return true;
        return false;
    }
    private static bool Excluded(string path)
    {
        var parent=Path.GetDirectoryName(path);
        if(string.Equals(parent,Path.TrimEndingDirectorySeparator(Environment.CurrentDirectory),StringComparison.OrdinalIgnoreCase))return true;
        foreach(var root in new[]{AppContext.BaseDirectory,Path.GetTempPath(),Path.Combine(Local,"Temp"),Path.Combine(Environment.SystemDirectory,"..","Temp")}){
            var prefix=Path.TrimEndingDirectorySeparator(Path.GetFullPath(root))+Path.DirectorySeparatorChar;
            if(path.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))return true;
        }
        return false;
    }
    private static string? Resolve(string key,string proposed)
    {
        if(!LocalDrive(proposed)||!FileName(key).Equals(Path.GetFileName(proposed),StringComparison.OrdinalIgnoreCase))return null;
        var file=new FileInfo(proposed);
        if(Excluded(file.FullName)||!file.Exists||LinkedParents(file.Directory))return null;
        // Native installers and WinGet may expose a single file symlink.
        // Resolve it to a local, unlinked target and subsequently launch that
        // precise file, never the alias or an arbitrary chain of links.
        if(file.Attributes.HasFlag(FileAttributes.ReparsePoint)){
            var link=file.LinkTarget;
            if(string.IsNullOrEmpty(link))return null;
            var dest=Path.GetFullPath(link,file.DirectoryName!);
            if(!LocalDrive(dest)||Excluded(dest)||!dest.EndsWith(".exe",StringComparison.OrdinalIgnoreCase))return null;
            file=new FileInfo(dest);
            if(!file.Exists||LinkedParents(file.Directory)||file.Attributes.HasFlag(FileAttributes.ReparsePoint))return null;
        }
        return file.FullName;
    }
    internal static ClientLocator Detect(string key,string? manual)
    {
        var invalid=false;
        foreach(var candidate in (manual==null?Candidates(key):new[]{manual}).Distinct(StringComparer.OrdinalIgnoreCase)){
            try{
                if(!LocalDrive(candidate)||!File.Exists(candidate))continue;
                invalid=true;
                var path=Resolve(key,candidate);
                if(path==null)continue;
                using var file=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.Read);
                if(!OfficialSignature(key,path,file))continue;
                var info=FileVersionInfo.GetVersionInfo(path);
                var version=info.ProductVersion;
                if(string.IsNullOrWhiteSpace(version)||version.Length>48||version.Any(char.IsControl))version=null;
                return new(key,manual,path,"ready",version);
            }catch(Exception ex)when(ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException
                or System.Security.Cryptography.CryptographicException or System.ComponentModel.Win32Exception){ }
        }
        bool desktop=key=="antigravity"&&new[]{Path.Combine(Local,"Programs"),Programs}.Any(d=>File.Exists(Path.Combine(d,"Antigravity","Antigravity.exe")));
        return new(key,manual,null,invalid?"invalid":manual!=null?"lost":desktop?"desktop":"missing");
    }
    internal FileStream OpenTrusted()
    {
        if(Executable==null||Excluded(Executable)||!LocalDrive(Executable)||LinkedParents(new FileInfo(Executable).Directory)||
           File.GetAttributes(Executable).HasFlag(FileAttributes.ReparsePoint))throw new InvalidOperationException(Hint);
        var file=File.Open(Executable,FileMode.Open,FileAccess.Read,FileShare.Read);
        try{
            if(!OfficialSignature(Key,Executable,file))throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("客户端签名校验失败，请重新检测或选择官方客户端。", "Client signature check failed. Rescan or choose the official client."));
            return file;
        }catch{file.Dispose();throw;}
    }


    // Windows Authenticode chain verification (no UI or certificate downloads) plus publisher check.
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct TrustFile { public uint Size; public IntPtr Name, Handle, Subject; }
    [StructLayout(LayoutKind.Sequential)]
    private struct TrustData
    {
        public uint Size;
        public IntPtr Callback, Caller;
        public uint UI, Revocation, Choice;
        public IntPtr File;
        public uint StateAction;
        public IntPtr State, Reference;
        public uint Flags, Context;
        public IntPtr Signature;
    }
    [DllImport("wintrust.dll", ExactSpelling = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern int WinVerifyTrust(IntPtr hwnd, ref Guid action, ref TrustData data);

    [DllImport("wintrust.dll", ExactSpelling = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern IntPtr WTHelperProvDataFromStateData(IntPtr state);
    [DllImport("wintrust.dll", ExactSpelling = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern IntPtr WTHelperGetProvSignerFromChain(IntPtr provider, uint index, int counterSign, uint counterIndex);
    [DllImport("wintrust.dll", ExactSpelling = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern IntPtr WTHelperGetProvCertFromChain(IntPtr signer, uint index);
    [StructLayout(LayoutKind.Sequential)]
    private struct SignerCertificate { public uint Size; public IntPtr Cert; }

    private static bool OfficialSignature(string key,string path, FileStream file)
    {
        var name = Marshal.StringToHGlobalUni(path);
        var ptr = Marshal.AllocHGlobal(Marshal.SizeOf<TrustFile>());
        try
        {
            Marshal.StructureToPtr(new TrustFile { Size = (uint)Marshal.SizeOf<TrustFile>(), Name = name,
                Handle = file.SafeFileHandle.DangerousGetHandle() }, ptr, false);
            var policy = new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
            var data = new TrustData { Size = (uint)Marshal.SizeOf<TrustData>(), UI = 2, Choice = 1,
                File = ptr, Flags = 0x1000, StateAction = 1 };
            try
            {
                if (WinVerifyTrust(new IntPtr(-1), ref policy, ref data) != 0 || data.State == IntPtr.Zero) return false;
                var provider = WTHelperProvDataFromStateData(data.State);
                if (provider == IntPtr.Zero) return false;
                var signer = WTHelperGetProvSignerFromChain(provider, 0, 0, 0);
                if (signer == IntPtr.Zero) return false;
                var certificate = WTHelperGetProvCertFromChain(signer, 0);
                if (certificate == IntPtr.Zero) return false;
                var entry = Marshal.PtrToStructure<SignerCertificate>(certificate);
                if (entry.Cert == IntPtr.Zero || entry.Size < Marshal.SizeOf<SignerCertificate>()) return false;
                using var cert = new X509Certificate2(entry.Cert);
                var signerName=cert.GetNameInfo(X509NameType.SimpleName,false);
                var product=FileVersionInfo.GetVersionInfo(path).ProductName;
                // The signed native Rust/Go programs sometimes have no Windows
                // version resource. Never accept another named desktop product.
                bool Matches(string name)=>string.IsNullOrWhiteSpace(product)||product.Contains(name,StringComparison.OrdinalIgnoreCase);
                return key switch{
                    "codex" => (signerName is "OpenAI OpCo, LLC" or "OpenAI, L.L.C.")&&Matches("Codex"),
                    "antigravity" => signerName=="Google LLC"&&Matches("Antigravity"),
                    "claude" => (signerName is "Anthropic, PBC" or "Anthropic PBC")&&Matches("Claude Code"),
                    _ => false
                };
            }
            finally
            {
                data.StateAction = 2;
                WinVerifyTrust(new IntPtr(-1), ref policy, ref data);
            }
        }
        finally { Marshal.FreeHGlobal(ptr); Marshal.FreeHGlobal(name); }
    }
}
