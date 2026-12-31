#nullable enable
using System;
using System.Diagnostics;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using Button = System.Windows.Controls.Button;
using CheckBox = System.Windows.Controls.CheckBox;
using FontFamily = System.Windows.Media.FontFamily;
using Grid = System.Windows.Controls.Grid;
using TextBox = System.Windows.Controls.TextBox;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Color = System.Windows.Media.Color;
using Brushes = System.Windows.Media.Brushes;
using Brush = System.Windows.Media.Brush;
using Cursors = System.Windows.Input.Cursors;
using Orientation = System.Windows.Controls.Orientation;

namespace IR.Distribution
{
    internal sealed class ComponentAgreement : Grid
    {
        internal readonly CheckBox Agreement = new CheckBox();
        internal readonly Button Continue = new Button();
        internal readonly Button Decline = new Button();
        internal readonly Button LanguageButton = new Button();
        internal readonly TextBox Conditions = new TextBox();
        internal bool English => LanguageCode=="en";
        internal string LanguageCode {get;private set;}
        internal event Action<string>? LanguageChanged;
        readonly TextBlock heading = new TextBlock();
        readonly TextBlock caption = new TextBlock();
        readonly TextBlock agreeLabel = new TextBlock();
        readonly Button original = new Button();
        static readonly Brush Ink = new SolidColorBrush(Color.FromRgb(27,32,61));
        static readonly Brush Secondary = new SolidColorBrush(Color.FromRgb(62,75,104));
        readonly bool install;
        readonly bool web;
        readonly bool cpp;
        string T(string key)=>ComponentAgreementText.Text(key,LanguageCode);
        public ComponentAgreement(bool english,bool setup,bool needsWeb,bool needsCpp,Action accept,Action decline)
            :this(english?"en":"zh",setup,needsWeb,needsCpp,accept,decline){}
        public ComponentAgreement(string code,bool setup,bool needsWeb,bool needsCpp,Action accept,Action decline)
        {
            LanguageCode=ComponentAgreementText.Tags[ComponentAgreementText.Index(code)];
            install=setup; web=needsWeb; cpp=needsCpp;
            for(int i=0;i<5;i++)RowDefinitions.Add(new RowDefinition {
                Height=i==2?new GridLength(1,GridUnitType.Star):GridLength.Auto });
            void Add(UIElement el,int row){SetRow(el,row);Children.Add(el);}
            heading.FontSize=22;heading.FontWeight=FontWeights.SemiBold;heading.Foreground=Ink;
            heading.VerticalAlignment=VerticalAlignment.Center;
            Add(heading,0);
            LanguageButton.HorizontalAlignment=HorizontalAlignment.Right;
            BindLanguageMenu(LanguageButton,()=>LanguageCode,SelectLanguage);
            Configure(LanguageButton,108,false);Add(LanguageButton,0);
            caption.Foreground=Secondary;caption.FontSize=13;caption.TextWrapping=TextWrapping.Wrap;
            caption.Margin=new Thickness(0,4,0,10);Add(caption,1);

            Conditions.FontSize=14;Conditions.IsReadOnly=true;Conditions.TextWrapping=TextWrapping.Wrap;
            Conditions.VerticalScrollBarVisibility=ScrollBarVisibility.Auto;
            Conditions.HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled;
            Conditions.BorderThickness=new Thickness(0);
            Conditions.Background=Brushes.Transparent;Conditions.Foreground=Ink;
            Conditions.Padding=new Thickness(14,8,6,8);
            TextBlock.SetLineHeight(Conditions,22);
            Add(new Border {Child=Conditions,CornerRadius=new CornerRadius(12),Background=new SolidColorBrush(Color.FromArgb(197,255,255,255))},2);

            agreeLabel.FontSize=13;agreeLabel.Foreground=Ink;agreeLabel.TextWrapping=TextWrapping.Wrap;
            agreeLabel.MaxWidth=586;
            Agreement.VerticalContentAlignment=VerticalAlignment.Center;Agreement.Content=agreeLabel;
            Agreement.Margin=new Thickness(0,11,0,12);
            Agreement.Checked+=(s,e)=>Continue.IsEnabled=true;
            Agreement.Unchecked+=(s,e)=>Continue.IsEnabled=false;
            Add(Agreement,3);

            Configure(original,185,false);original.HorizontalAlignment=HorizontalAlignment.Left;
            original.Click+=(s,e)=> {
                const string url="https://aka.ms/WinSDKLicenseURL";
                try { Process.Start(new ProcessStartInfo(url){UseShellExecute=true}); }
                catch { System.Windows.MessageBox.Show(url,"IR Studio"); }
            };
            Add(original,4);
            var commands=new StackPanel{Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
            Configure(Decline,126,false);Configure(Continue,168,true);
            if (!setup) {
                heading.FontSize=24;
                caption.Margin=new Thickness(0,5,0,16);
                agreeLabel.FontSize=14;
                Agreement.Margin=new Thickness(2,16,0,18);
                Conditions.Padding=new Thickness(16,12,8,12);
                Continue.Width=164;
                Decline.Width=136;
                original.Width=164;
            }
            Continue.Margin=new Thickness(10,0,0,0);
            Decline.Click+=(s,e)=>decline();
            Continue.Click+=(s,e)=>{if(Agreement.IsChecked==true && IsEnabled)accept();};
            commands.Children.Add(Decline);commands.Children.Add(Continue);Add(commands,4);
            AutomationProperties.SetAutomationId(Continue,"ConsentContinue");
            AutomationProperties.SetAutomationId(Decline,"ConsentDecline");
            AutomationProperties.SetAutomationId(Agreement,"ConsentChoice");
            AutomationProperties.SetAutomationId(LanguageButton,"ConsentLanguage");
            AutomationProperties.SetAutomationId(Conditions,"ConsentBody");
            Refresh();
        }
        void FontSettings()
        {
            TextOptions.SetTextFormattingMode(this,TextFormattingMode.Display);
            Language=System.Windows.Markup.XmlLanguage.GetLanguage(LanguageCode=="zh"?"zh-CN":LanguageCode);
            TextBlock.SetFontFamily(this,new FontFamily(Family(LanguageCode)));
        }
        static void Configure(Button b,int width,bool primary)
        {
            b.Height=36;b.Width=width;b.FontSize=13;
            b.Background=primary?Ink:Brushes.Transparent;
            b.Foreground=primary?Brushes.White:Secondary;
            if(primary)b.FontWeight=FontWeights.SemiBold;
            b.BorderThickness=new Thickness(0);b.Cursor=Cursors.Hand;
            b.IsDefault=false;
        }
        internal static string Family(string code)=>code switch {
            "ja"=>"Segoe UI, Yu Gothic UI, Meiryo UI, Microsoft YaHei UI",
            "zh-Hant"=>"Segoe UI, Microsoft JhengHei UI, Microsoft YaHei UI",
            _=>"Segoe UI, Microsoft YaHei UI"
        };

        internal static string LanguageLabel(string code) =>
            ComponentAgreementText.Names[ComponentAgreementText.Index(code)]+"  ▾";

        internal static void BindLanguageMenu(Button button,Func<string> current,Action<string> select)
        {
            var menu=new System.Windows.Controls.ContextMenu {
                PlacementTarget=button,Placement=System.Windows.Controls.Primitives.PlacementMode.Bottom,
                FontSize=14,MinWidth=142
            };
            foreach(var tag in ComponentAgreementText.Tags){
                var name=ComponentAgreementText.Names[ComponentAgreementText.Index(tag)];
                var item=new System.Windows.Controls.MenuItem { Header=name, Tag=tag, FontFamily=new FontFamily(Family(tag)) };
                item.Click+=(_,_)=>select(tag);
                menu.Items.Add(item);
            }
            menu.Opened+=(_,_)=>{
                foreach(System.Windows.Controls.MenuItem item in menu.Items)item.IsChecked=(string)item.Tag==current();
            };
            button.ContextMenu=menu;
            button.Click+=(_,_)=>menu.IsOpen=true;
        }
        internal void SelectLanguage(string code)
        {
            LanguageButton.ContextMenu.IsOpen=false;
            var next=ComponentAgreementText.Tags[ComponentAgreementText.Index(code)];
            if(LanguageCode==next)return;
            LanguageCode=next;
            Refresh();
            LanguageChanged?.Invoke(next);
        }
        void Refresh()
        {
            FontSettings();
            Agreement.IsChecked=false;Continue.IsEnabled=false;
            heading.Text=T("title");
            caption.Text=T("scope");
            LanguageButton.Content=LanguageLabel(LanguageCode);
            LanguageButton.FontFamily=new FontFamily(Family(LanguageCode));
            string required=web&&cpp?"WebView2 + Visual C++":web?"WebView2":cpp?"Visual C++":"";
            string details=required.Length==0?"":string.Format(T("runtime"),required)+
                "\nhttps://developer.microsoft.com/microsoft-edge/webview2/\nhttps://learn.microsoft.com/cpp/windows/latest-supported-vc-redist\n\n";
            Conditions.Text=details+ComponentAgreementText.Body(LanguageCode);
            Conditions.ScrollToHome();
            AutomationProperties.SetName(Conditions,heading.Text);
            agreeLabel.Text=T(required.Length==0?"choice":"installRuntime");
            AutomationProperties.SetName(Agreement,agreeLabel.Text);
            Decline.Content=T("decline");
            Continue.Content=T(install?"install":"continue");
            original.Content=T("license");
        }
    }
}
