#nullable disable
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

// Shared by the .NET Framework installer and the desktop host.
namespace IR.Components {
internal static class MediaTools {
    static readonly string Spec=ReadSpec();
    static string ReadSpec(){
        using(var reader=new StreamReader(typeof(MediaTools).Assembly.GetManifestResourceStream("IR.Media.json")))return reader.ReadToEnd();
    }
    static string Pin(string name){
        var match=Regex.Match(Spec,"\""+Regex.Escape(name)+"\"\\s*:\\s*\"([a-zA-Z0-9_.-]+)\"");
        if(!match.Success)throw new InvalidDataException("media.json");
        return match.Groups[1].Value;
    }
    static readonly string[] Names={"ffmpeg.exe","ffprobe.exe"};
    static readonly object Gate=new object();
    static string Root {
        get {
#if NET
            if(RI.DesktopHost.App.TestRunUsesIsolatedData)return Path.Combine(RI.Infrastructure.Data.DatabaseFactory.DataDirectory,"MediaTools");
#endif
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"IR Studio","MediaTools");
        }
    }
    static string Managed=>Path.Combine(Root,Pin("build"));
    static string Choice=>Path.Combine(Root,"selected.txt");
    static string cached;
    static DateTime until;
    static string Stamp(string dir)=>string.Join(";",Names.Select(n=>new FileInfo(Path.Combine(dir,n))).Select(f=>f.Exists?f.Length+"-"+f.LastWriteTimeUtc.Ticks:"missing"));
    static string stamp;
    static bool Valid(string file,string hash){
        if(!File.Exists(file)||(File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)return false;
        using(var stream=File.OpenRead(file))
        using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","")==hash;
    }
    static bool Pinned(string dir)=>Names.All(n=>Valid(Path.Combine(dir,n),Pin(n)));
    static bool Local(string path)=>!string.IsNullOrEmpty(path)&&path.Length>=3&&char.IsLetter(path[0])&&path[1]==':'&&path[2]=='\\';
    static string Run(string path,string option){
        var si=new ProcessStartInfo(path,"-hide_banner "+option){WorkingDirectory=Path.GetDirectoryName(path),UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
        using(var p=Process.Start(si)){
            var output=p.StandardOutput.ReadToEndAsync();
            var error=p.StandardError.ReadToEndAsync();
            if(!p.WaitForExit(4000)){try{p.Kill();}catch{}return "";}
            return p.ExitCode==0&&output.Wait(1000)&&error.Wait(1000)?output.Result:"";
        }
    }
    private static bool Executable(string path){
        if(!File.Exists(path))return false;
        using(var file=File.OpenRead(path))
        using(var reader=new BinaryReader(file)){
            if(file.Length<512||reader.ReadUInt16()!=0x5a4d)return false;
            file.Position=60;
            var offset=reader.ReadInt32();
            if(offset<64||offset>file.Length-24)return false;
            file.Position=offset;
            return reader.ReadUInt32()==0x4550 && (reader.ReadUInt16() is 0x8664 or 0x14c);
        }
    }
    internal static bool Usable(string dir){
        try{
            if(!Local(dir)||!Names.All(n=>Executable(Path.Combine(dir,n))))return false;
            var encoder=Path.Combine(dir,Names[0]);
            foreach(var n in Names){
                var version=Regex.Match(Run(Path.Combine(dir,n),"-version"),"^"+Path.GetFileNameWithoutExtension(n)+@" version (?:n)?(\d+)\.");
                if(!version.Success||!int.TryParse(version.Groups[1].Value,out var major)||major<5)return false;
            }
            var list=Run(encoder,"-encoders");
            return Regex.IsMatch(list,@"\blibx264\b")&&Regex.IsMatch(list,@"\baac\b");
        }catch(Exception e) when(e is IOException||e is UnauthorizedAccessException||e is System.ComponentModel.Win32Exception||e is ArgumentException||e is InvalidOperationException){return false;}
    }
    static IEnumerable<string> Locations(string home){
        if(File.Exists(Choice))yield return File.ReadAllText(Choice).Trim();
        yield return Managed;
        foreach(var path in (Environment.GetEnvironmentVariable("PATH")??"").Split(';')){
            var dir=path.Trim().Trim('"');
            if(Local(dir))yield return dir;
        }
        yield return Path.Combine(Path.GetPathRoot(Environment.SystemDirectory),"ffmpeg","bin");
        var winget=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Microsoft","WinGet","Packages");
        if(Directory.Exists(winget))foreach(var pkg in Directory.GetDirectories(winget,"*FFmpeg*")){
            yield return Path.Combine(pkg,"bin");
            foreach(var d in Directory.GetDirectories(pkg,"ffmpeg*"))yield return Path.Combine(d,"bin");
        }
        yield return Path.Combine(home,"Runtime","Media");
    }
    internal static string Find(string home,bool refresh=false){
        lock(Gate){
            try{if(!refresh&&DateTime.UtcNow<until&&(cached==null||stamp==Stamp(cached)))return cached;}
            catch(IOException){}catch(UnauthorizedAccessException){}
            cached=null;
            try{
                foreach(var dir in Locations(home).Distinct(StringComparer.OrdinalIgnoreCase)){
                    if((IsManaged(dir)||dir==Path.Combine(home,"Runtime","Media"))&&!Pinned(dir))continue;
                    if(Usable(dir)){cached=dir;stamp=Stamp(dir);break;}
                }
            }catch(IOException){}catch(UnauthorizedAccessException){}
            until=DateTime.UtcNow.AddSeconds(cached==null?10:300);
            return cached;
        }
    }
    internal static bool Known(string name,string digest)=>Pin(Path.GetFileName(name))==digest;
    internal static bool IsManaged(string path)=>string.Equals(path,Managed,StringComparison.OrdinalIgnoreCase);
    static void Prepare(){
        Directory.CreateDirectory(Root);
        if((File.GetAttributes(Root)&FileAttributes.ReparsePoint)!=0)throw new IOException("Media directory");
    }
    internal static void Select(string dir){
        if(dir!=null&&!Usable(dir))throw new InvalidDataException("FFmpeg 5+ / FFprobe / libx264 / AAC");
        lock(Gate){
            Prepare();
            if(File.Exists(Choice)&&(File.GetAttributes(Choice)&FileAttributes.ReparsePoint)!=0)throw new IOException("Media settings");
            File.WriteAllText(Choice,dir??"");
            until=DateTime.MinValue;
        }
    }
    static readonly SemaphoreSlim DownloadGate=new SemaphoreSlim(1);
    internal static async Task Install(CancellationToken cancel,Action<int> report){
        await DownloadGate.WaitAsync(cancel).ConfigureAwait(false);
        var stage=Path.Combine(Root,Guid.NewGuid().ToString("N"));
        try {
            Prepare();
            Directory.CreateDirectory(stage);
            var file=Path.Combine(stage,"media.zip");
            var uri=new Uri("https://www.gyan.dev/ffmpeg/builds/packages/"+Pin("build")+".zip");
            using(var client=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false}){Timeout=TimeSpan.FromMinutes(15)})
            using(var response=await client.GetAsync(uri,HttpCompletionOption.ResponseHeadersRead,cancel).ConfigureAwait(false)){
                response.EnsureSuccessStatusCode();
                using(var input=await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                using(var output=File.Open(file,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                    byte[] buffer=new byte[131072];
                    int count,previous=-1;
                    while((count=await input.ReadAsync(buffer,0,buffer.Length,cancel).ConfigureAwait(false))>0){
                        if(output.Length+count>200L*1024*1024)throw new InvalidDataException();
                        output.Write(buffer,0,count);
                        int percent=(int)Math.Min(99,output.Length*100/Math.Max(1,response.Content.Headers.ContentLength??119467219));
                        if(percent!=previous)report(previous=percent);
                    }
                }
            }
            Extract(file,stage);
            File.Delete(file);
            cancel.ThrowIfCancellationRequested();
            lock(Gate){
                if(Directory.Exists(Managed)){
                    if((File.GetAttributes(Managed)&FileAttributes.ReparsePoint)!=0)throw new IOException("Media directory");
                    var saved=Managed+".old-"+Guid.NewGuid().ToString("N");
                    Directory.Move(Managed,saved);
                    try{Directory.Move(stage,Managed);}catch{Directory.Move(saved,Managed);throw;}
                    foreach(var name in Names)if(Valid(Path.Combine(saved,name),Pin(name)))File.Delete(Path.Combine(saved,name));
                    if(!Directory.EnumerateFileSystemEntries(saved).Any())Directory.Delete(saved);
                }else Directory.Move(stage,Managed);
                Select(null);
            }
            report(100);
        }finally{
            DownloadGate.Release();
            if(Directory.Exists(stage)&&(File.GetAttributes(stage)&FileAttributes.ReparsePoint)==0){
                foreach(var name in Names.Concat(new[]{"media.zip"}))File.Delete(Path.Combine(stage,name));
                if(!Directory.EnumerateFileSystemEntries(stage).Any())Directory.Delete(stage);
            }
        }
    }
    internal static void Extract(string file,string stage){
        if(!Valid(file,Pin("archiveSha256")))throw new InvalidDataException("SHA-256");
        using(var zip=new ZipArchive(File.OpenRead(file),ZipArchiveMode.Read))
        foreach(var name in Names){
            var entry=zip.GetEntry(Pin("build")+"/bin/"+name);
            if(entry==null||entry.Length>200L*1024*1024)throw new InvalidDataException(name);
            using(var input=entry.Open())
            using(var output=File.Open(Path.Combine(stage,name),FileMode.CreateNew,FileAccess.Write,FileShare.None))input.CopyTo(output);
        }
        if(!Pinned(stage)||!Usable(stage))throw new InvalidDataException("FFmpeg");
    }
    internal static void Remove(){
        lock(Gate){
            if(!Directory.Exists(Managed))return;
            Prepare();
            if((File.GetAttributes(Managed)&FileAttributes.ReparsePoint)!=0||!Pinned(Managed))throw new IOException("Media directory");
            foreach(var name in Names)File.Delete(Path.Combine(Managed,name));
            if(!Directory.EnumerateFileSystemEntries(Managed).Any())Directory.Delete(Managed);
            until=DateTime.MinValue;
        }
    }
}
}
