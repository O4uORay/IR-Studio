using System.Drawing.Imaging;
using System.Runtime.InteropServices;
namespace IRSnap;

internal static class Native
{
    internal static readonly Icon Icon = new(typeof(Native).Assembly.GetManifestResourceStream("Studio.ico")!);
    public const int HotKey = 0x312;
    [DllImport("user32", SetLastError=true)] internal static extern bool RegisterHotKey(nint hwnd, int id, uint flags, uint key);
    [DllImport("user32")] internal static extern bool UnregisterHotKey(nint hwnd, int id);
    [DllImport("user32")] internal static extern nint GetForegroundWindow();
    [DllImport("user32")] internal static extern bool SetForegroundWindow(nint hwnd);
    [DllImport("user32")] internal static extern int GetWindowLongW(nint w,int index);
    [DllImport("user32")] internal static extern int SetWindowLongW(nint w,int index,int value);
    [DllImport("user32")] internal static extern nint GetWindow(nint w,int cmd);
    [DllImport("user32")] internal static extern nint GetTopWindow(nint w);
    [DllImport("user32")] internal static extern bool IsWindowVisible(nint w);
    [DllImport("user32")] internal static extern bool IsIconic(nint w);
    [DllImport("user32")] internal static extern bool GetWindowRect(nint w,out Box rect);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(nint w,int key,out Box rect,int size);
    [DllImport("dwmapi",EntryPoint="DwmGetWindowAttribute")] static extern int Cloak(nint w,int key,out int value,int size);
    [DllImport("user32")] static extern bool ScreenToClient(nint w,ref Point p);
    [DllImport("user32")] static extern nint ChildWindowFromPointEx(nint w,Point p,uint flags);
    [DllImport("user32")] internal static extern nint GetDC(nint w);
    [DllImport("user32")] internal static extern int ReleaseDC(nint w,nint dc);
    [DllImport("user32")] internal static extern bool PrintWindow(nint w,nint dc,uint flags);
    [DllImport("gdi32",SetLastError=true)] internal static extern bool BitBlt(nint dst,int x,int y,int w,int h,nint src,int sx,int sy,uint op);
#if LAB
    internal static Bitmap? MemoryCopy;
    [DllImport("kernel32")] static extern nint GlobalAlloc(int flags,nuint size);
    [DllImport("kernel32")] static extern nint GlobalLock(nint h);
    [DllImport("kernel32")] static extern bool GlobalUnlock(nint h);
    [DllImport("kernel32")] static extern nint GlobalFree(nint h);
#endif
    [StructLayout(LayoutKind.Sequential)]
    internal struct Box
    {
        public int X,Y,R,B;
        internal readonly Rectangle Rect => Rectangle.FromLTRB(X,Y,R,B);
    }
    internal static Rectangle Bounds(nint w) =>
        DwmGetWindowAttribute(w,9,out var b,16)==0 ? b.Rect : GetWindowRect(w,out b) ? b.Rect : default;

    internal static Rectangle Hit(Point p,nint overlay,Rectangle screen,bool children)
    {
        // Ignore the capture overlay. Use native z order and physical pixels, including negative origins.
        nint top=GetTopWindow(0);
        for(int i=0;i<1024 && top!=0;i++,top=GetWindow(top,2))
        {
            if(top==overlay || !IsWindowVisible(top) || IsIconic(top) ||
                (GetWindowLongW(top,-20)&0x20)!=0 || !GetWindowRect(top,out var b) || !b.Rect.Contains(p)) continue;
            if(Cloak(top,14,out int hidden,4)==0 && hidden!=0) continue;
            Rectangle found=Rectangle.Intersect(screen,Bounds(top));
            if(!found.Contains(p))continue;
            for(int j=0;children && j<18;j++)
            {
                var q=p;
                if(!ScreenToClient(top,ref q))break;
                var sub=ChildWindowFromPointEx(top,q,1|4);
                if(sub==0||sub==top||!GetWindowRect(sub,out var child))break;
                var rect=Rectangle.Intersect(found,child.Rect);
                if(!rect.Contains(p)||rect.Width<5||rect.Height<5)break;
                top=sub;
                found=rect;
            }
            return found;
        }
        return screen;
    }

