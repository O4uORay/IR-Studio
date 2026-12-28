using System.Text.Json;
using System.Drawing.Imaging;
using static IRSnap.InterfaceLanguage;
namespace IRSnap;

internal static class PrismCapture
{
    private static string Root(){
        var dir=Path.Combine(Profile,"CreativeFrames","Snap");
        Directory.CreateDirectory(dir);
        foreach(var location in new[]{dir,Path.GetDirectoryName(dir)!})
            if(File.GetAttributes(location).HasFlag(FileAttributes.ReparsePoint))throw new IOException();
        return dir;
    }
    internal static string Save(Bitmap source,object[] layers){
        var bytes=JsonSerializer.SerializeToUtf8Bytes(new {version=1,layers});
        if(bytes.Length>1_400_000||layers.Length>31)
            throw new InvalidOperationException(Text("标注过多，请减少标注或直接另存图片。","Too many annotations. Reduce them or save a flat image."));
        var key=Guid.NewGuid().ToString("N");
        var stem=Path.Combine(Root(),key);
        using(var file=new FileStream(stem+".png",FileMode.CreateNew,FileAccess.Write,FileShare.None))
            source.Save(file,ImageFormat.Png);
        using(var file=new FileStream(stem+".json",FileMode.CreateNew,FileAccess.Write,FileShare.None))
            file.Write(bytes);
        return key;
    }
    internal static (string path,JsonElement layers) Read(string key){
        if(!Guid.TryParseExact(key,"N",out _))throw new InvalidDataException();
        var stem=Path.Combine(Root(),key);
        var png=new FileInfo(stem+".png");
        var json=new FileInfo(stem+".json");
        if(!png.Exists||!json.Exists||json.Length>1_400_000||
            png.Attributes.HasFlag(FileAttributes.ReparsePoint)||json.Attributes.HasFlag(FileAttributes.ReparsePoint))
            throw new InvalidDataException();
        using var doc=JsonDocument.Parse(File.ReadAllBytes(json.FullName));
        var layers=doc.RootElement.GetProperty("layers");
        if(doc.RootElement.GetProperty("version").GetInt32()!=1||layers.GetArrayLength()>31)throw new InvalidDataException();
        return (png.FullName,layers.Clone());
    }
}

internal sealed partial class Overlay
{
    internal string StagePrism(){
        using var surface=Render(clean:true,protectMasks:true);
        double sx=(double)(FullImage??image).Width/image.Width;
        double sy=(double)(FullImage??image).Height/image.Height;
        double width=surface.Width/sx,height=surface.Height/sy;
        double nx(double x)=>(x-Math.Floor(area.Left*sx)/sx)/width;
        double ny(double y)=>(y-Math.Floor(area.Top*sy)/sy)/height;
        double unit=1000/width;
        object ConvertMark(Mark m){
            var opacity=Math.Round(100d*m.Alpha/255/(m.Kind=="highlight"?3:1),2);
            var color=$"#{m.Ink.R:X2}{m.Ink.G:X2}{m.Ink.B:X2}";
            var id="snap-"+Guid.NewGuid().ToString("N");
            if(m.Kind=="text"){
                var rect=m.Box;
                var style=m.Type?.Style??FontStyle.Regular;
                return new{id,kind="text",name=m.Text[..Math.Min(m.Text.Length,44)],visible=true,locked=false,opacity,blendMode="source-over",scale=1,
                    x=nx(rect.Left+rect.Width*.5),y=ny(rect.Top+rect.Height*.5),
                    text=new{content=m.Text,color,fontFamily=m.Type?.Family??SnapVisualTokens.UiFontName,fontSize=Math.Clamp((m.Type?.Pixels??16)*unit,1,600),
                        bold=style.HasFlag(FontStyle.Bold),italic=style.HasFlag(FontStyle.Italic),underline=style.HasFlag(FontStyle.Underline),strike=style.HasFlag(FontStyle.Strikeout),
                        align=m.Type?.Align switch{StringAlignment.Far=>"right",StringAlignment.Center=>"center",_=>"left"},
                        letterSpacing=0,lineHeight=1.15,shadowBlur=0,shadowOffsetX=0,shadowOffsetY=0,strokeWidth=0}};
            }
            var centerX=m.Kind=="number"?m.A.X:(m.A.X+m.B.X)/2d;
            var centerY=m.Kind=="number"?m.A.Y:(m.A.Y+m.B.Y)/2d;
            var type=m.Kind=="pen"?"ink":m.Kind;
            var pts=m.Kind switch{
                "pen" or "highlight"=>m.Path.ToArray(),
                "number"=>new[]{m.A,m.A},
                _=>new[]{m.A,m.B}
            };
            if(pts.Length<2)pts=[m.A,m.B];
            var count=Math.Min(4096,pts.Length);
            var points=Enumerable.Range(0,count).Select(n=>{
                var p=pts[(int)((long)n*(pts.Length-1)/(count-1))];
                return new{x=(p.X-centerX)/width,y=(p.Y-centerY)/height};
            }).ToArray();
            var name=type switch{"arrow"=>InterfaceLanguage.Text("箭头","Arrow"),"ellipse"=>InterfaceLanguage.Text("椭圆","Ellipse"),"rect"=>InterfaceLanguage.Text("矩形","Rectangle"),
                "number"=>InterfaceLanguage.Text("编号","Number"),"highlight"=>InterfaceLanguage.Text("荧光笔","Highlighter"),_=>InterfaceLanguage.Text("画笔","Ink")};
            return new{id,kind="mark",name,visible=true,locked=false,opacity,blendMode="source-over",scale=1,
                x=nx(centerX),y=ny(centerY),
                mark=new{type,color,points,width=Math.Clamp(m.Weight*unit*(m.Kind=="highlight"?5:1),.25,160),filled=m.Filled,arrow="normal",
                    head=Math.Clamp((m.Kind=="number"?16:m.Weight*5)*unit,1,200),bend=.25,outline=0,shadow=false,radius=0,power=2.4,
                    number=int.TryParse(m.Text,out var n)?Math.Clamp(n,1,999):1,dashed=false}};
        }
        var transferable=marks.Where(m=>m.Kind is "rect" or "ellipse" or "arrow" or "pen" or "highlight" or "text" or "number")
            .Where(m=>area.IntersectsWith(Rectangle.Inflate(m.Box,Math.Max(m.Weight,1),Math.Max(m.Weight,1))))
            .Select(ConvertMark).ToArray();
        return PrismCapture.Save(surface,transferable);
    }
    internal static string SyntheticPrismCapture(){
        // Called only by the marked isolated host. No screen or clipboard operations.
        var pixels=new Bitmap(480,280,PixelFormat.Format32bppArgb);
        using(var g=Graphics.FromImage(pixels)){
            g.Clear(Color.White);g.FillRectangle(Brushes.Navy,80,68,90,30);
            g.FillRectangle(Brushes.Yellow,110,68,3,30);
        }
        using var editor=new Overlay(pixels,new Rectangle(0,0,480,280),(_,_)=>{},new Rectangle(40,30,400,220));
        editor.marks.Add(new Mark("pixel",new(80,68),new(170,98),Color.Red,3,255,"",[]));
        editor.marks.Add(new Mark("ellipse",new(70,59),new(178,107),Color.Red,3,255,"",[]));
        editor.marks.Add(new Mark("arrow",new(183,85),new(314,143),Color.Red,4,255,"",[]));
        editor.marks.Add(new Mark("text",new(210,169),new(323,191),Color.FromArgb(36,39,62),3,255,"IR Studio",[]));
        return editor.StagePrism();
    }
}
