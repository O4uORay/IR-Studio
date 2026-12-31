using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace IR.Setup
{
    // A delete request can only be built from a live installation receipt.
    // Neither a textbox nor a command-line switch can supply a cleanup root.
    internal sealed class RemovalReview
    {
        internal sealed class Location
        {
            internal readonly string Kind, Folder;
            internal readonly bool Verified;
            internal Location(string kind,string path,bool verified){Kind=kind;Folder=path;Verified=verified;}
        }
        internal readonly string Home;
        internal readonly List<Location> External=new List<Location>();
        readonly string identity, ledgerHash;
        readonly Receipt old;
        const string Ledger=".ir-setup.json", Marker=".ir-studio-install";

        static bool Marked(string dir,string file,string expected)
        {
            string path=Path.Combine(dir,file);
            Files.Safe(path);
            var info=new FileInfo(path);
            return info.Exists&&info.Length<=2048&&File.ReadAllText(path)==expected;
        }

        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern uint GetLongPathName(string path,System.Text.StringBuilder result,int size);
        static void CheckRoot(string path)
        {
            if(!Files.Same(Files.Clean(path),path)||!Directory.Exists(path))throw new IOException("owner");
            // Never interpret a short-name alias as an independently owned root.
            var canonical=new System.Text.StringBuilder(512);
            var n=GetLongPathName(path,canonical,canonical.Capacity);
            if(n==0||n>=canonical.Capacity||!Files.Same(path,canonical.ToString()))throw new IOException("owner");
            foreach(Environment.SpecialFolder code in Enum.GetValues(typeof(Environment.SpecialFolder))){
                string known=Environment.GetFolderPath(code);
                if(known.Length>0 && Files.Inside(known,path))throw new IOException("owner");
            }
            var downloads=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"Downloads");
            if(Files.Inside(downloads,path))throw new IOException("owner");
            string daily=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"IR Studio","Data");
            if(Files.Inside(daily,path)||Files.Inside(path,daily))throw new IOException("owner");
            var win=Environment.GetFolderPath(Environment.SpecialFolder.Windows);
            if(win.Length>0 && Files.Inside(path,win))throw new IOException("owner");
            if(Files.Inside(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\'),path))throw new IOException("owner");
        }

        static string CacheOwner(string data)
        {
            using(var hash=System.Security.Cryptography.SHA256.Create()){
                var bytes=Files.Bytes(Path.GetFullPath(data).TrimEnd('\\').ToUpperInvariant());
                return "IR.MediaCache.V2:"+BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-","");
            }
        }

        bool Owned(Location location)
        {
            CheckRoot(location.Folder);
            if(Files.Inside(Home,location.Folder)||Files.Inside(location.Folder,Home))return false;
            if(location.Kind=="externalData"){
                if(!Files.Same(old.Data,location.Folder)||!Marked(old.Data,".ir-studio-owner",old.Owner()))return false;
                var db=Path.Combine(old.Data,"ri.db");
                Files.Safe(db);
                if(!File.Exists(db))return false;
                using(var bytes=File.Open(db,FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){
                    byte[] header=new byte[16];
                    return bytes.Read(header,0,16)==16&&System.Text.Encoding.ASCII.GetString(header)=="SQLite format 3\0";
                }
            }
            if(Files.Inside(old.Data,location.Folder)||Files.Inside(location.Folder,old.Data))return false;
            if(!Files.Same(location.Folder,old.Cache)&&
               (Files.Inside(location.Folder,old.Cache)||Files.Inside(old.Cache,location.Folder)))return false;
            return Marked(location.Folder,".ir-cache",CacheOwner(old.Data));
        }

        void Offer(string kind,string path)
        {
            if(string.IsNullOrWhiteSpace(path)||Files.Inside(path,Home)||External.Any(x=>Files.Same(path,x.Folder)))return;
            var entry=new Location(kind,path,false);
            try{
                if(Owned(entry))entry=new Location(kind,path,true);
            }catch(Exception e) when(e is IOException||e is UnauthorizedAccessException||e is ArgumentException||e is NotSupportedException){}
            External.Add(entry);
        }

        internal RemovalReview(string home)
        {
            Home=Files.Clean(home);
            CheckRoot(Home);
            old=Installer.Inspect(Home);
            if(old==null||old.Removed||!old.Hashes.ContainsKey("IR.exe")||
               !old.Hashes.ContainsKey(Marker)||!Marked(Home,Marker,old.Marker())||
               !Files.Same(Files.Hash(Path.Combine(Home,Marker)),old.Hashes[Marker]))throw new IOException("owner");
            identity=old.Id;
            ledgerHash=Files.Hash(Path.Combine(Home,Ledger));
            Offer("externalData",old.Data);
            Offer("externalCache",old.Cache);
            // A profile may have moved its media cache after initial installation.
            // Read just that setting from a verified profile. Never scan a drive.
            try{
                CheckRoot(old.Data);
                if(!Files.Inside(old.Home,old.Data)&&Marked(old.Data,".ir-studio-owner",old.Owner())){
                    var custom=ReadCachePath(Path.Combine(old.Data,"ri.db"));
                    if(!string.IsNullOrEmpty(custom)&&Files.Same(Path.GetFileName(custom),"IR-Cache"))
                        Offer("externalCache",custom);
                }
            }catch(Exception e) when(e is IOException||e is UnauthorizedAccessException||e is ArgumentException||
                       e is DllNotFoundException||e is EntryPointNotFoundException||e is NotSupportedException){}
        }

        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl)]
        static extern int sqlite3_open_v2(byte[] name,out IntPtr db,int mode,IntPtr vfs);
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl)]
        static extern int sqlite3_prepare16_v2(IntPtr db,[MarshalAs(UnmanagedType.LPWStr)]string sql,int n,out IntPtr stmt,IntPtr tail);
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_step(IntPtr stmt);
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl)] static extern IntPtr sqlite3_column_text16(IntPtr stmt,int i);
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_finalize(IntPtr stmt);
        [DllImport("winsqlite3.dll",CallingConvention=CallingConvention.Cdecl)] static extern int sqlite3_close(IntPtr db);
        static string ReadCachePath(string file)
        {
            Files.Safe(file);
            if(!File.Exists(file))return null;
            IntPtr db=IntPtr.Zero,statement=IntPtr.Zero;
            try{
                if(sqlite3_open_v2(Files.Bytes(file+"\0"),out db,1,IntPtr.Zero)!=0)return null;
                const string sql="SELECT value FROM settings WHERE key='MediaCachePathV1' AND length(value)<=182 LIMIT 1";
                if(sqlite3_prepare16_v2(db,sql,-1,out statement,IntPtr.Zero)!=0||sqlite3_step(statement)!=100)return null;
                return Marshal.PtrToStringUni(sqlite3_column_text16(statement,0));
            }finally{
                if(statement!=IntPtr.Zero)sqlite3_finalize(statement);
                if(db!=IntPtr.Zero)sqlite3_close(db);
            }
        }

        internal sealed class Consent
        {
            readonly RemovalReview review;
            readonly Location[] extra;
            internal IEnumerable<string> Paths => new[]{review.Home}.Concat(extra.Select(x=>x.Folder));
            internal Consent(RemovalReview snapshot,IEnumerable<Location> choices)
            {
                review=snapshot;
                extra=choices.Distinct().ToArray();
                if(extra.Any(x=>!snapshot.External.Contains(x)||!x.Verified))throw new IOException("owner");
            }

            internal void Run(Installer installer,Plan plan,CancellationToken token,Action<int> progress,Action committing)
            {
                var receipt=installer.Validate(plan,true);
                if(!Files.Same(plan.Home,review.Home)||receipt.Id!=review.identity)throw new IOException("owner");
                if(Paths.Any(path=>File.Exists(Path.Combine(path,".ir-studio-preview-data"))||
                    File.Exists(Path.Combine(path,"IR.Portable.ini"))))throw new IOException("unsafeCleanup");
                review.Recheck(extra);
                foreach(var path in Paths)Visit(path,false,token);
                token.ThrowIfCancellationRequested();
                review.Recheck(extra);
                // The normal uninstall transaction removes owned binaries, shortcuts and
                // registration first. A failed transaction never authorizes data cleanup.
                installer.Apply(plan,true,token,x=>progress(x*8/10));
                committing();
                try {
                    var removed=Installer.Inspect(review.Home);
                    if(removed==null||!removed.Removed||removed.Id!=review.identity)throw new IOException("owner");
                    foreach(var entry in extra.OrderBy(x=>x.Kind=="externalData")){
                        if(!review.Owned(entry))throw new IOException("owner");
                        Visit(entry.Folder,true,CancellationToken.None);
                    }
                    CheckRoot(review.Home);
                    Visit(review.Home,true,CancellationToken.None);
                }
                catch(Exception e) when(e is IOException||e is UnauthorizedAccessException){
                    throw new IOException("partialCleanup",e);
                }
                progress(100);
            }
        }

        void Recheck(Location[] extra)
        {
            CheckRoot(Home);
            if(!Marked(Home,Marker,old.Marker())||!Files.Same(ledgerHash,Files.Hash(Path.Combine(Home,Ledger)))||
               extra.Any(entry=>!Owned(entry)))throw new IOException("owner");
        }

        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern SafeFileHandle CreateFile(string name,uint access,uint share,IntPtr security,uint disposition,uint flags,IntPtr template);
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool GetFileInformationByHandle(SafeFileHandle file,out FileInfoByHandle info);
        [StructLayout(LayoutKind.Sequential)]
        struct FileInfoByHandle
        {
            public uint Attributes,CreationLow,CreationHigh,AccessLow,AccessHigh,WriteLow,WriteHigh,
                        Volume,SizeHigh,SizeLow,Links,IndexHigh,IndexLow;
        }
        static void CheckSingleLink(string path){
            using(var file=CreateFile(path,0x80,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero)){
                FileInfoByHandle info;
                if(file.IsInvalid||!GetFileInformationByHandle(file,out info)||info.Links!=1||
                   (info.Attributes&(uint)FileAttributes.ReparsePoint)!=0)throw new IOException("unsafeCleanup");
            }
        }
        // Check DELETE sharing before unregistering, without reading file contents.
        // Traverse one level at a time. Reject links instead of following them.
        static void Visit(string root,bool erase,CancellationToken token)
        {
            Files.Safe(root);
            foreach(var path in Directory.EnumerateFileSystemEntries(root)){
                token.ThrowIfCancellationRequested();
                var flags=File.GetAttributes(path);
                if((flags&FileAttributes.ReparsePoint)!=0)throw new IOException("unsafeCleanup");
                if((flags&FileAttributes.Directory)==0 && (flags&FileAttributes.ReadOnly)!=0)CheckSingleLink(path);
                if((flags&FileAttributes.Directory)!=0){
                    if(File.Exists(Path.Combine(path,Ledger))||File.Exists(Path.Combine(path,Marker))||
                       File.Exists(Path.Combine(path,".ir-studio-preview-data"))||File.Exists(Path.Combine(path,"IR.Portable.ini")))
                        throw new IOException("unsafeCleanup");
                    Visit(path,erase,token);
                } else if(erase){
                    Files.Safe(path);
                    if((flags&FileAttributes.ReadOnly)!=0)File.SetAttributes(path,flags&~FileAttributes.ReadOnly);
                    File.Delete(path);
                }else{
                    using(var handle=CreateFile(path,0x10000,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero))
                        if(handle.IsInvalid)throw new IOException("cleanupBusy");
                }
            }
            if(erase){Files.Safe(root);Directory.Delete(root,false);}
        }

        internal static void PruneEmptyProgramFolders(string home)
        {
            foreach(string dir in new[]{@"Models\Cutout","Models","Licenses","Help",@"Runtime\Media","Runtime"}){
                try{
                    var path=Path.Combine(home,dir);
                    Files.Safe(path);
                    if(Directory.Exists(path)&&Files.Empty(path))Directory.Delete(path,false);
                }catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
    }
}