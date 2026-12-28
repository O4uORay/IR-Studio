using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Interop;
using Button=System.Windows.Controls.Button;
using CheckBox=System.Windows.Controls.CheckBox;

namespace RI.DesktopHost;

// The isolated test harness can exercise native buttons and render only its synthetic widget.
internal partial class WidgetWindow
{

    internal object Inspect(JsonElement request)
    {
        if(!App.TestRunUsesIsolatedData)throw new InvalidOperationException();
        if(WidgetPanel.Read(request,"id")==spec.Id)
        {
            switch(WidgetPanel.Read(request,"test")){
                case "size":
                    Restore(new System.Drawing.Rectangle(request.GetProperty("x").GetInt32(),request.GetProperty("y").GetInt32(),
                        request.GetProperty("w").GetInt32(),request.GetProperty("h").GetInt32()));break;
                case "fold":ToIsland.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
                default:Panel.TestAction(request);break;
            }
        }
        UpdateLayout();
        string? png=null;
        if(IsVisible&&request.TryGetProperty("capture",out var v)&&v.GetBoolean()){
            var image=new RenderTargetBitmap((int)ActualWidth,(int)ActualHeight,96,96,PixelFormats.Pbgra32);
            image.Render((UIElement)Content);
            var encoder=new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(image));
            using var buffer=new MemoryStream();
            encoder.Save(buffer);
            png=Convert.ToBase64String(buffer.ToArray());
        }
        var rect=BoundsPx();
        return new {spec.Id,spec.Kind, visible=IsVisible,paper=skin?.Paper,Title, Topmost, pass=(GetWindowLongW(handle,-20)&32)!=0,
            spec.Mode,rect.X,rect.Y,rect.Width,rect.Height, opacity=spec.Opacity/100d, count=Panel.Body.Children.Count,
            editing=Panel.Editor.IsVisible, text=Panel.ClockLabel, monthLabel=Panel.ReadLabel(),scroll=Panel.Scroller.ScrollableHeight,png};
    }
}

internal partial class WidgetPanel
{
    internal string? ClockLabel=>clockValue?.Text;
    internal string ReadLabel()=>card.ValueKind==JsonValueKind.Object?Read(card,"date"):"";
    internal void TestAction(JsonElement request){
        switch(Read(request,"test")){
                case "write":
                    Edit(null);Text.Text=Read(request,"text");Submit.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
                case "edit":
                    Edit(card.GetProperty("rows")[0]);Text.Text=Read(request,"text");Submit.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
                case "toggle":
                    var check=(CheckBox)((DockPanel)Body.Children[0]).Children[0];
                    check.IsChecked=!check.IsChecked;check.RaiseEvent(new RoutedEventArgs(CheckBox.ClickEvent));break;

                case "editEvent":
                    var row=Body.Children.OfType<DockPanel>().First(d=>d.Children.OfType<CheckBox>().Any());
                    row.Children.OfType<Button>().Last().RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
                case "nextMonth":
                    ((Button)((DockPanel)Body.Children[0]).Children[0]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
                case "date":
                    ((Button)month!.Children[17]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
                case "draft":Edit(null);Text.Text="pending draft";break;
                case "cancel":EndEdit();break;
                case "quick":Link.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));break;
        }
    }
}
