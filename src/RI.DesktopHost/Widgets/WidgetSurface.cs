using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Brush=System.Windows.Media.Brush;
using Color=System.Windows.Media.Color;
using Pen=System.Windows.Media.Pen;
using Point=System.Windows.Point;
using Vector=System.Windows.Vector;
namespace RI.DesktopHost;

// Draw the shell in one lightweight layer. Static motifs never require an animation clock.
internal sealed class WidgetSurface:FrameworkElement
{
    private WidgetSkin? skin;
    private WidgetDecor decor=new();
    private double opacity;
    private bool island;
    private BitmapSource? photo,sticker;
    private Brush? fill,accent;
    private BitmapSource? mist;
    private Pen? edge;
    private readonly List<Pen> shade=[];
    public WidgetSurface(){IsHitTestVisible=false;}
    internal void StyleSurface(WidgetSkin next,WidgetSpec spec){
        var d=spec.Decor??new WidgetDecor();
        if(skin==next&&decor==d&&opacity==spec.Opacity/100d)return;
        island=spec.Kind=="island";skin=next;decor=d;opacity=spec.Opacity/100d;
        photo=WidgetArt.Decode(d.Image,d.Blur);
        sticker=WidgetArt.Decode(d.Sticker,0);
        var color=Hex(next.Paper);var tint=Hex(next.Accent);
        accent=new SolidColorBrush(tint);
        mist=null;
        if(next.Mist is {Length:>22 and <50000} src&&src.StartsWith("data:image/png;base64,",StringComparison.Ordinal)){
            try{
                using var stream=new System.IO.MemoryStream(Convert.FromBase64String(src[22..]));
                var image=new BitmapImage();
                image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.StreamSource=stream;
                image.EndInit();image.Freeze();mist=image;
            }catch(Exception){mist=null;}
        }
        double intensity=next.Skin switch{"minimal" or "irMellow"=>0,"mellow"=>.055,"glass"=>.20,_=>.12};
        var gradient=new LinearGradientBrush{StartPoint=new Point(.1,0),EndPoint=new Point(.94,1)};
        gradient.GradientStops.Add(new GradientStop(Blend(color,tint,intensity),0));
        gradient.GradientStops.Add(new GradientStop(color,.46));
        gradient.GradientStops.Add(new GradientStop(Blend(color,tint,intensity*.46),1));
        gradient.Freeze();fill=gradient;
        edge=next.Border?new Pen(new SolidColorBrush(d.Line?.Length==7&&d.Line[0]=='#'&&d.Line.Skip(1).All(Uri.IsHexDigit)?Hex(d.Line):next.Skin=="irMellow"?Color.FromArgb(106,243,248,255):Color.FromArgb(76,tint.R,tint.G,tint.B)),Math.Clamp(d.Stroke,1,4)):null;
        shade.Clear();
        if(next.Shadow)for(int n=1;n<=4;n++)
            shade.Add(new Pen(new SolidColorBrush(Color.FromArgb((byte)Math.Clamp(d.Lift*(5-n)/10,0,38),12,18,28)),n*1.7));
        InvalidateVisual();
    }
    private static Color Hex(string hex)=>(Color)System.Windows.Media.ColorConverter.ConvertFromString(hex);
    private static Color Blend(Color a,Color b,double k)=>Color.FromRgb((byte)(a.R+(b.R-a.R)*k),(byte)(a.G+(b.G-a.G)*k),(byte)(a.B+(b.B-a.B)*k));
    private static double P(int value)=>Math.Clamp(value,0,100)/100d;
    protected override void OnRender(DrawingContext dc){
        if(skin==null||fill==null||accent==null||ActualHeight<1||ActualWidth<1)return;
        double w=ActualWidth,h=ActualHeight;
        bool small=island&&h<64;
        double radius=Math.Min(Math.Min(h,w)*.5,small?32:Math.Clamp(skin.Radius,10,32));
        var rect=new Rect(0,0,w,h);
        var clip=new RectangleGeometry(rect,radius,radius);
        foreach(var pen in shade)dc.DrawRoundedRectangle(null,pen,new Rect(1,2,w-2,h-2),radius,radius);
        dc.PushClip(clip);
        dc.PushOpacity(opacity);
        if(mist!=null){
            dc.DrawImage(mist,rect);
            dc.PushOpacity(P(skin.Surface));dc.DrawGeometry(fill,null,clip);dc.Pop();
        }else dc.DrawGeometry(fill,null,clip);
        if(photo!=null){
            var scale=Math.Max(w/photo.PixelWidth,h/photo.PixelHeight)*Math.Clamp(decor.Zoom,100,250)/100d;
            var width=photo.PixelWidth*scale;var height=photo.PixelHeight*scale;
            dc.PushOpacity(P(decor.Wash));dc.DrawImage(photo,new Rect((w-width)*P(decor.X),(h-height)*P(decor.Y),width,height));dc.Pop();
            if(decor.Veil!=0){
                dc.PushOpacity(Math.Abs(Math.Clamp(decor.Veil,-70,70))/100d);
                dc.DrawRectangle(decor.Veil>0?System.Windows.Media.Brushes.White:System.Windows.Media.Brushes.Black,null,rect);dc.Pop();
            }
        }else if(!small)DrawMotif(dc,skin.Skin,w,h,accent);
        dc.Pop();
        if(sticker!=null&&(!small||decor.Compact)&&!decor.Front)DrawSticker(dc,sticker,decor,w,h);
        if(edge!=null){
            var inset=edge.Thickness*.5;
            rect.Inflate(-inset,-inset);
            dc.DrawRoundedRectangle(null,edge,rect,radius-inset,radius-inset);
        }
        dc.Pop();
    }
    internal static void DrawSticker(DrawingContext dc,BitmapSource image,WidgetDecor d,double w,double h){
        var size=Math.Min(Math.Min(w,h)-6,Math.Clamp(d.Size,16,144));
        if(size<=0)return;
        var x=(w-size)*P(d.Left)+size/2;var y=(h-size)*P(d.Top)+size/2;
        var k=size/Math.Max(image.PixelWidth,image.PixelHeight);
        dc.PushOpacity(P(d.Alpha));dc.PushTransform(new RotateTransform(d.Rotation,x,y));
        dc.DrawImage(image,new Rect(x-image.PixelWidth*k/2,y-image.PixelHeight*k/2,image.PixelWidth*k,image.PixelHeight*k));
        dc.Pop();dc.Pop();
    }
    private static void DrawMotif(DrawingContext dc,string skin,double w,double h,Brush brush){
        dc.PushOpacity(.11);
        var pen=new Pen(brush,1.1);
        if(skin=="ocean"){
            for(int n=0;n<4;n++)dc.DrawEllipse(null,pen,new Point(w*.85,h+46+n*6),w*.5,90);
        }else if(skin=="starry"){
            for(int n=0;n<16;n++){
                var x=w-14-n*37%131;var y=h-15-n*23%93;int a=n%4==0?5:2;
                dc.DrawLine(pen,new Point(x-a,y),new Point(x+a,y));dc.DrawLine(pen,new Point(x,y-a),new Point(x,y+a));
            }
        }else if(skin=="sakura"||skin=="forest"){
            for(int n=0;n<5;n++){
                var x=w-34;var y=h-49;
                dc.PushTransform(new RotateTransform(skin=="sakura"?n*72:30+n*46,x,y));
                dc.DrawEllipse(brush,null,new Point(x,y-21),skin=="sakura"?11:6,19);dc.Pop();
            }
        }else if(skin=="milk"){
            for(int n=0;n<3;n++)dc.DrawEllipse(brush,null,new Point(w-10-n*34,h-12),29,34-n*4);
        }else if(skin=="glass"){
            dc.DrawLine(new Pen(System.Windows.Media.Brushes.White,23),new Point(w*.3,0),new Point(w*.85,h));
        }
        dc.Pop();
    }
}
internal sealed class WidgetSticker:FrameworkElement
{
    private WidgetDecor? decor;
    private BitmapSource? image;
    public WidgetSticker(){IsHitTestVisible=false;}
    internal void Apply(WidgetDecor? d){
        if(decor==d)return;
        decor=d;image=d?.Front==true?WidgetArt.Decode(d.Sticker,0):null;
        Visibility=image==null?Visibility.Collapsed:Visibility.Visible;InvalidateVisual();
    }
    protected override void OnRender(DrawingContext dc){
        if(image==null||decor==null||ActualHeight<64&&!decor.Compact)return;
        dc.PushClip(new RectangleGeometry(new Rect(RenderSize),22,22));
        WidgetSurface.DrawSticker(dc,image,decor,ActualWidth,ActualHeight);dc.Pop();
    }
}
