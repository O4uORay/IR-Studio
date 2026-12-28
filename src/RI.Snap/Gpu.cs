using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using Windows.Graphics.Imaging;
using WinRT;

namespace IRSnap;
internal static class Gpu
{
    [DllImport("d3d11")] static extern int D3D11CreateDevice(nint adapter,int type,nint sw,uint flags,
        nint levels,uint count,uint sdk,out nint device,out int level,out nint context);
    [DllImport("d3d11")] static extern int CreateDirect3D11DeviceFromDXGIDevice(nint device,out nint result);
    [DllImport("user32")] static extern nint MonitorFromPoint(Point point,uint flags);
    [DllImport("combase")] static extern int RoGetActivationFactory(nint name,in Guid id,out nint result);
    [DllImport("combase",CharSet=CharSet.Unicode)] static extern int WindowsCreateString(string name,int length,out nint result);
    [DllImport("combase")] static extern int WindowsDeleteString(nint value);
    static void Check(int hr)=>Marshal.ThrowExceptionForHR(hr);
    sealed class Resources:IDisposable
    {
        readonly Stack<nint> refs=new();
        public nint Keep(nint p){if(p==0)throw new InvalidOperationException(global::IRSnap.InterfaceLanguage.Text("图形设备不可用", "Graphics device unavailable"));refs.Push(p);return p;}
        public nint As(nint p,string id){Guid g=new(id);Check(Marshal.QueryInterface(p,in g,out var o));return Keep(o);}
        public void Dispose(){while(refs.TryPop(out var p))Marshal.Release(p);}
    }
    static unsafe nint Slot(nint p,int i)=> (*(nint**)p)[i];
    static nint Start(Resources res,out nint device,out nint ctx)
    {
        Check(D3D11CreateDevice(0,1,0,32,0,0,7,out device,out _,out ctx));
        res.Keep(device);res.Keep(ctx);
        return res.As(device,"54EC77FA-1377-44E6-8C32-88FD5F44C84C");
    }
    [StructLayout(LayoutKind.Sequential)]
    unsafe struct Output {public fixed char Name[32]; public Native.Box Rect; public int Attached,Rotation;public nint Monitor;}
    [StructLayout(LayoutKind.Sequential)]
    struct Tex {public uint W,H,Levels,Array,Format,Count,Quality,Usage,Bind,Cpu,Misc;}
    [StructLayout(LayoutKind.Sequential)]
    struct Mapped {public nint Data;public uint Row,Depth;}

