using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Effects;
using Color=System.Windows.Media.Color;
using Brush=System.Windows.Media.Brush;
namespace RI.DesktopHost;

internal sealed record WidgetSkin(string Paper,string Ink,string Soft,string Accent,string Warm,
    string Skin,string? Font,string? Mist,int Surface,int Radius,int TextOpacity,int Scale,bool Dense,bool Border,bool Shadow,bool Animate)
{
    internal static WidgetSkin? Read(JsonElement data)=>data.TryGetProperty("palette",out var p)
        ?p.Deserialize<WidgetSkin>(WidgetHost.Json):null;
    private static Brush Paint(string hex,double opacity){
        var brush=new SolidColorBrush((Color)System.Windows.Media.ColorConverter.ConvertFromString(hex));
        brush.Opacity=Math.Clamp(opacity,0,1);
        brush.Freeze();return brush;
    }
    internal void Apply(Window win,Border frame,WidgetSpec spec){
        if(frame.Tag is ValueTuple<WidgetSkin,int,WidgetDecor?> cached&&cached.Item1==this&&cached.Item2==spec.Opacity&&cached.Item3==spec.Decor)return;
        frame.Tag=(this,spec.Opacity,spec.Decor);
        var text=Math.Clamp(TextOpacity,60,100)/100d;
        var res=win.Resources;
        res["Paper"]=Paint(Paper,1);
        res["Ink"]=Paint(Ink,text);res["Soft"]=Paint(Soft,text);
        res["Green"]=res["Sage"]=Paint(Accent,text);
        res["Warm"]=Paint(Warm,text);res["Tint"]=Paint(Accent,.14);
        res["Line"]=Paint(Accent,.25);
        res["ActiveTab"]=Paint(Accent,.22);res["HoverTab"]=Paint(Accent,.08);
        frame.BorderBrush=System.Windows.Media.Brushes.Transparent;
        frame.Background=System.Windows.Media.Brushes.Transparent;
        frame.CornerRadius=new CornerRadius(Math.Clamp(Radius,10,32));
        var family=Font;
        if(family is not {Length:>0 and <512}||family.Any(c=>!char.IsLetterOrDigit(c)&&c!=' '&&c!='-'&&c!='_'&&c!=','))family="Source Han Sans VF";
        // Share the bundled font resolver used by desktop lyrics. Glyph buttons keep their icon typeface.
        var weight=Math.Clamp(spec.Decor?.FontWeight??400,100,900);
        var face=LyricSurface.LyricTypeface(family.StartsWith("Source Han Sans VF",StringComparison.Ordinal)
            ?"Source Han Sans VF":family+",Microsoft YaHei UI,Segoe UI",weight);
        win.FontFamily=face.FontFamily;
        win.FontWeight=face.Weight;
        ((WidgetSurface)win.FindName("PaperShadow")).StyleSurface(this,spec);
        ((WidgetSticker)win.FindName("Sticker")).Apply(spec.Decor);
    }
}
