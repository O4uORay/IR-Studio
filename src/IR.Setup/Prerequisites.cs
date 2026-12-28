using System;
using System.IO;
using System.Diagnostics;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Win32;

namespace IR.Setup
{
    internal sealed class Checks
    {
        internal int Build, Machine;
        internal Version Web, Cpp;
        internal bool Video, Phone;
        internal const int MinimumWindows=19041;
        internal static readonly Version WebMinimum=new Version(124,0);
        internal static readonly Version CppMinimum=new Version(14,44);
        internal bool Supported => Machine==0x8664 && Build>=MinimumWindows;
        internal bool NeedsWeb => Web==null || Web<WebMinimum;
        internal bool NeedsCpp => Cpp==null || Cpp<CppMinimum;
        internal bool Ready => Supported && !NeedsCpp && !NeedsWeb;
        internal string Arch => Machine==0x8664?"x64":Machine==0xaa64?"ARM64":Machine==0x14c?"x86":"?";
        [DllImport("kernel32.dll")] static extern bool IsWow64Process2(IntPtr process,out ushort processMachine,out ushort nativeMachine);
        [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
        static string Value(RegistryHive hive,RegistryView view,string key,string name)
        {
            try {
                using(var reg=RegistryKey.OpenBaseKey(hive,view))
                using(var k=reg.OpenSubKey(key)) return Convert.ToString(k?.GetValue(name));
            } catch {return "";}
        }
        static Version FileVersion(string path)
        {
            if(!File.Exists(path))return null;
            try {
                var v=FileVersionInfo.GetVersionInfo(path);
                return new Version(v.FileMajorPart,v.FileMinorPart,v.FileBuildPart,v.FilePrivatePart);
            } catch{return null;}
        }
        static bool Available(string name,string extra=null)
        {
            var dirs=(Environment.GetEnvironmentVariable("PATH")??"").Split(';').Concat(new[]{extra});
            foreach(var item in dirs){
                try {
                    string path=(item??"").Trim().Trim('"');
                    if(path.Length>3 && path[1]==':' && path[2]=='\\' && File.Exists(Path.Combine(path,name)))return true;
                }catch{}
            }
            return false;
        }
        static bool VideoPair(string folder)=>File.Exists(Path.Combine(folder,"ffmpeg.exe"))&&File.Exists(Path.Combine(folder,"ffprobe.exe"));
        internal static Checks Inspect()
        {
            var c=new Checks();
            int.TryParse(Value(RegistryHive.LocalMachine,RegistryView.Registry64,@"SOFTWARE\Microsoft\Windows NT\CurrentVersion","CurrentBuildNumber"),out c.Build);
            try { ushort proc,native;if(IsWow64Process2(GetCurrentProcess(),out proc,out native))c.Machine=native; }
            catch(EntryPointNotFoundException){}
            if(!c.Supported)return c;
            const string key=@"Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
            foreach(var user in new[]{false,true}) {
                Version v;
                if(!Version.TryParse(Value(user?RegistryHive.CurrentUser:RegistryHive.LocalMachine,user?RegistryView.Registry64:RegistryView.Registry32,key,"pv"),out v))continue;
                var baseDir=Environment.GetFolderPath(user?Environment.SpecialFolder.LocalApplicationData:Environment.SpecialFolder.ProgramFilesX86);
                var actual=FileVersion(Path.Combine(baseDir,@"Microsoft\EdgeWebView\Application",v.ToString(),"msedgewebview2.exe"));
                if(actual!=null && (c.Web==null || actual>c.Web))c.Web=actual;
            }
            foreach(var name in new[]{"msvcp140.dll","msvcp140_1.dll","vcruntime140.dll","vcruntime140_1.dll"}) {
                var actual=FileVersion(Path.Combine(Environment.SystemDirectory,name));
                if(actual==null){c.Cpp=null;break;}
                if(c.Cpp==null||actual<c.Cpp)c.Cpp=actual;
            }
            var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            c.Phone=Available("adb.exe") || new[]{Environment.GetEnvironmentVariable("ANDROID_HOME"),
                Environment.GetEnvironmentVariable("ANDROID_SDK_ROOT"),Path.Combine(local,"Android","Sdk")}
                .Any(s=>!string.IsNullOrWhiteSpace(s) && s.Length>2 && s[1]==':' && File.Exists(Path.Combine(s,"platform-tools","adb.exe")));
            c.Video=Available("ffmpeg.exe") && Available("ffprobe.exe");
            if(!c.Video){
                var fallback=Path.Combine(Path.GetPathRoot(Environment.SystemDirectory),"ffmpeg","bin");
                c.Video=VideoPair(fallback);
                var packages=Path.Combine(local,"Microsoft","WinGet","Packages");
                try {
                    if(!c.Video && Directory.Exists(packages))
                        c.Video=Directory.EnumerateDirectories(packages,"*FFmpeg*").Any(d=>
                            VideoPair(Path.Combine(d,"bin"))||Directory.EnumerateDirectories(d,"ffmpeg*").Any(n=>VideoPair(Path.Combine(n,"bin"))));
                }catch(IOException){}catch(UnauthorizedAccessException){}
            }
            return c;
        }
    }