    internal static unsafe Bitmap Duplicate(Rectangle area)
    {
        using var res=new Resources();
        var dx=Start(res,out var dev,out var ctx);
        nint adapter=0,dup=0;
        Check(((delegate* unmanaged[Stdcall]<nint,nint*,int>)Slot(dx,7))(dx,&adapter));res.Keep(adapter);
        for(uint i=0;i<32;i++)
        {
            nint output=0;
            if(((delegate* unmanaged[Stdcall]<nint,uint,nint*,int>)Slot(adapter,7))(adapter,i,&output)<0)break;
            res.Keep(output);
            Output d=default;
            Check(((delegate* unmanaged[Stdcall]<nint,Output*,int>)Slot(output,7))(output,&d));
            if(d.Rect.Rect!=area || d.Rotation>1)continue;
            var o=res.As(output,"00CDDEA8-939B-4B83-A340-A685226666CC");
            Check(((delegate* unmanaged[Stdcall]<nint,nint,nint*,int>)Slot(o,22))(o,dev,&dup));res.Keep(dup);break;
        }
        if(dup==0)throw new NotSupportedException(global::IRSnap.InterfaceLanguage.Text("非主适配器、旋转或跨屏输出", "Secondary adapter, rotated or multi-display output"));
        byte* info=stackalloc byte[96];nint raw=0;
        Check(((delegate* unmanaged[Stdcall]<nint,uint,byte*,nint*,int>)Slot(dup,8))(dup,55,info,&raw));
        try
        {
            res.Keep(raw);
            var tex=res.As(raw,"6F15AAF2-D208-4E89-9AB4-489535D34F9C");
            Tex desc=default;
            ((delegate* unmanaged[Stdcall]<nint,Tex*,void>)Slot(tex,10))(tex,&desc);
            if(desc.W!=area.Width||desc.H!=area.Height||desc.Format!=87)throw new NotSupportedException();
            desc.Usage=3;desc.Bind=desc.Misc=0;desc.Cpu=0x20000;
            nint staging=0;
            Check(((delegate* unmanaged[Stdcall]<nint,Tex*,nint,nint*,int>)Slot(dev,5))(dev,&desc,0,&staging));
            res.Keep(staging);
            ((delegate* unmanaged[Stdcall]<nint,nint,nint,void>)Slot(ctx,47))(ctx,staging,tex);
            Mapped map=default;
            Check(((delegate* unmanaged[Stdcall]<nint,nint,uint,int,uint,Mapped*,int>)Slot(ctx,14))(ctx,staging,0,1,0,&map));
            try
            {
                using var view=new Bitmap(area.Width,area.Height,(int)map.Row,PixelFormat.Format32bppRgb,map.Data);
                return new Bitmap(view);
            }
            finally{((delegate* unmanaged[Stdcall]<nint,nint,uint,void>)Slot(ctx,15))(ctx,staging,0);}
        }
        finally{((delegate* unmanaged[Stdcall]<nint,int>)Slot(dup,14))(dup);}
    }
    static unsafe GraphicsCaptureItem Target(Resources res,Rectangle area,nint hwnd)
    {
        const string name="Windows.Graphics.Capture.GraphicsCaptureItem";
        Check(WindowsCreateString(name,name.Length,out var text));
        try
        {
            Guid iid=new("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), item=new("79C3F95B-31F7-4EC2-A464-632EF5D30760");
            Check(RoGetActivationFactory(text,in iid,out var factory));res.Keep(factory);
            var target=hwnd!=0?hwnd:MonitorFromPoint(area.Location,0);
            nint value=0;
            Check(((delegate* unmanaged[Stdcall]<nint,nint,Guid*,nint*,int>)Slot(factory,hwnd!=0?3:4))(factory,target,&item,&value));
            return GraphicsCaptureItem.FromAbi(res.Keep(value));
        }
        finally{WindowsDeleteString(text);}
    }
    internal static async Task<Bitmap> Window(Rectangle area,nint hwnd)
    {
        if(!GraphicsCaptureSession.IsSupported())throw new NotSupportedException();
        if(hwnd==0 && !Screen.AllScreens.Any(x=>x.Bounds==area))throw new NotSupportedException(global::IRSnap.InterfaceLanguage.Text("跨屏", "Multiple displays"));
        using var res=new Resources();
        var item=Target(res,area,hwnd);
        var dx=Start(res,out _,out _);
        Check(CreateDirect3D11DeviceFromDXGIDevice(dx,out var device));
        using var d=MarshalInterface<IDirect3DDevice>.FromAbi(res.Keep(device));
        using var pool=Direct3D11CaptureFramePool.CreateFreeThreaded(d,DirectXPixelFormat.B8G8R8A8UIntNormalized,1,item.Size);
        var ready=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        pool.FrameArrived+=(_,_)=>ready.TrySetResult();
        using var session=pool.CreateCaptureSession(item);
        session.IsCursorCaptureEnabled=false;
        session.StartCapture();
        await ready.Task.WaitAsync(TimeSpan.FromMilliseconds(190));
        using var frame=pool.TryGetNextFrame()??throw new IOException(global::IRSnap.InterfaceLanguage.Text("无帧", "No frame"));
        using var bmp=await SoftwareBitmap.CreateCopyFromSurfaceAsync(frame.Surface);
        if(hwnd==0 && (bmp.PixelWidth!=area.Width||bmp.PixelHeight!=area.Height))throw new IOException(global::IRSnap.InterfaceLanguage.Text("屏幕已变化", "Display changed"));
        var buffer=new Windows.Storage.Streams.Buffer(checked((uint)(4*bmp.PixelHeight*bmp.PixelWidth)));
        bmp.CopyToBuffer(buffer);
        Windows.Security.Cryptography.CryptographicBuffer.CopyToByteArray(buffer,out var bytes);
        var result=new Bitmap(bmp.PixelWidth,bmp.PixelHeight,PixelFormat.Format32bppRgb);
        var data=result.LockBits(new(Point.Empty,result.Size),ImageLockMode.WriteOnly,result.PixelFormat);
        try{Marshal.Copy(bytes,0,data.Scan0,bytes.Length);}finally{result.UnlockBits(data);}
        return result;
    }
}

