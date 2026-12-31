using System.Globalization;
using System.Text.Json;
using System.Windows.Input;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Button=System.Windows.Controls.Button;
using CheckBox=System.Windows.Controls.CheckBox;
using HorizontalAlignment=System.Windows.HorizontalAlignment;
using Orientation=System.Windows.Controls.Orientation;
using Brush=System.Windows.Media.Brush;

namespace RI.DesktopHost;

internal partial class WidgetPanel : System.Windows.Controls.UserControl
{
    private WidgetSpec spec=new();
    private WidgetHost hub=null!;
    private string anchor="";
    internal Action<string>? FocusDay;
    private string SelectedDay=>card.ValueKind==JsonValueKind.Object?Read(card,"focus"):"";
    private string? last;
    private JsonElement card;
    private string T(string zh,string en)=>IRSnap.InterfaceLanguage.Text(zh,en);
    private bool IsClock=>spec.Kind is "anniversary" or "countdown";
    internal bool HasDraft=>Editor.Visibility==Visibility.Visible && (!Submit.IsEnabled ||
        Text.Text!=(editing.HasValue?Read(editing.Value,"editable"):""));
    public WidgetPanel(){InitializeComponent();}
    internal void Attach(WidgetHost host,WidgetSpec parent){
        hub=host;anchor=parent.Id;spec=parent;
        SizeChanged+=(_,_)=>UpdateSize();
        Link.Click+=(_,_)=>hub.OpenSheet(anchor);
        Quick.Click+=(_,_)=>{
            if(spec.Kind is "todo" or "notes")Edit(null);
            else if(IsClock)hub.OpenSheet(anchor,spec.Kind,spec.Id);
            else hub.OpenSheet(anchor,day:SelectedDay);
        };
        Submit.Click+=(_,_)=>SendEdit();
        Cancel.Click+=(_,_)=>EndEdit();
        Text.PreviewKeyDown+=(_,e)=>{
            if(e.Key==Key.Escape&&Submit.IsEnabled){EndEdit();e.Handled=true;}
            if(e.Key==Key.Enter&&(!Text.AcceptsReturn||Keyboard.Modifiers.HasFlag(ModifierKeys.Control))){
                e.Handled=true;SendEdit();
            }
        };
    }
    internal void Configure(WidgetSpec item,bool en,WidgetSkin? skin){
        if(item.Kind!=spec.Kind||item.Id!=spec.Id){last=null;Scroller.ScrollToTop();}
        spec=item;
        Body.LayoutTransform=skin!=null&&skin.Scale!=100?new ScaleTransform(Math.Clamp(skin.Scale,90,115)/100d,Math.Clamp(skin.Scale,90,115)/100d):Transform.Identity;
        UpdateChrome();
    }
    internal void RefreshLanguage(){
        UpdateChrome();
        if (card.ValueKind==JsonValueKind.Object) { last=null;Render(card); }
        if (Editor.Visibility==Visibility.Visible) UpdateEditorTip();
    }
    private void UpdateEditorTip() =>
        Text.ToolTip=Text.AcceptsReturn?T("正文 · Ctrl+Enter 保存","Body · Ctrl+Enter to save"):T("待办 · Enter 保存","Task · Enter to save");
    private void UpdateChrome(){
        Quick.Content=spec.Kind switch {
            "notes"=>T("＋ 写随手记","＋ New note"),"todo"=>T("＋ 添加待办","＋ Add task"),
            "anniversary" or "countdown"=>spec.Date.Length==0?T("添加日期","Add date"):T("编辑日期","Edit date"),_=>T("添加日程","Add event")};
        Link.Visibility=spec.Kind is "agenda" or "month" || Editor.Visibility==Visibility.Visible ?Visibility.Collapsed:Visibility.Visible;
        Link.ToolTip=T("添加日程","Add event");
        Submit.ToolTip=T("保存","Save");Cancel.ToolTip=T("取消","Cancel");
    }

