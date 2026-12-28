using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using Rectangle=System.Windows.Shapes.Rectangle;
using Stretch=System.Windows.Media.Stretch;

namespace RI.DesktopHost;

internal partial class IslandWindow
{
    private bool running,hasMusic,muted,barsMoving;
    private double duration;
    private string trackName="",musicMode="order",art="";
    private static string Stamp(double seconds){
        var t=TimeSpan.FromSeconds(Math.Clamp(seconds,0,864000));
        return ((int)t.TotalMinutes).ToString("00")+":"+t.Seconds.ToString("00");
    }
    private void SetupPlayer(){
        Prev.Click+=(_,_)=>ControlMusic("prev");
        Next.Click+=(_,_)=>ControlMusic("next");
        Play.Click+=(_,_)=>ControlMusic("toggle");
        Mute.Click+=(_,_)=>ControlMusic("mute");
        ModeButton.Click+=(_,_)=>ControlMusic("mode");
        Lyrics.Click+=(_,_)=>ControlMusic("lyrics");
        Song.Click+=(_,_)=>ControlMusic("stage");
        Seek.PreviewMouseLeftButtonUp+=(_,_)=>ControlMusic("seek",Seek.Value);
        Volume.PreviewMouseLeftButtonUp+=(_,_)=>ControlMusic("volume",Volume.Value);
        Seek.ValueChanged+=(_,_)=>{if(Seek.IsMouseCaptureWithin)Elapsed.Text=Stamp(Seek.Value*duration);};
        for(int i=0;i<4;i++){
            var bar=new Rectangle{Width=2,Height=13,RadiusX=1,RadiusY=1,Margin=new Thickness(1,0,1,0),
                RenderTransformOrigin=new System.Windows.Point(.5,.5),RenderTransform=new ScaleTransform(1,i%2==0?.45:.83)};
            bar.SetResourceReference(Shape.FillProperty,"Sage");
            Bars.Children.Add(bar);
        }
    }
    private void ControlMusic(string command,double? value=null)=>
        host.Event("music",new {command,value},command=="stage");
    private void AnimateBars(bool enable){
        enable=enable&&motion>0;
        if(enable==barsMoving)return;
        barsMoving=enable;
        int i=0;
        foreach(Rectangle r in Bars.Children){
            var transform=(ScaleTransform)r.RenderTransform;
            if(!enable){transform.BeginAnimation(ScaleTransform.ScaleYProperty,null);continue;}
            var pulse=new DoubleAnimation(.25,1,TimeSpan.FromMilliseconds((210+67*(i++%3))*Math.Clamp(motion,.6,1.5))){
                AutoReverse=true,RepeatBehavior=RepeatBehavior.Forever,
                EasingFunction=new SineEase{EasingMode=EasingMode.EaseInOut}};
            Timeline.SetDesiredFrameRate(pulse,30);
            transform.BeginAnimation(ScaleTransform.ScaleYProperty,pulse);
        }
    }
    internal void UpdateMusic(JsonElement p){
        bool changed=hasMusic!=p.GetProperty("active").GetBoolean();
        hasMusic=p.GetProperty("active").GetBoolean();
        running=hasMusic&&p.GetProperty("playing").GetBoolean();
        muted=p.GetProperty("muted").GetBoolean();
        trackName=Get(p,"title");musicMode=Get(p,"mode");
        duration=p.GetProperty("duration").GetDouble();
        Total.Text=Stamp(duration);
        if(!Volume.IsMouseCaptureWithin)Volume.Value=p.GetProperty("volume").GetDouble();
        Artist.Text=Get(p,"artist");
        TrackName.Text=trackName;Song.ToolTip=trackName+"  "+Artist.Text;
        Player.Visibility=ShowIf(hasMusic&&page=="home"&&!HasAlert);
        Bars.Visibility=ShowIf(running);
        Play.Content=running?"\uE769":"\uE768";
        Mute.Content=muted||Volume.Value==0?"\uE74F":"\uE767";
        ModeButton.Content=musicMode switch{"single"=>"\uE8ED","shuffle"=>"\uE8B1",_=>"\uE8EE"};
        Lyrics.SetResourceReference(BackgroundProperty,p.GetProperty("lyrics").GetBoolean()?"Tint":"Clear");
        var next=Get(p,"art");
        if(next!=art){
            art=next;Cover.Visibility=Visibility.Collapsed;Cover.Fill=null;
            if(art.Length is >0 and <64000)try{
                using var stream=new System.IO.MemoryStream(Convert.FromBase64String(art));
                var image=new BitmapImage();
                image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.DecodePixelWidth=52;image.StreamSource=stream;image.EndInit();image.Freeze();
                Cover.Fill=new ImageBrush(image){Stretch=Stretch.UniformToFill};Cover.Visibility=Visibility.Visible;
            }catch(Exception){art="";}
        }
        MusicLabels();UpdateClock();
        if(changed&&expanded)Expand(true);
    }
    private void MusicLabels(){
        Prev.ToolTip=T("上一首","Previous");Next.ToolTip=T("下一首","Next");
        Play.ToolTip=running?T("暂停","Pause"):T("播放","Play");
        Mute.ToolTip=muted?T("取消静音","Unmute"):T("静音","Mute");
        ModeButton.ToolTip=musicMode switch{"single"=>T("单曲循环","Repeat one"),"shuffle"=>T("随机播放","Shuffle"),_=>T("顺序循环","Repeat queue")};
        Lyrics.Content=T("词","LRC");Lyrics.ToolTip=host.Music.Options.Visible?T("隐藏桌面歌词","Hide desktop lyrics"):T("显示桌面歌词","Show desktop lyrics");
        Volume.ToolTip=T("播放器音量","Player volume");Seek.ToolTip=T("播放进度","Playback position");
    }
    private string MusicLabel(){
        if(expanded && Player.Visibility==Visibility.Visible && !Seek.IsMouseCaptureWithin){
            var seconds=host.Music.Timeline.Position;
            Elapsed.Text=Stamp(seconds);
            Seek.Value=duration>0?Math.Clamp(seconds/duration,0,1):0;
        }
        if(!options.Lyrics||host.Music.Timeline.Track.Lines.Length==0)return trackName;
        var line=host.Music.Timeline.Resolve("one",host.Music.Timeline.Position+host.Music.Timeline.Offset);
        return string.IsNullOrWhiteSpace(line.Main)?trackName:line.Main;
    }
}
