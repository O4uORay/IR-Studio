using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using Button=System.Windows.Controls.Button;
using HorizontalAlignment=System.Windows.HorizontalAlignment;

namespace RI.DesktopHost;

internal partial class IslandWindow
{
    private readonly (string key,string zh,string en,string icon)[] tabs=[
        ("home","我的一天","My day","\uE80F"),("month","月历","Calendar","\uE787"),
        ("agenda","今日日程","Today","\uE823"),("todo","待办清单","Tasks","\uE8FD"),
        ("notes","随手记","Notes","\uE70F"),("anniversary","纪念日","Anniversary","\uEB51"),
        ("countdown","倒计时","Countdown","\uE916")];
    private string page="home",focusDay="";
    private bool switching;
    private void DayPage(string day){
        focusDay=day;held=true;switching=true;
        RequestPage();
    }
    private WidgetSpec[] dates=[];
    private int dateIndex;
    private bool DatePage=>page is "anniversary" or "countdown";
    internal bool HasDraft=>Deck.HasDraft;
    internal void Saved(bool ok)=>Deck.Saved(ok);
    internal void Reveal(){held=true;Expand(true);}
    private void SetupPages(){
        Deck.Attach(host,spec);
        Deck.FocusDay=DayPage;
        foreach(var tab in tabs){
            var button=new Button{Content=tab.icon,Style=(Style)FindResource("Glyph"),
                HorizontalContentAlignment=HorizontalAlignment.Center};
            button.Click+=(_,_)=>SelectPage(tab.key);
            Pages.Children.Add(button);
        }
        View.Click+=(_,_)=>{
            if(focusDay.Length>0){SelectPage("month");return;}
            if(DatePage&&dates.Length>1){dateIndex=(dateIndex+1)%dates.Length;RequestPage();}
            else if(page=="home")SelectPage("month");
            else SelectPage("home");
        };
    }
    private void SelectPage(string key){
        if(!tabs.Any(t=>t.key==key))return;
        if(Deck.HasDraft){Deck.Text.Focus();return;}
        if(Deck.Editor.IsVisible)Deck.Cancel.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        if(key==page&&focusDay.Length==0&&pageReady&&!switching)return;
        page=key;focusDay="";dateIndex=0;dates=[];
        held=true;switching=key!="home";
        // Retain the old panel and height until the requested page is measured.
        Deck.IsHitTestVisible=!switching;
        RequestPage();
        if(!switching){pageReady=false;Expand(true);FadePage(List);}
    }
    private bool pageReady,pageRequested;
    private void RequestPage(){
        pageRequested=page!="home";
        host.Event("islandPage",new {id=spec.Id,kind=page,step=dateIndex,day=focusDay});
    }
    private void RenderPage(JsonElement data){
        if(!data.TryGetProperty("panel",out var panel)||Get(panel,"kind")!=page||page=="home"||Get(panel,"focus")!=focusDay)return;
        var descriptor=spec with{Kind=focusDay.Length>0?"agenda":page};
        if(DatePage){
            dates=panel.GetProperty("dates").Deserialize<WidgetSpec[]>(WidgetHost.Json)??[];
            dateIndex=panel.GetProperty("index").GetInt32();
            descriptor=dates.Length>0?dates[dateIndex]:descriptor with{Id="",Date=""};
        }
        Deck.Configure(descriptor,english,skin);
        Deck.Render(panel);
        pageReady=true;pageRequested=false;Deck.IsHitTestVisible=true;
    }
    private void FadePage(FrameworkElement content){
        if(motion<=0||!content.IsVisible)return;
        var duration=TimeSpan.FromMilliseconds(145*Math.Clamp(motion,.5,1.35));
        content.BeginAnimation(OpacityProperty,new System.Windows.Media.Animation.DoubleAnimation(.48,1,duration){
            FillBehavior=System.Windows.Media.Animation.FillBehavior.Stop});
    }
    private void UpdatePages(bool minimal){
        var browsing=page!="home";
        var show=!minimal&&(!hasMusic||held||browsing||Locked);
        Player.Visibility=ShowIf(hasMusic&&!minimal&&!browsing);
        DayActions.Visibility=ShowIf(show);
        Pages.Visibility=ShowIf(show&&(held||browsing||Locked));
        List.Visibility=ShowIf(show&&!browsing);
        Deck.Visibility=ShowIf(show&&browsing&&pageReady);
        for(int n=0;n<tabs.Length;n++){
            var tab=tabs[n];
            var b=(Button)Pages.Children[n];
            b.ToolTip=T(tab.zh,tab.en);
            b.Tag=page==tab.key?"active":"inactive";
            b.SetResourceReference(BackgroundProperty,page==tab.key?"ActiveTab":"Clear");
            b.SetResourceReference(ForegroundProperty,page==tab.key?"Sage":"Soft");
        }
        var current=tabs.First(t=>t.key==page);
        View.Content=browsing?T(current.zh,current.en):options.View switch{
            "agenda"=>T("今日日程","Events"),"todo"=>T("待办清单","Tasks"),_=>T("我的一天","My day")};
        View.ToolTip=DatePage&&dates.Length>1?T("下一个日期","Next date"):browsing?T("我的一天","My day"):T("月历","Calendar");
        if(DatePage&&dates.Length>1)View.Content+=$"  {dateIndex+1}/{dates.Length}  ›";
        Add.ToolTip=DatePage?T("新建","New"):T("添加日程","Add event");
        if(focusDay.Length>0){
            Day.Text=focusDay[..4];
            View.Content="‹  "+T("月历","Calendar");
            View.ToolTip=T("返回月历","Back to calendar");
        }
        Deck.Height=page=="month"?270:231;
    }
}