    private TextBlock? clockValue,clockCaption;
    private UniformGrid? month;
    private JsonElement? editing;
    private string editKind="";
    private TextBlock Label(string text,int size=13,string ink="Ink"){
        var t=new TextBlock{Text=text,FontSize=size,TextWrapping=TextWrapping.Wrap,VerticalAlignment=VerticalAlignment.Center};
        t.SetResourceReference(TextBlock.ForegroundProperty,ink);
        return t;
    }
    private Button ActionButton(string title,Action action,string? hint=null){
        var b=new Button{Content=title,ToolTip=hint,HorizontalContentAlignment=HorizontalAlignment.Center};
        b.Click+=(_,_)=>action();return b;
    }
    internal static string Read(JsonElement e,string key)=>e.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
    internal bool Render(JsonElement data){
        var raw=data.GetRawText();
        if(raw==last)return false;
        last=raw;card=data.Clone();
        double offset=Scroller.VerticalOffset;
        Body.Margin=new Thickness(0);
        Body.Children.Clear();clockValue=clockCaption=null;month=null;
        if(IsClock&&spec.Date.Length==0){
            var label=Label(T("点击下方按钮添加日期","Use the button below to add a date"),14,"Soft");
            label.Margin=new Thickness(8,34,4,10);Body.Children.Add(label);
        }
        else if(IsClock)BuildClock();
        else if(SelectedDay.Length>0)BuildDateFocus();
        else if(spec.Kind=="month")BuildMonth();
        else{
            if(spec.Kind=="agenda"){
                var date=Label(Read(card,"date"),15,"Green");date.Margin=new Thickness(4,2,0,9);
                Body.Children.Add(date);
            }
            var rows=card.GetProperty("rows");
            if(rows.GetArrayLength()==0){
                var empty=Label(spec.Kind=="notes"?T("写下第一个想法","Capture your first idea"):
                    spec.Kind=="todo"?T("暂无待办","No tasks yet"):T("今天暂无日程","No events today"),14,"Soft");
                empty.Margin=new Thickness(5,24,5,20);Body.Children.Add(empty);
            }
            foreach(var row in rows.EnumerateArray())BuildRow(row);
        }
        UpdateSize();Scroller.ScrollToVerticalOffset(offset);return true;
    }
    internal void UpdateSize(){
        Text.MaxHeight=Math.Max(40,ActualHeight*.44);
        if(IsClock)Body.Margin=new Thickness(0,Math.Max(0,(ActualHeight-(anchor==spec.Id?148:188))*.32),0,0);
        if(month!=null)month.Height=Math.Max(155,(ActualHeight-38)/Math.Max(.9,Body.LayoutTransform.Value.M22)-34);
        if(clockValue!=null)clockValue.FontSize=Math.Clamp(Math.Min((ActualWidth-44)/(IsClock&&spec.Kind=="countdown"?5.4:4),ActualHeight*.22),21,68);
    }
    private void BuildClock(){
        clockValue=Label("",40,"Green");
        if(anchor!=spec.Id){
            var title=Label(spec.Title.Length>0?spec.Title:LinkedTitle()??T("目标日期","Target date"),14);
            title.TextAlignment=TextAlignment.Center;title.MaxHeight=38;Body.Children.Add(title);
        }
        clockValue.FontWeight=FontWeights.SemiBold;
        clockCaption=Label("",14);
        foreach(var t in new[]{clockCaption,clockValue,Label(spec.Date.Replace("T","  "),12,"Soft")}){
            t.TextAlignment=TextAlignment.Center;
            t.Margin=new Thickness(3,2,3,2);
            Body.Children.Add(t);
        }
        Tick();
    }
    private bool HasLink(out JsonElement target){
        target=default;
        return spec.SourceId.Length>0 && card.ValueKind==JsonValueKind.Object &&
            card.TryGetProperty("linked",out target) && target.ValueKind==JsonValueKind.Object;
    }
    internal string? LinkedTitle()=>HasLink(out var target)?Read(target,"title"):null;
    internal void Tick(){
        if(clockValue==null||clockCaption==null)return;
        var linked=HasLink(out var source);
        if(!linked&&spec.SourceId.Length>0){
            clockValue.Text="—";
            clockCaption.Text=T("关联日程不可用","Linked event unavailable");
            ((TextBlock)Body.Children[Body.Children.Count-1]).Text="";
            return;
        }
        var target=DateTime.ParseExact(linked?Read(source,"date"):spec.Date,"yyyy-MM-ddTHH:mm",CultureInfo.InvariantCulture);
        var now=DateTime.Now;
        if(!linked&&spec.Annual){
            int year=now.Year;
            while(year<9999 && (DateTime.DaysInMonth(year,target.Month)<target.Day||
                new DateTime(year,target.Month,target.Day,target.Hour,target.Minute,0)<(spec.Kind=="anniversary"?now.Date:now)))year++;
            if(DateTime.DaysInMonth(year,target.Month)>=target.Day)
                target=new DateTime(year,target.Month,target.Day,target.Hour,target.Minute,0);
        }
        if(spec.Kind=="anniversary"){
            var days=(target.Date-now.Date).Days;
            clockCaption.Text=days==0?T("就是今天","Today"):days>0?T("还有","Coming up in"):T("已经过去","Time elapsed");
            clockValue.Text=Math.Abs(days)+T(" 天",Math.Abs(days)==1?" day":" days");
        }else{
            var left=target-now;
            if(left<TimeSpan.Zero)left=TimeSpan.Zero;
            clockCaption.Text=left==TimeSpan.Zero?T("已到时间","Time’s up"):left.Days+T(" 天后",left.Days==1?" day left":" days left");
            clockValue.Text=left.ToString(@"hh\:mm\:ss");
        }
        ((TextBlock)Body.Children[Body.Children.Count-1]).Text=target.ToString(spec.Kind=="anniversary"?"yyyy-MM-dd":"yyyy-MM-dd  HH:mm",CultureInfo.InvariantCulture);
    }
    private void BuildDateFocus(){
        var line=new DockPanel{Margin=new Thickness(4,5,4,15)};
        var relative=Label(Read(card,"relative"),12,"Green");
        relative.FontWeight=FontWeights.SemiBold;
        var chip=new Border{Child=relative,Padding=new Thickness(11,5,11,5),CornerRadius=new CornerRadius(16),
            VerticalAlignment=VerticalAlignment.Center};
        chip.SetResourceReference(BackgroundProperty,"Tint");DockPanel.SetDock(chip,Dock.Right);
        line.Children.Add(chip);
        var day=Label(Read(card,"date"),18);
        day.FontWeight=FontWeights.SemiBold;line.Children.Add(day);Body.Children.Add(line);
        var rows=card.GetProperty("rows");
        if(rows.GetArrayLength()==0){
            var empty=Label(T("这一天还没有安排","No plans for this day"),13,"Soft");
            empty.Margin=new Thickness(5,12,0,10);Body.Children.Add(empty);
        }
        foreach(var row in rows.EnumerateArray())BuildRow(row);
    }
    private void BuildMonth(){
        var bar=new DockPanel{Margin=new Thickness(2,0,2,6)};
        foreach(int step in new[]{1,-1}){
            var button=ActionButton(step==1?"›":"‹",()=>hub.Event("month",new{id=spec.Id,step}),
                step==1?T("下个月","Next month"):T("上个月","Previous month"));
            button.Width=30;button.FontSize=17;DockPanel.SetDock(button,Dock.Right);bar.Children.Add(button);
        }
        var today=ActionButton(Read(card,"date"),()=>hub.Event("month",new{id=spec.Id,step=0}),T("今天","Today"));
        today.HorizontalContentAlignment=HorizontalAlignment.Left;today.FontWeight=FontWeights.SemiBold;
        bar.Children.Add(today);Body.Children.Add(bar);
        month=new UniformGrid{Columns=7,Rows=7};
        foreach(string day in IRSnap.NativeStrings.Get("一 二 三 四 五 六 日").Split(' ')){
            var name=Label(day,11,"Soft");name.TextAlignment=TextAlignment.Center;month.Children.Add(name);
        }
        foreach(var row in card.GetProperty("days").EnumerateArray()){
            var day=Read(row,"day");
            var b=ActionButton("",()=>{
                if(FocusDay!=null)FocusDay(day);
                else hub.Event("day",new {day},true);
            },day+" "+Read(row,"hint"));
            var number=Label(Read(row,"text"),13,row.GetProperty("marked").GetBoolean()?"Green":"Ink");
            if(row.GetProperty("marked").GetBoolean()){
                number.FontWeight=FontWeights.Bold;
                var mark=new System.Windows.Shapes.Ellipse{Height=4,Width=4,VerticalAlignment=VerticalAlignment.Bottom};
                mark.SetResourceReference(System.Windows.Shapes.Shape.FillProperty,"Green");
                var cell=new Grid{Height=25};cell.Children.Add(number);cell.Children.Add(mark);b.Content=cell;
            }else b.Content=number;
            if(row.GetProperty("today").GetBoolean())b.SetResourceReference(BackgroundProperty,"Tint");
            if(!row.GetProperty("current").GetBoolean())b.Opacity=.5;
            b.Padding=new Thickness(0);b.MinHeight=20;month.Children.Add(b);
        }
        Body.Children.Add(month);
    }
    private void BuildRow(JsonElement row){
        var dock=new DockPanel{Margin=new Thickness(2,0,2,5)};
        string id=Read(row,"note"),todo=Read(row,"todo");
        if(spec.Kind is "todo" or "agenda"){
            var box=new CheckBox{Style=(Style)FindResource("TaskMark"),IsChecked=row.GetProperty("done").GetBoolean(),VerticalAlignment=VerticalAlignment.Center,
                Margin=new Thickness(3,0,6,0),ToolTip=T("切换完成状态","Mark done or reopen")};
            var eventId=Read(row,"event");
            box.Click+=(_,_)=>{
                if(eventId.Length>0)hub.Event("complete",new {id=eventId,day=Read(row,"origin"),done=box.IsChecked==true});
                else hub.Event("toggle",new {note=id,todo,done=box.IsChecked==true});
            };
            dock.Children.Add(box);
        }
        if(spec.Kind is "todo" or "notes"){
            var pencil=ActionButton("\uE70F",()=>{
                if(row.TryGetProperty("editable",out _))Edit(row);
                else hub.Event("note",new {note=id},true);
            },T("编辑","Edit"));
            pencil.Style=(Style)FindResource("Glyph");DockPanel.SetDock(pencil,Dock.Right);dock.Children.Add(pencil);
        }
        if(spec.Kind=="agenda"){
            var time=Label(Read(row,"time"),12,"Green");time.FontWeight=FontWeights.SemiBold;
            time.MinWidth=54;time.Margin=new Thickness(2,0,3,0);dock.Children.Add(time);
        }
        var link=ActionButton("",()=>{
            if(FocusDay!=null&&Read(row,"event").Length>0)hub.OpenSheet(anchor,"event",Read(row,"event"),Read(row,"origin"));
            else hub.Event(id.Length==0?"day":"note",new {note=id,day=Read(row,"day")},true);
        });
        link.HorizontalContentAlignment=HorizontalAlignment.Stretch;
        var column=new StackPanel();
        var label=Label(Read(row,"title"),14);
        if(spec.Kind is "todo" or "agenda" && row.GetProperty("done").GetBoolean()){
            label.TextDecorations=TextDecorations.Strikethrough;label.Opacity=.6;
        }
        column.Children.Add(label);
        string body=Read(row,"detail");
        if(body.Length>0){
            var sub=Label(body,12,"Soft");sub.Margin=new Thickness(0,3,0,1);sub.MaxHeight=50;sub.TextTrimming=TextTrimming.CharacterEllipsis;
            column.Children.Add(sub);
        }
        link.Content=column;dock.Children.Add(link);Body.Children.Add(dock);
    }

