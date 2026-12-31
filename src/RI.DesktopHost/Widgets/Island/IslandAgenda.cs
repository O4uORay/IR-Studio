using System.Globalization;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Button=System.Windows.Controls.Button;
using CheckBox=System.Windows.Controls.CheckBox;
using HorizontalAlignment=System.Windows.HorizontalAlignment;
using VerticalAlignment=System.Windows.VerticalAlignment;
using Screen=System.Windows.Forms.Screen;

namespace RI.DesktopHost;
internal partial class IslandWindow
{
    private sealed record Item(string Title,string Origin,string Day,string Time,string? Event,string? Note,
        string? Todo,long? Start,long? End,bool Done,string? Detail);
    private sealed record Alert(string Key,string Title,string Detail,bool CanComplete);
    private Item[] items=[];
    private Alert? alert,alarm;
    private Item[] starts=[];
    private readonly Dictionary<string,long> delayed=new();
    private readonly long openedAt=DateTimeOffset.Now.ToUnixTimeMilliseconds()-60000;
    private static string Key(Item item)=>$"start:{item.Event}:{item.Origin}:{item.Start}";
    private void Due(long now){
        if(starts.Length==0){alert=alarm;return;}
        var due=starts.Where(r=>r.Start>=openedAt&&r.Start<=now&&delayed.GetValueOrDefault(Key(r))<=now).ToArray();
        alert=alarm;
        if(due.Length==0)return;
        if(alarm==null){
            var row=due[0];
            alert=new Alert(Key(row),row.Title,row.Time+"  "+row.Detail,true);
        }
        if(alert!=null){
            var extra=due.Skip(alarm==null?1:0).Select(r=>r.Title).ToArray();
            if(extra.Length!=0)alert=alert with{Detail=alert.Detail+"  ·  "+string.Join(" · ",extra.Take(2))+(extra.Length>2?$" +{extra.Length-2}":"")};
        }
    }
    private bool HasAlert=>alert!=null&&!quiet;
    private string? last;
    private long lastMinute=-1;
    private string? displayed;
    private int? interval;
    private bool simulateFullscreen;
    private bool IsFullscreen(){
        if(!options.AvoidFull)return false;
        if(App.TestRunUsesIsolatedData)return simulateFullscreen;
        var h=GetForegroundWindow();
        if(h==0||h==hwnd||DesktopResidence.Desktop(h)||!GetWindowRect(h,out var rect))return false;
        var area=Screen.FromHandle(h).Bounds;
        return rect.L<=area.Left&&rect.T<=area.Top&&rect.R>=area.Right&&rect.B>=area.Bottom;
    }
    private bool QuietHours(){
        if(!options.Quiet || !TimeOnly.TryParseExact(options.From,"HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out var from)
            || !TimeOnly.TryParseExact(options.Until,"HH:mm",CultureInfo.InvariantCulture,DateTimeStyles.None,out var until))return false;
        var now=TimeOnly.FromDateTime(DateTime.Now);
        return from<=until?now>=from&&now<until:now>=from||now<until;
    }
    internal bool Audible=>!QuietHours()&&(options.FullSound||!IsFullscreen());

    private void SetupReminders(){
        Confirm.Click+=(_,_)=>Respond("ack");
        Done.Click+=(_,_)=>Respond("done");
        Later.Click+=(_,_)=>{Snooze.Visibility=ShowIf(!Snooze.IsVisible);Expand(true);};
        foreach(var minutes in new[]{5,10,15,30,60}){
            var b=new Button{Content=minutes.ToString(),HorizontalContentAlignment=HorizontalAlignment.Center};
            b.Click+=(_,_)=>Respond("later",minutes);Steps.Children.Add(b);
        }
        Minutes.ValueChanged+=(_,_)=>Delay.Content=Minutes.Value+T(" 分钟"," min");
        Delay.Click+=(_,_)=>Respond("later",(int)Minutes.Value);
    }
    private void Respond(string command,int minutes=0){
        if(alert==null)return;
        if(alert.Key.StartsWith("start:",StringComparison.Ordinal)){
            var item=starts.FirstOrDefault(r=>Key(r)==alert.Key);
            if(item==null)return;
            if(command=="done"){Mark(item);return;}
            delayed[alert.Key]=command=="later"?DateTimeOffset.Now.AddMinutes(minutes).ToUnixTimeMilliseconds():long.MaxValue;
            UpdateClock();return;
        }
        host.Event("alarm",new {key=alert.Key,command,minutes});
    }
    private void RefreshAlert(){
        var key=HasAlert?alert!.Key:null;
        if(key==displayed){
            if(HasAlert){AlertTitle.Text=alert!.Title;AlertDetail.Text=alert.Detail;}
            return;
        }
        displayed=key;
        Snooze.Visibility=Visibility.Collapsed;
        AlertPanel.Visibility=ShowIf(HasAlert);
        if(HasAlert){
            AlertTitle.Text=alert!.Title;AlertDetail.Text=alert.Detail;
            Done.Visibility=ShowIf(alert.CanComplete);
            Topmost=true;
        }else Topmost=spec.Top;
        Expand(HasAlert||held);
    }
    internal void RefreshLanguage(){
        RefreshLockLabels();
        if (last is null) return;
        using var document=JsonDocument.Parse(last);
        last=null;
        Render(document.RootElement);
        Deck.RefreshLanguage();
    }
    internal void Render(JsonElement data){
        var json=data.GetRawText();
        if(last==json&&!switching)return;
        last=json;
        english=data.GetProperty("english").GetBoolean();
        skin=WidgetSkin.Read(data);
        motion=SystemParameters.ClientAreaAnimation&&skin?.Animate!=false?data.GetProperty("motion").GetDouble():0;
        items=data.GetProperty("rows").Deserialize<Item[]>(WidgetHost.Json)??[];
        starts=options.AtStart?data.GetProperty("starts").Deserialize<Item[]>(WidgetHost.Json)??[]:[];
        foreach(var key in delayed.Keys.Where(k=>!starts.Any(r=>Key(r)==k)).ToArray())delayed.Remove(key);
        alarm=data.GetProperty("alert").Deserialize<Alert>(WidgetHost.Json);
        var total=data.GetProperty("total").GetInt32();
        var done=data.GetProperty("completed").GetInt32();
        Count.Text=options.Progress&&total>0?$"{done}/{total}":"";
        View.Content=options.View switch{"agenda"=>T("今日日程","Events"),"todo"=>T("待办清单","Tasks"),_=>T("我的一天","My day")};
        Confirm.Content=T("知道了","OK");Later.Content=T("稍后提醒","Snooze");Done.Content=T("已完成","Done");
        Delay.Content=Minutes.Value+T(" 分钟"," min");
        Fold.ToolTip=T("收起","Collapse");Preferences.ToolTip=T("设置","Settings");Add.ToolTip=T("添加日程","Add event");
        Head.ToolTip=T("点击展开或收起 · 右键设置","Click to expand or collapse · Right-click for settings");
        SetColors();RenderPage(data);MusicLabels();
        lastMinute=-1;
        var old=generation;
        UpdateClock();
        if(switching&&pageRequested)return;
        var change=switching&&pageReady;
        switching=false;
        if(expanded&&old==generation)Expand(true,!change);
        if(change)FadePage(Deck);
    }
    private void Mark(Item item){
        if(item.Event!=null)host.Event("complete",new {id=item.Event,day=item.Origin,done=!item.Done});
        else host.Event("toggle",new {note=item.Note,todo=item.Todo,done=!item.Done});
    }
    internal void Celebrate(){
        feedback.Stop();feedback.Start();UpdateClock();
    }
    private void BuildRows(long now){
        var offset=List.VerticalOffset;
        Rows.Children.Clear();
        if(items.Length==0){
            var empty=new TextBlock{Text=T("今天还没有安排","No plans for today"),Margin=new Thickness(6,6,0,6)};
            empty.SetResourceReference(TextBlock.ForegroundProperty,"Soft");Rows.Children.Add(empty);
        }
        foreach(var item in items){
            var dock=new DockPanel{Margin=new Thickness(0,0,0,2)};
            var box=new Button{Content=item.Done?"\uE73E":"\uEA3A",Style=(Style)FindResource("Glyph"),ToolTip=item.Done?T("恢复未完成","Reopen"):T("标记完成","Mark done")};
            box.SetResourceReference(ForegroundProperty,item.Done?"Sage":"Soft");
            box.Click+=(_,_)=>Mark(item);dock.Children.Add(box);
            var when=new TextBlock{Text=item.Time,FontSize=11,MinWidth=44,VerticalAlignment=VerticalAlignment.Center};
            when.SetResourceReference(ForegroundProperty,"Soft");dock.Children.Add(when);
            if(!item.Done&&item.Start<=now){
                var active=item.End>now;
                var tag=new TextBlock{Text=active?T("进行中","Now"):T("超时","Late"),FontSize=11};
                tag.SetResourceReference(ForegroundProperty,active?"Sage":"Warm");
                DockPanel.SetDock(tag,Dock.Right);dock.Children.Add(tag);
            }
            var name=new TextBlock{Text=item.Title,Opacity=item.Done?.62:1};
            if(item.Done)name.TextDecorations=TextDecorations.Strikethrough;
            var link=new Button{Content=name,ToolTip=item.Title+"  "+item.Detail,HorizontalContentAlignment=HorizontalAlignment.Stretch};
            link.Click+=(_,_)=>host.Event(item.Event!=null?"day":"note",new{day=item.Day,note=item.Note},true);
            dock.Children.Add(link);
            Rows.Children.Add(dock);
        }
        List.ScrollToVerticalOffset(offset);
    }
    private void ScheduleTick(){
        if(!IsVisible||closed)return;
        long stamp=DateTimeOffset.Now.ToUnixTimeMilliseconds();
        bool countdown=!hasMusic&&items.Any(i=>!i.Done&&i.Start<=stamp&&i.End>stamp);
        int ms=delayed.Values.Any(v=>v!=long.MaxValue&&v>stamp)||(expanded&&page=="countdown")||alert!=null||options.Seconds||running&&(expanded||options.Lyrics)||countdown?1000:60000;
        if(interval==ms&&tick.IsEnabled)return;
        interval=ms;
        var now=DateTime.Now;
        tick.Interval=TimeSpan.FromMilliseconds(ms-(now.Second*1000+now.Millisecond)%ms+10);tick.Start();
    }
    private void UpdateClock(){
        if(expanded&&DatePage&&pageReady)Deck.Tick();
        var now=DateTimeOffset.Now;
        long timestamp=now.ToUnixTimeMilliseconds();
        var locale=CultureInfo.GetCultureInfo(IRSnap.InterfaceLanguage.CultureTag);
        string format=options.Hour12?"h:mm":"HH:mm";
        if(options.Seconds)format+=":ss";
        if(options.Hour12)format+=" tt";
        Clock.Text=now.ToString(format,locale);
        Day.Text=focusDay.Length>0?focusDay[..4]:now.ToString("MMM d  ddd",locale);
        if(lastMinute!=timestamp/60000){
            lastMinute=timestamp/60000;
            if(expanded&&page=="home")BuildRows(timestamp);
            else Rows.Children.Clear();
        }
        Due(timestamp);
        quiet=alert!=null&&(QuietHours()||IsFullscreen());
        RefreshAlert();
        UpdateLabel(now,locale);
        AnimateBars(running&&IsVisible);
        tick.Stop();ScheduleTick();
    }
    private void UpdateLabel(DateTimeOffset now,CultureInfo locale){
        long timestamp=now.ToUnixTimeMilliseconds();
        var current=items.FirstOrDefault(i=>!i.Done&&i.Start<=timestamp&&i.End>timestamp);
        var next=items.FirstOrDefault(i=>!i.Done&&i.Start>timestamp);
        string timeline=current!=null?Stamp((current.End!.Value-timestamp)/1000)+"  "+current.Title:
            next!=null?next.Time+"  "+next.Title:items.FirstOrDefault(i=>!i.Done)?.Title??T("我的一天","My day");
        var title=hasMusic?MusicLabel():"";
        var message=HasAlert?T("日程提醒","Reminder"):feedback.IsEnabled?T("已完成！","Done!"):
            hasMusic?title:timeline;
        if(hasMusic&&next!=null&&next.Start-timestamp<=900000&&!HasAlert&&!feedback.IsEnabled)
            message=next.Time+"  ·  "+title;
        string date=(options.Date?now.ToString("MM/dd ",locale):"")+(options.Weekday?now.ToString("ddd ",locale):"");
        if(expanded&&hasMusic&&!HasAlert&&!feedback.IsEnabled&&!options.Lyrics)
            message=running?T("正在播放","Now playing"):T("暂停中","Paused");
        Glance.Text=date+message;
    }
}
