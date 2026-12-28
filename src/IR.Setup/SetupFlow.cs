global using System.Linq;
global using System.Collections.Generic;
global using static IR.Setup.FrameworkMath;
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using RI.DesktopHost;

// SplashGlass is shared unchanged with the .NET 10 desktop host. These two
// compiler conveniences are missing from the installer's .NET Framework 4.8.
namespace System.Runtime.CompilerServices { internal static class IsExternalInit { } }
namespace IR.Setup
{
    internal static class FrameworkMath
    {
        internal static double Clamp(double value,double low,double high) =>
            value<low ? low : value>high ? high : value;
    }

    internal sealed class SetupFlow
    {
        const int Width=156, Height=96;
        const double Speed=.40, StartTime=.875;
        readonly Window owner;
        readonly Image field, rim, grain;
        readonly Stopwatch clock=new Stopwatch();
        readonly BitmapImage still;
        readonly SplashGlass glass=new SplashGlass(false,true);
        readonly WriteableBitmap pixels=new WriteableBitmap(Width,Height,96,96,PixelFormats.Bgra32,null);
        readonly byte[] buffer=new byte[Width*Height*4];
        readonly DrawingImage drawing;
        bool subscribed;
        TimeSpan? last;

        internal SetupFlow(Window owner,FrameworkElement root)
        {
            this.owner=owner;
            field=(Image)root.FindName("Mellow");
            rim=(Image)root.FindName("Rim");
            grain=(Image)root.FindName("Grain");
            using(var stream=Files.Resource("IR.Mellow")){
                still=new BitmapImage();
                still.BeginInit();still.CacheOption=BitmapCacheOption.OnLoad;
                still.StreamSource=stream;still.EndInit();still.Freeze();
            }
            var artwork=new DrawingGroup {ClipGeometry=new RectangleGeometry(new Rect(0,0,520,320))};
            using(var dc=artwork.Open()){
                dc.DrawRectangle(Brushes.Transparent,null,new Rect(0,0,520,320));
                glass.Draw(dc);
            }
            drawing=new DrawingImage(artwork);
            // Keep the fine static texture fixed above the changing colour field.
            var noise=new byte[728*448];
            new Random(20261218).NextBytes(noise);
            var grainImage=BitmapSource.Create(728,448,96,96,PixelFormats.Gray8,null,noise,728);
            grainImage.Freeze();
            grain.Source=grainImage;
            owner.IsVisibleChanged+=VisibilityChanged;
            owner.StateChanged+=Update;
            owner.Closed+=Close;
            SystemParameters.StaticPropertyChanged+=PreferenceChanged;
            Update(null,EventArgs.Empty);
        }

        void VisibilityChanged(object sender,DependencyPropertyChangedEventArgs e)=>Update(sender,EventArgs.Empty);
        void PreferenceChanged(object sender,PropertyChangedEventArgs e)
        {
            if(string.IsNullOrEmpty(e.PropertyName)||e.PropertyName==nameof(SystemParameters.ClientAreaAnimation))
                Update(sender,e);
        }
        void Update(object sender,EventArgs e) =>
            SetPlayback(SystemParameters.ClientAreaAnimation,owner.IsVisible && owner.WindowState!=WindowState.Minimized);

        void SetPlayback(bool motion,bool visible)
        {
            if(motion && visible){
                if(subscribed)return;
                field.Source=pixels;
                rim.Source=drawing;
                grain.Visibility=Visibility.Visible;
                Paint(clock.Elapsed.TotalSeconds);
                last=null;
                clock.Start();
                CompositionTarget.Rendering+=Frame;
                subscribed=true;
            }else{
                Pause();
                if(!motion || field.Source==null){
                    field.Source=still;
                    rim.Source=null;
                    grain.Visibility=Visibility.Hidden;
                }
            }
        }
        void Frame(object sender,EventArgs args)
        {
            var now=((RenderingEventArgs)args).RenderingTime;
            if(!subscribed || last.HasValue && (now-last.Value).TotalMilliseconds<11.5)return;
            last=now;
            Paint(clock.Elapsed.TotalSeconds);
        }
        void Paint(double elapsed)
        {
            var t=StartTime+elapsed*Speed;
            glass.Render(Width,Height,buffer,t);
            pixels.WritePixels(new Int32Rect(0,0,Width,Height),buffer,Width*4,0);
            glass.Advance(t);
        }
        void Pause()
        {
            if(!subscribed)return;
            CompositionTarget.Rendering-=Frame;
            clock.Stop();
            subscribed=false;
        }
        void Close(object sender,EventArgs args)
        {
            Pause();
            SystemParameters.StaticPropertyChanged-=PreferenceChanged;
            owner.IsVisibleChanged-=VisibilityChanged;
            owner.StateChanged-=Update;
            owner.Closed-=Close;
        }
    }
}
