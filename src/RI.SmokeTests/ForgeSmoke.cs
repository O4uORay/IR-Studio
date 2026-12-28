using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using RI.Core.Entities;
using RI.DesktopHost;
using RI.Infrastructure.Data;
using SkiaSharp;

internal static class ForgeSmoke
{
    static void Check(bool ok,string label)
    {
        if(!ok)throw new Exception(label);
        Console.WriteLine("PASS "+label);
    }
    static string Hash(string file)=>Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(file)));
    internal static async Task Verify()
    {
        string root=DatabaseFactory.DataDirectory;
        var dir=Directory.CreateDirectory(Path.Combine(root,"inputs")).FullName;
        var output=Directory.CreateDirectory(Path.Combine(root,"export")).FullName;
        var library=new LibraryRepository();
        var folder=library.AddFolder(dir);
        long Register(string name,byte[] bytes)
        {
            var path=Path.Combine(dir,name);
            File.WriteAllBytes(path,bytes);
            return library.UpsertImage(new ImageItem{Path=path,FolderId=folder.Id,FileName=name,Extension=Path.GetExtension(name),
                SizeBytes=bytes.Length,Width=800,Height=500,ModifiedAt=File.GetLastWriteTimeUtc(path).Ticks,IndexedAt=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()});
        }
        using var bitmap=new SKBitmap(800,500);
        using var canvas=new SKCanvas(bitmap);
        canvas.Clear(SKColors.Transparent);
        using var paint=new SKPaint {Color=new SKColor(50,102,84)};
        canvas.DrawCircle(400,250,200,paint);
        paint.Color=new SKColor(248,194,134);
        canvas.DrawCircle(490,170,70,paint);
        byte[] Encode(SKEncodedImageFormat fmt){using var data=bitmap.Encode(fmt,95);return data.ToArray();}
        var png=Encode(SKEncodedImageFormat.Png);
        var jpg=Encode(SKEncodedImageFormat.Jpeg);
        var webp=Encode(SKEncodedImageFormat.Webp);
        var one=Register("山色.png",png);
        var two=Register("晚霞.webp",webp);
        var three=Register("湖面.jpg",jpg);
        var originals=Directory.GetFiles(dir).ToDictionary(p=>p,Hash);
        var host=new MainWindow(DesktopBridge.PreloadUiSettings(Task.CompletedTask), new SplashWindow(dark: true), "dark") {ShowActivated=false,ShowInTaskbar=false};
        host.Show();
        async Task Wait(Func<Task<bool>> test,string label)
        {
            for(int i=0;i<220;i++){if(await test()){Console.WriteLine("PASS "+label);return;}await Task.Delay(80);}
            throw new TimeoutException(label);
        }
        await Wait(()=>Task.FromResult(host.WebView.CoreWebView2!=null),"host");
        var bridge=(DesktopBridge)typeof(MainWindow).GetField("_bridge",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance)!.GetValue(host)!;
        var forge=bridge.Forge;
        forge.FolderPicker=()=>output;
        var core=host.WebView.CoreWebView2!;
        var exited=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        core.Environment.BrowserProcessExited+=(_,_)=>exited.TrySetResult();
        try
        {
        Task<string> Js(string script)=>core.ExecuteScriptAsync(script);
        Task Until(string script,string label)=>Wait(async()=>await Js(script)=="true",label);
        await Until("document.querySelectorAll('.cs-gallery-card').length===3&&!document.querySelector('.cs-startup-handoff')","gallery");
        await Js("""
          window.pick=s=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===s)?.click();
          window.cards=[...document.querySelectorAll('.cs-gallery-card[data-asset-path]')].filter(card=>/\.(png|webp)$/i.test(card.dataset.assetPath));cards[0].click()
          """);
        await Task.Delay(180);
        await Js("cards[1].dispatchEvent(new MouseEvent('click',{ctrlKey:true,bubbles:true}))");
        await Until("document.querySelector('.cs-batch-count')?.textContent.includes('2')","multi selection");
        await Js("cards[1].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:280,clientY:230}))");
        await Until("!!document.querySelector('[data-quick=forge]')","batch menu");
        await Js("document.querySelector('[data-quick=forge]').click()");
        await Until("!!document.querySelector('.ir-forge[open]')","dialog");
        await Until("document.querySelector('.ir-forge form select')?.value==='jpg'","JPG output");
        await Js("pick('选择目录')");
        await Until("!!document.querySelector('.ir-forge .ff-path p[title]')?.title","output folder");
        await Until("!!document.querySelector('.ir-forge footer .cs-primary-btn:enabled')","encoder probe finished");
        await Js("document.querySelector('.ir-forge .ff-inline button').click()");
        await Until("!!document.querySelector('.ir-forge footer .cs-primary-btn:enabled')","preview ready");
        Console.WriteLine(await Js("document.querySelector('.ir-forge footer [role=status]').textContent"));
        await Until("document.querySelectorAll('.ir-forge img').length===2","preview");
        async Task Shot(string name)
        {
            await Task.Delay(550);
            using var stream=File.Create(Path.Combine(root,name+".png"));
            await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
        }
        await Shot("forge-a");
        await Js("document.querySelector('.cs-titlebar-theme-btn').click()");
        await Shot("forge-b");
        await Js("pick('导出副本')");
        await Until("document.querySelector('.ir-forge')?.textContent.includes('成功 2')","two real exports");
        Check(Directory.GetFiles(output,"*.jpg").Length==2,"files");
        await Js("new BroadcastChannel('ir.ui.language').postMessage('en')");
        await Until("document.querySelector('.ir-forge footer small')?.textContent.includes('Done 2')","English summary");
        await Js("new BroadcastChannel('ir.ui.language').postMessage('zh')");
        await Until("document.querySelector('.ir-forge footer small')?.textContent.includes('成功 2')","Chinese summary");
        await Js("document.querySelector('.ir-forge .cs-icon-btn').click()");
        await Until("!document.querySelector('.ir-forge')&&document.querySelector('.cs-batch-count').textContent.includes('2')","selection retained");
        Task<object> Item(long id,int edge=400,bool compress=false)=>forge.Run(JsonSerializer.SerializeToElement(new{id,edge,quality=82,sample=false,compress}));
        var blocked=Register("broken.png",new byte[30]);
        var audio=Register("audio.mp3",[1,2,3]);
        async Task Reject(long id,string label)
        {
            try{await Item(id);}catch(Exception ex){Console.WriteLine("PASS "+label+" "+ex.GetType().Name);return;}
            throw new Exception(label);
        }
        await Reject(blocked,"corrupt");
        await Reject(audio,"mixed");
        var anim=Register("animation.png",[ ..png[..33],0,0,0,8,97,99,84,76,0,0,0,2,0,0,0,0,0,0,0,0,..png[33..]]);
        await Reject(anim,"APNG control chunk");
        var gif=Register("animated.gif",Convert.FromBase64String("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="));
        await Reject(gif,"GIF");
        forge.SelectDirectory(dir);
        await Item(three);
        Check(File.Exists(Path.Combine(dir,"湖面 (1).jpg"))&&originals.All(x=>Hash(x.Key)==x.Value),"same directory SHA");
        var previous=Path.Combine(dir,"湖面 (1).jpg");
        var digest=Hash(previous);
        await Item(three);
        Check(Hash(previous)==digest&&File.Exists(Path.Combine(dir,"湖面 (2).jpg")),"existing copy SHA");
        var rot=Register("rotate.jpg",[255,216,255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0,..jpg[2..]]);
        var batch=Directory.CreateDirectory(Path.Combine(root,"batch")).FullName;
        forge.SelectDirectory(batch);
        var canceled=Item(one);
        forge.Cancel();
        try{await canceled;throw new Exception("not canceled");}catch(OperationCanceledException){}
        Check(!Directory.EnumerateFiles(batch).Any(),"cancel clean");
        var denied=Directory.CreateDirectory(Path.Combine(root,"denied"));
        var acl=denied.GetAccessControl();
        using(var identity=System.Security.Principal.WindowsIdentity.GetCurrent())
        {
            var rule=new System.Security.AccessControl.FileSystemAccessRule(identity.User!,System.Security.AccessControl.FileSystemRights.CreateFiles,System.Security.AccessControl.AccessControlType.Deny);
            acl.AddAccessRule(rule);
            denied.SetAccessControl(acl);
            try
            {
                forge.SelectDirectory(denied.FullName);
                try{await Item(one);throw new Exception("write unexpectedly allowed");}
                catch(UnauthorizedAccessException){Check(!denied.EnumerateFiles().Any(),"write denied, no residue");}
            }
            finally{acl.RemoveAccessRuleSpecific(rule);denied.SetAccessControl(acl);}
        }
        var missing=Directory.CreateDirectory(Path.Combine(root,"gone")).FullName;
        forge.SelectDirectory(missing);Directory.Delete(missing);
        await Reject(one,"output unavailable");
        forge.SelectDirectory(batch);
        var ids=new List<long>{one,two,three,rot};
        for(int i=4;i<100;i++)ids.Add(Register($"scene-{i}.png",png));
        var timer=Stopwatch.StartNew();
        int ticks=0;
        foreach(long id in ids)
        {
            await Item(id);
            if(++ticks%20==0)await Until("document.querySelectorAll('.cs-gallery-card').length>0","gallery responsive");
        }
        timer.Stop();
        var files=Directory.GetFiles(batch);
        Console.WriteLine($"BATCH n={files.Length} ms={timer.ElapsedMilliseconds} peakWorkingSet={Process.GetCurrentProcess().PeakWorkingSet64} bytes={files.Sum(x=>new FileInfo(x).Length)}");
        Check(files.Length==100,"batch");
        foreach(var path in files)
        {
            var data=File.ReadAllBytes(path);
            using var image=SKBitmap.Decode(data);
            bool rotated=path.EndsWith("rotate.jpg",StringComparison.Ordinal);
            if(data[0]!=255||data[1]!=216||image.Width!=(rotated?250:400)||image.Height!=(rotated?400:250))throw new Exception("jpeg or orientation "+path);
            if(path.EndsWith("山色.jpg",StringComparison.Ordinal)&&image.GetPixel(0,0).Red<250)throw new Exception("alpha");
        }
        Check(originals.All(x=>Hash(x.Key)==x.Value),"100 decodable JPEGs, white alpha, rotation, original SHA");
        var small=JsonSerializer.SerializeToElement(await Item(one,1600));
        using(var natural=SKBitmap.Decode(Path.Combine(batch,small.GetProperty("name").GetString()!)))
            Check(natural.Width==800&&natural.Height==500,"no upscale");
        var skipped=JsonSerializer.SerializeToElement(await Item(two,0,true));
        Check(skipped.TryGetProperty("skip",out _),"larger skipped");
        var reduced=JsonSerializer.SerializeToElement(await Item(one,120,true));
        Check(reduced.GetProperty("after").GetInt64()<reduced.GetProperty("before").GetInt64()&&File.Exists(Path.Combine(batch,reduced.GetProperty("name").GetString()!)),"compression writes smaller JPEG");
        }
        finally
        {
            host.Close();
            await exited.Task.WaitAsync(TimeSpan.FromSeconds(10));
        }
    }
}