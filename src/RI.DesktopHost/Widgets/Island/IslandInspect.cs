using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media.Imaging;
using Button=System.Windows.Controls.Button;

namespace RI.DesktopHost;
internal partial class IslandWindow
{
    // Only accessible under the marked synthetic profile (WidgetHost.Request).
    internal object Inspect(JsonElement request){
        var action=Get(request,"test");
        switch(action){
            case "simulateMinimize":WindowState=WindowState.Minimized;break;
            case "add":Add.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
            case "enter":Enter(true);break;
            case "leave":Enter(false);break;
            case "hideIsland":HideIsland.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));return new {active=!closed};
            case "lock":Padlock.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
            case "chevron":Chevron.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
            case "focus":DayPage(Get(request,"day"));break;
            case "date":Deck.TestAction(request);break;
            case "page":SelectPage(Get(request,"key"));break;
            case "editEvent" or "nextMonth" or "write" or "edit" or "toggle" or "draft" or "cancel":Deck.TestAction(request);break;
            case "quick":Deck.Quick.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
            case "fullscreen":simulateFullscreen=request.GetProperty("value").GetBoolean();UpdateClock();break;
            case "expand":held=true;Expand(true);break;
            case "hover":held=false;Expand(true);break;
            case "fold":held=false;Expand(false);break;
            case "mark":Mark(items[request.GetProperty("index").GetInt32()]);break;
            case "snooze":Respond("later",request.GetProperty("minutes").GetInt32());break;
            case "ack":Respond("ack");break;
            case "done":Respond("done");break;
            case "place":Place(new System.Drawing.Rectangle(request.GetProperty("x").GetInt32(),request.GetProperty("y").GetInt32(),(int)Width,(int)Height),true);break;
            case "transport":ControlMusic(Get(request,"command"),request.TryGetProperty("value",out var number)?number.GetDouble():null);break;
        }
        UpdateLayout();
        string? png=null;
        if(request.TryGetProperty("capture",out var cap)&&cap.GetBoolean()){
            var image=new RenderTargetBitmap((int)ActualWidth,(int)ActualHeight,96,96,System.Windows.Media.PixelFormats.Pbgra32);
            image.Render((UIElement)Content);
            var point=Shell.TranslatePoint(new System.Windows.Point(),(UIElement)Content);
            int x=Math.Max(0,(int)point.X),y=Math.Max(0,(int)point.Y);
            var box=new Int32Rect(x,y,Math.Min(image.PixelWidth-x,(int)Shell.ActualWidth),Math.Min(image.PixelHeight-y,(int)Shell.ActualHeight));
            var encoder=new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(new CroppedBitmap(image,box)));
            using var stream=new MemoryStream();encoder.Save(stream);png=Convert.ToBase64String(stream.ToArray());
        }
        var pos=Bounds();
        bool Hit(FrameworkElement target)=>target.IsVisible&&Interactive(target.TranslatePoint(new System.Windows.Point(target.ActualWidth/2,target.ActualHeight/2),this));
        var face=new System.Windows.Media.Typeface(FontFamily,FontStyles.Normal,FontWeight,FontStretches.Normal);
        var hasFace=face.TryGetGlyphTypeface(out var glyph);
        return new {active=true,font=FontFamily.Source,fontFile=hasFace?glyph!.FontUri.ToString():"fallback",deckInteractive=Deck.IsHitTestVisible,focusDay,minimized=WindowState==WindowState.Minimized,page,pageReady,deck=Deck.IsVisible,deckCount=Deck.Body.Children.Count,deckMonth=Deck.ReadLabel(),
            deckTime=Deck.ClockLabel,locked=Locked,passing,canAdd=Hit(Add),canFold=Hit(Fold),canUnlock=Hit(Padlock),canHideIsland=Hit(HideIsland),
            paper=skin?.Paper,shade=skin?.Skin,alertTitle=AlertTitle.Text,alertDetail=AlertDetail.Text,expanded,held,show=HasAlert,quiet,running,hasMusic,trackName,musicMode,duration,muted,
            visibleLyrics=host.Music.Options.Visible,volume=Volume.Value,seek=Seek.Value,bar=Glance.Text,clock=Clock.Text,
            played=Elapsed.Text,rows=items.Length,done=items.Count(i=>i.Done),art=Cover.IsVisible,
            width=Shell.ActualWidth,height=Shell.ActualHeight,pos.X,pos.Y,png};
    }
}