    internal sealed class Prerequisite
    {
        internal static readonly Prerequisite Web=new Prerequisite("WebView2",
            "https://go.microsoft.com/fwlink/p/?LinkId=2124703",
            "MicrosoftEdgeWebview2Setup.exe","MicrosoftEdgeWebView2RuntimeInstallerX64.exe",
            "63E5BF691A7EF836950A28AB98DCA63A0572BDADABE15A69588E61CF7F1812A1");
        internal static readonly Prerequisite Cpp=new Prerequisite("Visual C++ x64",
            "https://aka.ms/vc14/vc_redist.x64.exe","vc_redist.x64.exe","vc_redist.x64.exe",
            "7ACA0477C32519E54D888102ECF02495C8C05F83D61858A73BF75958DDC29835");
        internal readonly string Name,Url,Filename,Offline,Pin;
        Prerequisite(string name,string url,string filename,string offline,string pin)
        {Name=name;Url=url;Filename=filename;Offline=offline;Pin=pin;}
        internal static bool Trusted(Uri uri) {
            if(uri==null||uri.Scheme!=Uri.UriSchemeHttps||!uri.IsDefaultPort||uri.UserInfo.Length!=0)return false;
            var h=uri.IdnHost.ToLowerInvariant();
            return h=="aka.ms"||h.EndsWith(".microsoft.com",StringComparison.Ordinal)||h=="microsoft.com"||h.EndsWith(".microsoftedge.net",StringComparison.Ordinal);
        }
        internal async Task Fetch(string output,CancellationToken ct,Action<long,long> progress)
        {
            using(var handler=new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,UseDefaultCredentials=false})
            using(var client=new HttpClient(handler))
            using(var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct)) {
                timeout.CancelAfter(TimeSpan.FromMinutes(5));
                var uri=new Uri(Url);
                for(int i=0;i<7 && Trusted(uri);i++) {
                    using(var r=await client.GetAsync(uri,HttpCompletionOption.ResponseHeadersRead,timeout.Token).ConfigureAwait(false)){
                        if((int)r.StatusCode>=300&&(int)r.StatusCode<400&&r.Headers.Location!=null){uri=new Uri(uri,r.Headers.Location);continue;}
                        r.EnsureSuccessStatusCode();
                        long total=r.Content.Headers.ContentLength??0,done=0;
                        using(var input=await r.Content.ReadAsStreamAsync().ConfigureAwait(false))
                        using(var file=new FileStream(output,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                            var buffer=new byte[131072];int read;
                            while((read=await input.ReadAsync(buffer,0,buffer.Length,timeout.Token).ConfigureAwait(false))>0){
                                if((done+=read)>64L*1024*1024)throw new InvalidDataException();
                                file.Write(buffer,0,read);progress(done,total);
                            }
                            if(done==0||total>0 && done!=total)throw new InvalidDataException();
                        }
                        return;
                    }
                }
            }
            throw new InvalidDataException();
        }
        internal void Validate(string path,bool offline)
        {
            // The x64 Evergreen standalone file and its small online bootstrapper
            // both identify as MicrosoftEdgeUpdateSetup.exe. Pin each payload.
            string approved=offline && this==Web?
                "3676000D661EF2532B384D985C4E508862F3F7C0426A9E7C66895C28D9F0C8AC":Pin;
            if(Files.Hash(path)!=approved)throw new InvalidDataException("hash");
            if(!Trust.Verify(path))throw new InvalidDataException("signature");
            using(var cert=new X509Certificate2(X509Certificate.CreateFromSignedFile(path))) {
                if(cert.GetNameInfo(X509NameType.SimpleName,false)!="Microsoft Corporation")throw new InvalidDataException("publisher");
            }
            var v=FileVersionInfo.GetVersionInfo(path);
            bool match=this==Cpp ? string.Equals(v.OriginalFilename,Filename,StringComparison.OrdinalIgnoreCase)
                    && (v.ProductName??"").IndexOf("Visual C++",StringComparison.OrdinalIgnoreCase)>=0
                    && new Version(v.FileMajorPart,v.FileMinorPart)>=Checks.CppMinimum
                : v.OriginalFilename=="MicrosoftEdgeUpdateSetup.exe"&&v.ProductName=="Microsoft Edge Update";
            if(!match)throw new InvalidDataException("product");
        }
        internal async Task Install(string offlineFile,CancellationToken ct,Action<long,long> progress) {
            string stage=Path.Combine(Path.GetTempPath(),"IRSetup-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(stage);
            bool local=offlineFile!=null;
            string path=Path.Combine(stage,local?Offline:Filename);
            try {
                if(local){
                    Files.Safe(offlineFile);
                    if(new FileInfo(offlineFile).Length>512L*1024*1024)throw new InvalidDataException("size");
                    File.Copy(offlineFile,path,false);
                }
                else await Fetch(path,ct,progress).ConfigureAwait(false);
                using(var hold=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read)){
                    Validate(path,local);
                    ct.ThrowIfCancellationRequested();
                    progress(-1,0);
                    using(var proc=Process.Start(new ProcessStartInfo(path,this==Web?"/silent /install":"/install /norestart"){
                        UseShellExecute=true,WorkingDirectory=stage,Verb=this==Cpp?"runas":"open",WindowStyle=this==Cpp?ProcessWindowStyle.Normal:ProcessWindowStyle.Hidden
                    })){
                        proc.WaitForExit();
                        if(proc.ExitCode==3010||proc.ExitCode==1641)throw new InvalidOperationException("reboot");
                        var after=Checks.Inspect();
                        if(this==Web?after.NeedsWeb:after.NeedsCpp)throw new InvalidOperationException("runtime "+proc.ExitCode);
                    }
                }
            } finally {
                try{if(File.Exists(path))File.Delete(path);Directory.Delete(stage,false);}catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
    }

    internal static class Trust
    {
        [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
        struct FileInfo { public uint size; [MarshalAs(UnmanagedType.LPWStr)] public string path; public IntPtr handle,subject; }
        [StructLayout(LayoutKind.Sequential)]
        struct Data {
            public uint size;
            public IntPtr policy,client;
            public uint ui,revoke,choice;
            public IntPtr file;
            public uint action;
            public IntPtr state,url;
            public uint flags,context;
            public IntPtr settings;
        }
        [DllImport("wintrust.dll",ExactSpelling=true)]
        static extern int WinVerifyTrust(IntPtr hwnd,ref Guid action,ref Data data);
        internal static bool Verify(string path) {
            var action=new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
            var f=new FileInfo{size=(uint)Marshal.SizeOf(typeof(FileInfo)),path=path};
            var ptr=Marshal.AllocHGlobal((int)f.size);
            Marshal.StructureToPtr(f,ptr,false);
            var d=new Data{size=(uint)Marshal.SizeOf(typeof(Data)),ui=2,choice=1,file=ptr,action=1,flags=0x1000};
            try {return WinVerifyTrust(new IntPtr(-1),ref action,ref d)==0;}
            finally {
                d.action=2;WinVerifyTrust(new IntPtr(-1),ref action,ref d);
                Marshal.DestroyStructure(ptr,typeof(FileInfo));Marshal.FreeHGlobal(ptr);
            }
        }
    }
}

