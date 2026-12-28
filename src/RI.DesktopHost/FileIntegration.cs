#nullable disable
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Microsoft.Win32;
using System.Runtime.InteropServices;

namespace IR.Components {
internal static class FileIntegration {
    internal static readonly string[] Images=".jpg .jpeg .png .bmp .webp .gif .tif .tiff .ico".Split(' ');
    internal static readonly string[] Videos=".mp4 .webm .mkv .avi .mov .m4v".Split(' ');
    internal static readonly string[] Audio=".mp3 .wav .flac .m4a .ogg".Split(' ');
    const string Product="IR Studio", Cap=@"Software\IRStudioRay\Capabilities", Reg=@"Software\RegisteredApplications", Classes=@"Software\Classes\";
    internal static readonly string[] Projects={".irprism",".ircut"};
    static readonly string[] Groups={"Image","Video","Audio","Project"};
    static string[] Types(string group)=>group=="Image"?Images:group=="Video"?Videos:group=="Project"?Projects:Audio;
    const string WidgetRun = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string WidgetName = "IR Studio Widgets";
    static string WidgetCommand(string home)=>"\""+Exe(home)+"\"";
    internal static bool WidgetStartup(string home)=>string.Equals(
        Read(Registry.CurrentUser,WidgetRun,WidgetName),WidgetCommand(home),StringComparison.OrdinalIgnoreCase);
    internal static void SetWidgetStartup(string home,bool enabled){
        if(enabled){
            if(Read(Registry.CurrentUser,WidgetRun,WidgetName)!=null && !WidgetStartup(home))
                throw new IOException("Startup entry belongs to another installation");
            Put(Registry.CurrentUser,WidgetRun,WidgetName,WidgetCommand(home));
        }else if(WidgetStartup(home)){
            using(var key=Registry.CurrentUser.OpenSubKey(WidgetRun,true))key?.DeleteValue(WidgetName,false);
        }
    }
    static string Exe(string home)=>Path.Combine(home,"IR.exe");
    static string Prog(string group)=>"IRStudioRay."+group;
    [DllImport("shell32.dll")]static extern void SHChangeNotify(uint id,uint flags,IntPtr a,IntPtr b);
    [DllImport("shell32.dll",EntryPoint="SHChangeNotify",CharSet=CharSet.Unicode,ExactSpelling=true)]
    private static extern void UpdateItem(uint id,uint flags,string path,IntPtr extra);
    internal static void RefreshProgramIcon(string home)=>UpdateItem(0x2000,0x1005,Exe(home),IntPtr.Zero);
    static string Read(RegistryKey root,string path,string name=""){
        using(var key=root.OpenSubKey(path))return key?.GetValue(name) as string;
    }
    static void Put(RegistryKey root,string path,string name,string value){
        using(var key=root.CreateSubKey(path))key.SetValue(name,value);
    }
    static bool Owned(RegistryKey root,string name,string exe)=>string.Equals(Read(root,name,"IRPath"),exe,StringComparison.OrdinalIgnoreCase);
    internal static string[] UserChoices(){
        return Groups.SelectMany(Types).Where(ext=>Read(Registry.CurrentUser,
            @"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\"+ext+@"\UserChoice","ProgId")
            ?.StartsWith("IRStudioRay.",StringComparison.OrdinalIgnoreCase)==true).ToArray();
    }
    internal static bool Registered(string home)=>Owned(Registry.CurrentUser,Cap,Exe(home));
    internal static void Defaults()=>Process.Start(new ProcessStartInfo("ms-settings:defaultapps?registeredAppUser=IR%20Studio"){UseShellExecute=true});
    // A prior copy can be gone. Recognize its own per-user namespace and
    // executable marker, never the existence of a similarly named directory.
    internal static string Previous(string home,RegistryKey test=null){
        var root=test??Registry.CurrentUser;
        var old=Read(root,Cap,"IRPath");
        if(string.IsNullOrWhiteSpace(old)||Owned(root,Cap,Exe(home))||
           Read(root,Cap,"ApplicationName")!=Product||Read(root,Reg,Product)!=Cap||
           old.Length<10||old[1]!=':'||old[2]!='\\'||old.IndexOfAny(Path.GetInvalidPathChars())>=0||
           !string.Equals(Path.GetFileName(old),"IR.exe",StringComparison.OrdinalIgnoreCase))return null;
        return old;
    }
    internal static void Register(string home,RegistryKey test=null,string replace=null){
        var root=test??Registry.CurrentUser;
        var exe=Exe(home);
        if(!File.Exists(exe))throw new FileNotFoundException();
        var registered=Read(root,Reg,Product);
        var previous=Previous(home,test);
        var transfer=previous!=null&&string.Equals(previous,replace,StringComparison.OrdinalIgnoreCase);
        if(registered!=null&&(registered!=Cap||(!Owned(root,Cap,exe)&&!transfer)))throw new IOException("IR Studio");
        var ownedKeys=Groups.Select(g=>Classes+Prog(g)).Concat(new[]{Cap}).Concat(
            Groups.SelectMany(Types).SelectMany(ext=>new[]{"open","edit"}.Select(verb=>
                Classes+@"SystemFileAssociations\"+ext+@"\shell\IRStudioRay."+verb)));
        foreach(var name in ownedKeys)using(var key=root.OpenSubKey(name)){
            if(key==null)continue;
            if(!Owned(root,name,exe)&&!(transfer&&Owned(root,name,previous)))
                throw new IOException("Existing registration: "+name);
            if(transfer&&name!=Cap){
                var kind=name.StartsWith(Classes+"IRStudioRay.",StringComparison.OrdinalIgnoreCase);
                var path=name+(kind?@"\shell\open\command":@"\command");
                var verb=name.EndsWith(".edit",StringComparison.OrdinalIgnoreCase)?"edit":"open";
                var command=Read(root,path);
                if(command!=null&&!string.Equals(command,"\""+Read(root,name,"IRPath")+"\" --"+verb+" \"%1\"",StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Modified IR command: "+name);
            }
        }
        // Keep ProgIDs and OpenWithProgids stable. Journal just the touched
        // values to recover the old commands if Windows rejects a later write.
        var undo=new Stack<Action>();
        void Write(string keyName,string name,object value,RegistryValueKind kind=RegistryValueKind.String){
            using(var before=root.OpenSubKey(keyName)){
                var old=before?.GetValue(name,null,RegistryValueOptions.DoNotExpandEnvironmentNames);
                var type=old==null?RegistryValueKind.Unknown:before.GetValueKind(name);
                if(type==kind&&(Equals(value,old)||(old is byte[] bytes&&value is byte[] data&&bytes.SequenceEqual(data))))return;
                var created=before==null;
                using(var key=root.CreateSubKey(keyName)){
                    key.SetValue(name,value,kind);
                }
                undo.Push(()=>{
                    using(var key=root.OpenSubKey(keyName,true)){
                        if(key==null)return;
                        if(old!=null)key.SetValue(name,old,type);
                        else key.DeleteValue(name,false);
                        if(!created||key.ValueCount>0||key.SubKeyCount>0)return;
                    }
                    root.DeleteSubKey(keyName,false);
                });
            }
        }
        try{
            var quote="\""+exe+"\"";
            Write(Cap,"ApplicationName",Product);
            Write(Cap,"ApplicationDescription","IR Studio · Media viewer and editor");
            Write(Cap,"ApplicationIcon",quote+",0");
            foreach(var group in Groups){
                var cls=Classes+Prog(group);
                Write(cls,"IRPath",exe);
                Write(cls,"","IR Studio "+group);
                Write(cls+@"\DefaultIcon","",quote+",0");
                Write(cls+@"\shell\open\command","",quote+" --open \"%1\"");
                foreach(var ext in Types(group)){
                    Write(Cap+@"\FileAssociations",ext,Prog(group));
                    Write(Classes+ext+@"\OpenWithProgids",Prog(group),new byte[0],RegistryValueKind.None);
                    foreach(var verb in new[]{"open","edit"}){
                        var path=Classes+@"SystemFileAssociations\"+ext+@"\shell\IRStudioRay."+verb;
                        var editor=(group=="Image"&&ext!=".gif")||ext==".irprism"?"IR Prism":"IR Cut";
                        Write(path,"IRPath",exe);
                        Write(path,"Icon",quote+",0");
                        Write(path,"",verb=="open"?"IR Studio · Open":editor+" · Edit");
                        Write(path+@"\command","",quote+" --"+verb+" \"%1\"");
                    }
                }
            }
            Write(Reg,Product,Cap);
            Write(Cap,"IRPath",exe);
        }catch{
            bool rollbackFailed=false;
            while(undo.Count!=0){
                try{undo.Pop()();}catch{rollbackFailed=true;}
            }
            if(rollbackFailed)throw new IOException("IR registration rollback incomplete");
            throw;
        }
        if(test==null)SHChangeNotify(0x08000000,0,IntPtr.Zero,IntPtr.Zero);
    }
    internal static void Remove(string home,RegistryKey test=null){
        var root=test??Registry.CurrentUser;
        var exe=Exe(home);
        if(!Owned(root,Cap,exe))return;
        foreach(var group in Groups){
            var cls=Classes+Prog(group);
            if(!Owned(root,cls,exe))continue;
            foreach(var ext in Types(group)){
                using(var k=root.OpenSubKey(Classes+ext+@"\OpenWithProgids",true))k?.DeleteValue(Prog(group),false);
                foreach(var verb in new[]{"open","edit"}){
                    var path=Classes+@"SystemFileAssociations\"+ext+@"\shell\IRStudioRay."+verb;
                    if(Owned(root,path,exe))root.DeleteSubKeyTree(path,false);
                }
            }
            root.DeleteSubKeyTree(cls,false);
        }
        if(Read(root,Reg,Product)==Cap)using(var k=root.OpenSubKey(Reg,true))k?.DeleteValue(Product,false);
        root.DeleteSubKeyTree(Cap,false);
        if(test==null)SHChangeNotify(0x08000000,0,IntPtr.Zero,IntPtr.Zero);
    }
}
}
