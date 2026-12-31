using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Reflection;
using System.Threading;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Diagnostics;
using Microsoft.Win32;

namespace IR.Setup
{
    internal static class Files
    {
        internal static Stream Resource(string key) =>
            Assembly.GetExecutingAssembly().GetManifestResourceStream(key) ?? throw new InvalidDataException("Resource "+key);
        internal static string Hash(Stream stream) {
            using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(stream)).Replace("-","");
        }
        internal static string Hash(string path) {
            using(var f=File.OpenRead(path)) return Hash(f);
        }
        internal static bool Same(string a,string b) => string.Equals(a,b,StringComparison.OrdinalIgnoreCase);
        internal static bool Inside(string item,string parent) => Same(item,parent) ||
            item.StartsWith(parent.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase);
        internal static void Safe(string path)
        {
            for(string f=path; !string.IsNullOrEmpty(f);f=Path.GetDirectoryName(f)){
                try {if((File.GetAttributes(f)&FileAttributes.ReparsePoint)!=0)throw new IOException("linked");}
                catch(FileNotFoundException){}catch(DirectoryNotFoundException){}
            }
        }
        internal static string Clean(string raw) {
            var s=(raw??"").Trim().Replace('/','\\').TrimEnd('\\');
            if(s.Length<4||s.Length>182||s[1]!=':'||s[2]!='\\'||!char.IsLetter(s[0])||
               s.Substring(2).Contains(":")||s.IndexOfAny(new[]{'*','?','"','<','>','|'})>=0||
               !Same(s,Path.GetFullPath(s))||s.Substring(3).Split('\\').Any(x=>x.Length==0||x.EndsWith(" ")||x.EndsWith(".")))
                throw new IOException("path");
            Safe(s);
            if(s.Substring(3).Split('\\').Any(x=>System.Text.RegularExpressions.Regex.IsMatch(
                x,@"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$",System.Text.RegularExpressions.RegexOptions.IgnoreCase)))throw new IOException("path");
            var drive=new DriveInfo(Path.GetPathRoot(s));
            if(!drive.IsReady || (drive.DriveType!=DriveType.Fixed && drive.DriveType!=DriveType.Removable))throw new IOException("drive");
            return s;
        }
        internal static bool Empty(string s)=>!Directory.Exists(s)||!Directory.EnumerateFileSystemEntries(s).Any();
        internal static void Probe(string s) {
            if(File.Exists(s))throw new IOException("path");
            for(var d=new DirectoryInfo(s);d!=null;d=d.Parent){
                if(!d.Exists)continue;
                using(var f=new FileStream(Path.Combine(d.FullName,".ir-write-"+Guid.NewGuid().ToString("N")),FileMode.CreateNew,
                    FileAccess.Write,FileShare.None,1,FileOptions.DeleteOnClose)) f.WriteByte(1);
                return;
            }
            throw new IOException("path");
        }
        internal static readonly JavaScriptSerializer Json = new JavaScriptSerializer{ MaxJsonLength=32768,RecursionLimit=6 };
        internal static byte[] Bytes(string s)=>new System.Text.UTF8Encoding(false).GetBytes(s);
    }

    internal sealed class Plan
    {
        public string Home,Data,Cache;
        public string Language { get; set; }
        public bool English,Desktop=true,Menu=true;
    }
    internal sealed class Receipt
    {
        public string Id {get;set;}
        public string Home {get;set;}
        public string Data {get;set;}
        public string Cache {get;set;}
        public string Version {get;set;}
        public bool Removed {get;set;}
        public string Desktop {get;set;}
        public string Menu {get;set;}
        // An absent value identifies a receipt from the previous preview.
        public int ShortcutFormat {get;set;}
        public int DesktopSlot {get;set;}
        public int MenuSlot {get;set;}
        public Dictionary<string,string> Hashes {get;set;}
        public string Owner()=>Id+"\n"+Home;
        public string Marker()=>"IR_STUDIO_SETUP_V1\nPROFILE="+Id+"\nDATA="+Data+"\nCACHE="+Cache+"\n";
    }

    // All mutations are limited to known individual files. No directory mirroring
    // or recursive removal, including during rollback and uninstallation.
    internal sealed class Transaction:IDisposable
    {
        readonly List<Action> undo=new List<Action>(),cleanup=new List<Action>();
        readonly HashSet<string> folders=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        public void Mkdir(string path){
            Files.Safe(path);
            if(Directory.Exists(path))return;
            if(File.Exists(path))throw new IOException("occupied");
            Mkdir(Path.GetDirectoryName(path));
            Directory.CreateDirectory(path);Files.Safe(path);
            if(folders.Add(path))undo.Add(()=>{if(Files.Empty(path))Directory.Delete(path,false);});
        }
        public void Stage(string target,string oldHash,Action<string> writer){
            Files.Safe(target);
            Mkdir(Path.GetDirectoryName(target));
            string id=Guid.NewGuid().ToString("N");
            string backup=target+".prev-"+id;
            string stage=Path.Combine(Path.GetDirectoryName(target),".ir-"+id+Path.GetExtension(target));
            try{
                if(writer!=null)writer(stage);
                Files.Safe(target);
                bool exists=File.Exists(target);
                if(exists && (oldHash==null || !Files.Same(Files.Hash(target),oldHash)))throw new IOException("modified");
                if(!exists && writer==null)return;
                if(exists) {
                    if(writer==null)File.Move(target,backup);
                    else File.Replace(stage,target,backup,true);
                    undo.Add(()=>{Files.Safe(target);if(File.Exists(target))File.Replace(backup,target,null,true);else File.Move(backup,target);});
                    cleanup.Add(()=>File.Delete(backup));
                }else{
                    File.Move(stage,target);
                    undo.Add(()=>{Files.Safe(target);File.Delete(target);});
                }
            }finally{if(File.Exists(stage))File.Delete(stage);}
        }
        public void Text(string path,string s,string old=null)=>Stage(path,old,x=>File.WriteAllBytes(x,Files.Bytes(s)));
        public void Commit(){
            undo.Clear();
            foreach(var item in cleanup)try{item();}catch(IOException){}catch(UnauthorizedAccessException){}
        }
        public void Dispose(){
            bool failed=false;
            for(int i=undo.Count-1;i>=0;i--)try{undo[i]();}catch{failed=true;}
            if(failed)throw new IOException("rollback");
        }
    }

    internal sealed class PackageEntry
    {
        public string Name,Key,Digest;
        public long Size;
    }
    internal class Distribution
    {
        internal virtual string Desktop => Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        internal virtual string Menu => Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        const string UninstallKey=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\IRStudioPreviewRay";
        internal virtual string Registered() {
            using(var k=Registry.CurrentUser.OpenSubKey(UninstallKey))return k?.GetValue("InstallLocation") as string;
        }
        internal virtual void Register(Receipt r)
        {
            if(r.Removed){
                IR.Components.FileIntegration.SetWidgetStartup(r.Home,false);
                IR.Components.FileIntegration.Remove(r.Home);
                if(Files.Same(Registered(),r.Home))Registry.CurrentUser.DeleteSubKey(UninstallKey,false);
                return;
            }
            using(var key=Registry.CurrentUser.CreateSubKey(UninstallKey)){
                key.SetValue("DisplayName","IR Studio");
                key.SetValue("DisplayVersion",r.Version);
                key.SetValue("Publisher","Ray");
                key.SetValue("DisplayIcon","\""+Path.Combine(r.Home,"IR.exe")+"\",0");
                key.SetValue("InstallLocation",r.Home);
                key.SetValue("UninstallString","\""+Path.Combine(r.Home,Installer.RemovalName(r))+"\"");
                key.SetValue("NoModify",1);key.SetValue("NoRepair",1);
            }
        }
        internal static void Shortcut(string file,string home){
            var shellType=Type.GetTypeFromProgID("WScript.Shell",true);
            dynamic shell=Activator.CreateInstance(shellType);
            try {
                dynamic link=shell.CreateShortcut(file);
                try {
                    link.TargetPath=Path.Combine(home,"IR.exe");
                    link.WorkingDirectory=home;
                    link.Description="IR Studio · Designed & Developed by Ray";
                    link.IconLocation=Path.Combine(home,"IR.exe")+",0";
                    link.Save();
                } finally {Marshal.FinalReleaseComObject(link);}
            } finally {Marshal.FinalReleaseComObject(shell);}
        }
    }

    internal sealed class Installer
    {
        const string Ledger=".ir-setup.json";
        const string Marker=".ir-studio-install";
        internal bool LinkWarning {get;private set;}
        internal static bool DesktopRoot(string path, string desktop) {
            if (string.IsNullOrWhiteSpace(desktop)) return false;
            string normalized=path.TrimEnd('\\','/');
            if (Files.Same(normalized,desktop.TrimEnd('\\','/'))) return true;
            string common=Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory);
            return !string.IsNullOrEmpty(common) && Files.Same(normalized,common.TrimEnd('\\','/'));
        }
        internal static string HomeUnder(string parent) {
            var leaf=Path.GetFileName(parent.TrimEnd('\\','/'));
            if(string.Equals(leaf,"IR Studio",StringComparison.OrdinalIgnoreCase) ||
               string.Equals(leaf,"IR Studio Preview",StringComparison.OrdinalIgnoreCase) ||
               File.Exists(Path.Combine(parent,Ledger)))return parent;
            return Path.Combine(parent,"IR Studio");
        }
        static string LinkName(int slot,bool legacy=false) =>
            (legacy?"IR Studio Preview":"IR Studio")+(slot==0?"":" ("+(slot+1)+")")+".lnk";
        internal const string Remove="Uninstall.exe";
        internal const string LegacyRemove="IR Remove.exe";
        // A registry rollback must still point to the previous build's uninstaller.
        internal static string RemovalName(Receipt r) =>
            r.Hashes.ContainsKey(Remove) ? Remove : LegacyRemove;

        static void RetirePreviousLayout(Transaction tx,Receipt prior)
        {
            // Build the allow-list from our own payload, never from paths supplied by the ledger.
            void Retire(string relative)
            {
                if(!prior.Hashes.TryGetValue(relative,out var expected))return;
                var path=Path.Combine(prior.Home,relative);
                Files.Safe(path);
                if(File.Exists(path)&&Files.Hash(path)==expected)tx.Stage(path,expected,null);
            }
            Retire(LegacyRemove);
            foreach(var name in new[]{@"Runtime\Media\ffmpeg.exe",@"Runtime\Media\ffprobe.exe"})
                if(prior.Hashes.TryGetValue(name,out var digest)&&IR.Components.MediaTools.Known(name,digest))Retire(name);
            foreach(var entry in Items){
                if(!Files.Same(Path.GetDirectoryName(entry.Name),"Licenses")||
                    !Files.Same(Path.GetExtension(entry.Name),".txt"))continue;
                var file=Path.GetFileName(entry.Name);
                Retire(file);
                Retire(Path.Combine("Models","Cutout",file));
            }
        }
        static void WriteRecord(Transaction tx,string path,string content,string oldHash)
        {
            tx.Text(path,content,oldHash);
            Files.Safe(path);
            File.SetAttributes(path,File.GetAttributes(path)|FileAttributes.Hidden);
        }
        readonly Distribution shell;
        internal static readonly List<PackageEntry> Items=Load();
        // The signed installer may replace only program files. Keep this list
        // in step with Assert-IRRelease.ps1. In particular a database, cache,
        // sidecar, application setting or arbitrary directory can never be a payload.
        internal static bool ProgramFile(string name){
            if(string.IsNullOrEmpty(name)||name.Contains(".."))return false;
            return Files.Same(name,"IR.exe")||Files.Same(name,Remove)||
                Files.Same(name,@"Models\Cutout\onnxruntime.dll")||
                Files.Same(name,@"Models\Cutout\onnxruntime_providers_shared.dll")||
                System.Text.RegularExpressions.Regex.IsMatch(name,
                    @"\A(?:Help\\USER-GUIDE\.(?:zh-CN|zh-Hant|en|ja)\.md|Licenses\\[A-Za-z0-9][A-Za-z0-9 _.()-]*\.txt)\z",
                    System.Text.RegularExpressions.RegexOptions.CultureInvariant);
        }
        static List<PackageEntry> Load(){
            var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var entries=new List<PackageEntry>();
            using(var reader=new StreamReader(Files.Resource("IR.Index"))) {
                string line;
                while((line=reader.ReadLine())!=null){
                    var cols=line.Split('|');
                    if(cols.Length!=4||!ProgramFile(cols[0])||!names.Add(cols[0]))throw new InvalidDataException("payload");
                    entries.Add(new PackageEntry{Name=cols[0],Key=cols[1],Digest=cols[2],Size=long.Parse(cols[3])});
                }
            }
            return entries.OrderBy(i=>i.Name=="IR.exe"?1:0).ToList();
        }
        public Installer(Distribution target){shell=target;}
        internal static Receipt Inspect(string home){
            home=Files.Clean(home);
            string file=Path.Combine(home,Ledger);
            Files.Safe(file);
            if(!File.Exists(file))return null;
            if(new FileInfo(file).Length>32768)throw new IOException("owner");
            Receipt r=Files.Json.Deserialize<Receipt>(File.ReadAllText(file));
            Guid id;
            if(r==null||r.Hashes==null||!Files.Same(r.Home,home)||!Guid.TryParseExact(r.Id,"N",out id))throw new IOException("owner");
            return r;
        }
        static void CheckProfile(Receipt r){
            var owner=Path.Combine(r.Data,".ir-studio-owner");
            Files.Safe(owner);
            string db=Path.Combine(r.Data,"ri.db");
            Files.Safe(db);
            if(!File.Exists(owner)||new FileInfo(owner).Length>2048||File.ReadAllText(owner)!=r.Owner()||!File.Exists(db))
                throw new IOException("owner");
            using(var input=new FileStream(db,FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){
                var b=new byte[16];
                if(input.Read(b,0,16)!=16||System.Text.Encoding.ASCII.GetString(b)!="SQLite format 3\0")throw new IOException("owner");
            }
        }
        static void EnsureClosed(string home){
            foreach(var proc in Process.GetProcessesByName("IR"))using(proc){
                try {if(Files.Same(proc.MainModule.FileName,Path.Combine(home,"IR.exe")))throw new IOException("running");}
                catch(InvalidOperationException){}catch(System.ComponentModel.Win32Exception){throw new IOException("running");}
            }
        }
        internal Receipt Validate(Plan p, bool remove){
            p.Home=Files.Clean(p.Home);
            var old=Inspect(p.Home);
            if(remove && (old==null || old.Removed))throw new IOException("owner");
            if(!remove && old!=null && !old.Removed && (!Files.Same(old.Data,p.Data)||!Files.Same(old.Cache,p.Cache)))
                throw new IOException("existing");
            if(old==null && DesktopRoot(p.Home,shell.Desktop))throw new IOException("desktop");
            if(old==null && !Files.Empty(p.Home))throw new IOException("occupied");
            var registered=shell.Registered();
            if(!remove && !string.IsNullOrWhiteSpace(registered)&&!Files.Same(registered,p.Home))throw new IOException("registered");
            if(old!=null){p.Data=old.Data;p.Cache=old.Cache;}
            p.Data=Files.Clean(p.Data);p.Cache=Files.Clean(p.Cache);
            if(Files.Inside(p.Home,p.Data)||Files.Inside(p.Home,p.Cache)||Files.Inside(p.Data,p.Cache)||Files.Inside(p.Cache,p.Data)||
                Files.Inside(p.Data,p.Home)&&!Files.Same(p.Data,Path.Combine(p.Home,"Data"))||
                Files.Inside(p.Cache,p.Home)&&!Files.Same(p.Cache,Path.Combine(p.Home,"Cache")))throw new IOException("overlap");
            var daily=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"IR Studio","Data");
            foreach(var path in new[]{p.Home,p.Data,p.Cache}) {
                if(Files.Inside(path,daily)||Files.Inside(daily,path))throw new IOException("overlap");
                if(!remove||Files.Same(path,p.Home))Files.Probe(path);
            }
            if(!remove){
                if(old==null) {
                    if(!Files.Empty(p.Data)||!Files.Empty(p.Cache))throw new IOException("occupied");
                }else CheckProfile(old);
                var drive=new DriveInfo(Path.GetPathRoot(p.Home));
                if(drive.AvailableFreeSpace<Items.Sum(i=>i.Size)+128L*1024*1024 ||
                   new DriveInfo(Path.GetPathRoot(p.Data)).AvailableFreeSpace<64L*1024*1024||
                   new DriveInfo(Path.GetPathRoot(p.Cache)).AvailableFreeSpace<32L*1024*1024)throw new IOException("space");
            }
            EnsureClosed(p.Home);
            return old;
        }

        // Windows ships SQLite. Create a new, empty database in a unique staging
        // file. Never open an existing user database for writing during setup.
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl,CharSet=CharSet.Unicode,ExactSpelling=true)]
        static extern int sqlite3_open16(string path,out IntPtr db);
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl,CharSet=CharSet.Ansi,ExactSpelling=true)]
        static extern int sqlite3_exec(IntPtr db,string sql,IntPtr callback,IntPtr ctx,IntPtr err);
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl,ExactSpelling=true)]
        static extern int sqlite3_close(IntPtr db);
        static void CreateDb(string path){
            using(File.Open(path,FileMode.CreateNew,FileAccess.Write,FileShare.None)){}
            IntPtr db;
            int rc=sqlite3_open16(path,out db);
            try{if(rc!=0||sqlite3_exec(db,"VACUUM",IntPtr.Zero,IntPtr.Zero,IntPtr.Zero)!=0)throw new IOException("database");}
            finally{if(db!=IntPtr.Zero)sqlite3_close(db);}
        }
        // The receipt stores a bounded suffix, never an arbitrary path. A changed
        // link belongs to the user, even if it happens to point to our program.
        string SetLink(Transaction tx,string folder,Receipt r,string was,int prior,bool wanted,bool desktop,bool legacy){
            // Migrate only an old shortcut recorded in this installation and
            // still byte-identical. Never claim a same-named user shortcut.
            if(legacy && was!=null){
                if(!string.IsNullOrWhiteSpace(folder)&&prior>=0&&prior<100){
                    string path=Path.Combine(folder,LinkName(prior,true));
                    Files.Safe(path);
                    if(File.Exists(path)&&Files.Hash(path)==was)tx.Stage(path,was,null);
                }
                was=null;prior=0;
            }
            if(!wanted && was==null)return null;
            try {
                if(string.IsNullOrWhiteSpace(folder))throw new IOException("link");
                for(int i=0;i<100;i++){
                    int slot=(prior>=0 && prior<100 ? prior+i : i)%100;
                    var file=Path.Combine(folder,LinkName(slot));
                    Files.Safe(file);
                    var expected=i==0 && slot==prior ? was : null;
                    bool occupied=File.Exists(file);
                    bool owned=occupied && expected!=null && Files.Hash(file)==expected;
                    if(!wanted){
                        if(owned)tx.Stage(file,expected,null);
                        return null;
                    }
                    if(Directory.Exists(file)||occupied&&!owned)continue;
                    string digest=null;
                    tx.Stage(file,expected,x=>{Distribution.Shortcut(x,r.Home);digest=Files.Hash(x);});
                    if(desktop)r.DesktopSlot=slot;else r.MenuSlot=slot;
                    return digest;
                }
                LinkWarning=true;
            } catch(Exception e) when(e is IOException || e is UnauthorizedAccessException || e is COMException ||
                    e is System.Security.SecurityException || e is InvalidOperationException || e is ArgumentException ||
                    e is Microsoft.CSharp.RuntimeBinder.RuntimeBinderException) {
                LinkWarning=true;
            }
            return null;
        }

        internal void Apply(Plan p,bool remove,CancellationToken ct,Action<int> progress,Action beforeCommit=null)
        {
            if(Items.Any(entry=>!ProgramFile(entry.Name)))throw new InvalidDataException("payload");
            var old=Validate(p,remove);
            var ledger=Path.Combine(p.Home,Ledger);
            var ledgerHash=old==null?null:Files.Hash(ledger);
            var profile=new Receipt{Id=old?.Id??Guid.NewGuid().ToString("N"),Home=p.Home,Cache=p.Cache,Data=p.Data,
                Version=Build.Version,ShortcutFormat=1,Hashes=new Dictionary<string,string>(),Removed=remove};
            bool prior=old!=null&&!old.Removed;
            var total=Items.Sum(x=>x.Size);
            long written=0;
            int reported=-1;
            using(var tx=new Transaction()){
                tx.Mkdir(p.Home);
                if(!remove){
                    tx.Mkdir(p.Cache);
                    if(old==null){
                        tx.Mkdir(p.Data);
                        tx.Text(Path.Combine(p.Data,".ir-studio-owner"),profile.Owner());
                        tx.Text(Path.Combine(p.Data,"ui-language.txt"),p.Language??(p.English?"en":"zh"));
                        tx.Stage(Path.Combine(p.Data,"ri.db"),null,CreateDb);
                    }
                    CheckProfile(profile);
                }
                foreach(var entry in Items){
                    ct.ThrowIfCancellationRequested();
                    string dest=Path.Combine(p.Home,entry.Name);
                    Files.Safe(dest);
                    string expected=null;
                    if(prior)old.Hashes.TryGetValue(entry.Name,out expected);
                    if(remove){
                        if(expected!=null&&File.Exists(dest)&&Files.Hash(dest)==expected)tx.Stage(dest,expected,null);
                        written+=entry.Size;
                    }else{
                        tx.Stage(dest,expected,file=>{
                            using(var input=Files.Resource(entry.Key))
                            using(var output=File.Open(file,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                                var buffer=new byte[256*1024];int n;
                                while((n=input.Read(buffer,0,buffer.Length))>0){
                                    ct.ThrowIfCancellationRequested();
                                    output.Write(buffer,0,n);written+=n;
                                    int pct=(int)(written*90/total);
                                    if(pct!=reported){progress(pct);reported=pct;}
                                }
                            }
                            if(new FileInfo(file).Length!=entry.Size || Files.Hash(file)!=entry.Digest)
                                throw new InvalidDataException("payload");
                        });
                        profile.Hashes.Add(entry.Name,entry.Digest);
                    }
                    progress((int)(written*90/total));
                }
                ct.ThrowIfCancellationRequested();
                if(prior)RetirePreviousLayout(tx,old);
                var marker=Path.Combine(p.Home,Marker);
                string priorMarker=null;
                if(prior)old.Hashes.TryGetValue(Marker,out priorMarker);
                if(remove){
                    Files.Safe(marker);
                    if(File.Exists(marker)&&priorMarker!=null&&Files.Hash(marker)==priorMarker)tx.Stage(marker,priorMarker,null);
                }else{
                    WriteRecord(tx,marker,profile.Marker(),priorMarker);
                    profile.Hashes[Marker]=Files.Hash(marker);
                }
                progress(93);
                profile.Desktop=SetLink(tx,shell.Desktop,profile,old?.Desktop,old?.DesktopSlot??0,!remove&&p.Desktop,true,old?.ShortcutFormat==0);
                profile.Menu=SetLink(tx,shell.Menu,profile,old?.Menu,old?.MenuSlot??0,!remove&&p.Menu,false,old?.ShortcutFormat==0);
                ct.ThrowIfCancellationRequested();
                WriteRecord(tx,ledger,Files.Json.Serialize(profile),ledgerHash);
                progress(97);
                ct.ThrowIfCancellationRequested();
                try {shell.Register(profile);beforeCommit?.Invoke();}
                catch {
                    try {if(prior)shell.Register(old);else{profile.Removed=true;shell.Register(profile);}}catch{}
                    throw;
                }
                tx.Commit();
            }
#if !IR_UPDATE_TEST && !QA
            if(!remove)IR.Components.FileIntegration.RefreshProgramIcon(p.Home);
#endif
            progress(100);
        }
    }
}