    private void Edit(JsonElement? row){
        if(Editor.IsVisible){Text.Focus();return;}
        Window.GetWindow(this)?.Activate();
        editing=row;
        editKind=spec.Kind;
        Text.AcceptsReturn=editKind=="notes";
        Text.Text=row.HasValue?Read(row.Value,"editable"):"";
        UpdateEditorTip();
        Quick.Visibility=Link.Visibility=Visibility.Collapsed;
        Editor.Visibility=Visibility.Visible;
        Text.Focus();Text.CaretIndex=Text.Text.Length;
    }
    private void SendEdit(){
        if(!Submit.IsEnabled||string.IsNullOrWhiteSpace(Text.Text))return;
        var old=editing??default;
        Submit.IsEnabled=Cancel.IsEnabled=false;
        hub.Event("write",new {id=anchor,kind=editKind,text=Text.Text,
            note=editing.HasValue?Read(old,"note"):"",todo=editing.HasValue?Read(old,"todo"):"",
            previous=editing.HasValue?Read(old,"editable"):""});
    }
    internal void Saved(bool success){
        if(success)EndEdit();
        else { Submit.IsEnabled=Cancel.IsEnabled=true;Text.ToolTip=T("原内容有变动或保存失败，请核对","Unable to save. Check for changes.");Text.BorderThickness=new Thickness(1);Text.BorderBrush=System.Windows.Media.Brushes.IndianRed; }
    }
    private void EndEdit(){
        editing=null;Editor.Visibility=Visibility.Collapsed;Text.Text="";Cancel.IsEnabled=true;
        Text.BorderThickness=new Thickness(0);
        Quick.Visibility=Visibility.Visible;Submit.IsEnabled=true;UpdateChrome();
    }
}