    // Write multi-format persistent clipboard data (CF_BITMAP + CF_DIB + PNG) so closing Overlay or reading via
    // WinForms/WPF/external apps (WeChat/PS/Browser) always succeeds without losing clipboard ownership.
    internal static unsafe void Copy(nint owner,Bitmap image)
    {
        int w=image.Width,h=image.Height,bytes=checked(w*h*4);
#if LAB
        var mem=GlobalAlloc(0x42,(nuint)(40+bytes));
        if(mem==0)throw new OutOfMemoryException();
        try
        {
            var p=(int*)GlobalLock(mem);
            if(p==null)throw new OutOfMemoryException();
            try
            {
                p[0]=40;p[1]=w;p[2]=h;p[3]=(32<<16)|1;p[5]=bytes;
                var data=image.LockBits(new(0,0,w,h),ImageLockMode.ReadOnly,PixelFormat.Format32bppRgb);
                try
                {
                    for(int y=0;y<h;y++)
                        Buffer.MemoryCopy((void*)(data.Scan0+y*data.Stride),(byte*)p+40+(h-1-y)*w*4,w*4,w*4);
                }
                finally{image.UnlockBits(data);}
            }
            finally{GlobalUnlock(mem);}
            var block=GlobalLock(mem);
            try
            {
                var ptr=(int*)block;
                using var view=new Bitmap(ptr[1],ptr[2],-ptr[1]*4,PixelFormat.Format32bppRgb,block+40+(ptr[2]-1)*ptr[1]*4);
                MemoryCopy?.Dispose();
                MemoryCopy=new Bitmap(view);
            }
            finally{GlobalUnlock(mem);}
        }
        finally{if(mem!=0)GlobalFree(mem);}
#else
        var dibBytes=new byte[40+bytes];
        fixed(byte* dst=dibBytes)
        {
            var hdr=(int*)dst;
            hdr[0]=40;hdr[1]=w;hdr[2]=h;hdr[3]=(32<<16)|1;hdr[5]=bytes;
            var data=image.LockBits(new(0,0,w,h),ImageLockMode.ReadOnly,PixelFormat.Format32bppRgb);
            try
            {
                for(int y=0;y<h;y++)
                    Buffer.MemoryCopy((void*)(data.Scan0+y*data.Stride),dst+40+(h-1-y)*w*4,w*4,w*4);
            }
            finally{image.UnlockBits(data);}
        }
        using var dibStream=new MemoryStream(dibBytes,writable:false);
        using var pngStream=new MemoryStream();
        image.Save(pngStream,ImageFormat.Png);
        pngStream.Position=0;
        using var cloneBmp=new Bitmap(image);

        var dataObj=new DataObject();
        dataObj.SetImage(cloneBmp);
        dataObj.SetData(DataFormats.Dib,false,dibStream);
        dataObj.SetData("PNG",false,pngStream);
        try
        {
            // copy:true flushes OLE clipboard immediately so data survives Overlay.Close() and process exit
            Clipboard.SetDataObject(dataObj,true,8,25);
        }
        catch(ExternalException)
        {
            throw new IOException(global::IRSnap.InterfaceLanguage.Text("剪贴板正忙，请稍后重试", "Clipboard busy. Try again."));
        }
#endif
    }

#if !LAB
    internal static unsafe Bitmap? TryReadClipboardImage()
    {
        for(int attempt=0;attempt<5;attempt++)
        {
            try
            {
                var data=Clipboard.GetDataObject();
                if(data==null)return null;

                // 1. Prefer PNG stream (preserves alpha transparency & works cleanly with WPF/external apps)
                if(data.GetDataPresent("PNG"))
                {
                    var raw=data.GetData("PNG");
                    if(raw is MemoryStream ms && ms.Length>0)
                    {
                        ms.Position=0;
                        using var img=Image.FromStream(ms);
                        return new Bitmap(img);
                    }
                    if(raw is byte[] arr && arr.Length>0)
                    {
                        using var ms2=new MemoryStream(arr,writable:false);
                        using var img=Image.FromStream(ms2);
                        return new Bitmap(img);
                    }
                }

                // 2. Standard CF_BITMAP / WinForms Image
                if(Clipboard.ContainsImage())
                {
                    using var img=Clipboard.GetImage();
                    if(img!=null)return new Bitmap(img);
                }

                // 3. Raw CF_DIB fallback (supports 24/32bpp positive/negative height)
                if(data.GetDataPresent(DataFormats.Dib) && data.GetData(DataFormats.Dib) is MemoryStream dib && dib.Length>=40)
                {
                    var buf=dib.ToArray();
                    fixed(byte* p=buf)
                    {
                        int headerSize=*(int*)p;
                        int w=*(int*)(p+4);
                        int hRaw=*(int*)(p+8);
                        short bpp=*(short*)(p+14);
                        int comp=*(int*)(p+16);
                        int h=Math.Abs(hRaw);
                        if(headerSize>=40 && w>0 && h>0 && (long)w*h<=120_000_000 && comp is 0 or 3 && bpp is 24 or 32)
                        {
                            int srcStride=((w*(bpp/8)+3)/4)*4;
                            int offset=headerSize+(comp==3&&headerSize==40?12:0);
                            if(offset+srcStride*h<=buf.Length)
                            {
                                var fmt=bpp==32?PixelFormat.Format32bppRgb:PixelFormat.Format24bppRgb;
                                var bmp=new Bitmap(w,h,fmt);
                                var dstData=bmp.LockBits(new(0,0,w,h),ImageLockMode.WriteOnly,fmt);
                                try
                                {
                                    bool bottomUp=hRaw>0;
                                    int rowBytes=w*(bpp/8);
                                    for(int y=0;y<h;y++)
                                    {
                                        int sy=bottomUp?(h-1-y):y;
                                        Buffer.MemoryCopy(p+offset+sy*srcStride,(void*)(dstData.Scan0+y*dstData.Stride),rowBytes,rowBytes);
                                    }
                                }
                                finally{bmp.UnlockBits(dstData);}
                                return bmp;
                            }
                        }
                    }
                }

                // 4. Single local image file copied via Explorer / IR library
                if(Clipboard.ContainsFileDropList())
                {
                    var files=Clipboard.GetFileDropList();
                    if(files is {Count:>0} && files[0] is string f && File.Exists(f))
                    {
                        var ext=Path.GetExtension(f).ToLowerInvariant();
                        if(ext is ".png" or ".jpg" or ".jpeg" or ".bmp" or ".gif" or ".tif" or ".tiff")
                            return Files.Open(f);
                    }
                }
                return null;
            }
            catch(ExternalException) when (attempt<4)
            {
                Thread.Sleep(25);
            }
        }
        throw new IOException(global::IRSnap.InterfaceLanguage.Text("剪贴板正忙，请稍后重试", "Clipboard busy. Try again."));
    }
#endif
    [DllImport("user32")] static extern nint LoadCursor(nint hInstance, int lpCursorName);
    [DllImport("user32")] static extern nint SetCursor(nint hCursor);
    internal static void ResetDefaultCursor()
    {
        try { SetCursor(LoadCursor(0, 32512)); } catch { }
    }
}

