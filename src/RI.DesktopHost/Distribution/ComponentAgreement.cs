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
        internal bool English { get; private set; }
        readonly TextBlock heading = new TextBlock();
        readonly TextBlock caption = new TextBlock();
        readonly TextBlock agreeLabel = new TextBlock();
        readonly Button original = new Button();
        static readonly Brush Ink = new SolidColorBrush(Color.FromRgb(27,32,61));
        static readonly Brush Secondary = new SolidColorBrush(Color.FromRgb(62,75,104));
        readonly bool install;
        readonly bool web;
        readonly bool cpp;
        string T(string zh,string en)=>English?en:zh;
        public ComponentAgreement(bool english,bool setup,bool needsWeb,bool needsCpp,Action accept,Action decline)
        {
            English=english; install=setup; web=needsWeb; cpp=needsCpp;
            FontSettings();
            for(int i=0;i<5;i++)RowDefinitions.Add(new RowDefinition {
                Height=i==2?new GridLength(1,GridUnitType.Star):GridLength.Auto });
            void Add(UIElement el,int row){SetRow(el,row);Children.Add(el);}
            heading.FontSize=22;heading.FontWeight=FontWeights.SemiBold;heading.Foreground=Ink;
            heading.VerticalAlignment=VerticalAlignment.Center;
            Add(heading,0);
            LanguageButton.HorizontalAlignment=HorizontalAlignment.Right;
            LanguageButton.Click+=(s,e)=>{English=!English;Refresh();};
            Configure(LanguageButton,96,false);Add(LanguageButton,0);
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
                // Match the system button's disabled and hover surfaces in the standalone window.
                void UpdateButton() {
                    Continue.Foreground=!Continue.IsEnabled ? System.Windows.SystemColors.GrayTextBrush :
                        Continue.IsMouseOver || Continue.IsPressed ? System.Windows.SystemColors.ControlTextBrush : Brushes.White;
                }
                Continue.IsEnabledChanged+=(s,e)=>UpdateButton();
                Continue.MouseEnter+=(s,e)=>UpdateButton();
                Continue.MouseLeave+=(s,e)=>UpdateButton();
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
            TextBlock.SetFontFamily(this,new FontFamily("Segoe UI, Microsoft YaHei UI"));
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
        void Refresh()
        {
            Agreement.IsChecked=false;Continue.IsEnabled=false;
            heading.Text=T("Windows 组件使用条件","Windows component terms");
            caption.Text=T("仅适用于随 IR Studio 提供的两个微软组件。请阅读后自行决定是否同意。",
                "These terms apply only to the two Microsoft components included with IR Studio.");
            LanguageButton.Content=T("English","简体中文");
            string required=web&&cpp?"WebView2 + Visual C++":web?"WebView2":cpp?"Visual C++":"";
            string details=required.Length==0?"":T(
                "本机缺少或需要更新 "+required+"。继续后将从微软获取或使用所选离线文件，校验通过后启动安装。WebView2 会在后台安装。请先查看微软运行环境许可。如需自行安装，请返回后选择官网获取并重新检测。\nhttps://developer.microsoft.com/microsoft-edge/webview2/\nhttps://learn.microsoft.com/cpp/windows/latest-supported-vc-redist\n\n",
                "Missing or outdated on this PC: "+required+". After approval, setup will download from Microsoft or use your chosen offline file, verify it and start installation. WebView2 installs in the background. Review the runtime terms first. To install manually, return to the system check and choose the official download, then recheck.\nhttps://developer.microsoft.com/microsoft-edge/webview2/\nhttps://learn.microsoft.com/cpp/windows/latest-supported-vc-redist\n\n");
            Conditions.Text=details+WindowsComponentTerms.Display(English);
            Conditions.ScrollToHome();
            AutomationProperties.SetName(Conditions,heading.Text);
            agreeLabel.Text=T("我同意以上 Windows 组件使用条件","I agree to the Windows component terms above")+
                (required.Length==0?"":T("，并允许安装缺少的运行环境。"," and allow setup to install missing runtimes."));
            AutomationProperties.SetName(Agreement,agreeLabel.Text);
            Decline.Content=T("不同意，退出","Decline and exit");
            Continue.Content=install?T("同意并安装","Agree and install"):T("同意并继续","Agree and continue");
            original.Content=T("微软 SDK 许可原文 ↗","Microsoft SDK license ↗");
        }

        internal static bool AskAtStartup(bool english)
        {
            var window=new Window {
                Title="IR Studio · Windows", WindowStartupLocation=WindowStartupLocation.CenterScreen,
                Width=720,Height=552, MinWidth=585,MinHeight=420,
                Background=new SolidColorBrush(Color.FromRgb(241,244,251)),
                ResizeMode=ResizeMode.CanResize,ShowInTaskbar=true
            };
            double ratio=1;
            if (SystemParameters.WorkArea.Width < window.Width || SystemParameters.WorkArea.Height < window.Height) {
                ratio=Math.Min(1,Math.Min(SystemParameters.WorkArea.Width/720,SystemParameters.WorkArea.Height/552));
                window.MinWidth=585*ratio;window.MinHeight=420*ratio;
                window.Width=720*ratio;window.Height=552*ratio;
            }
            var panel=new ComponentAgreement(english,false,false,false,()=>window.DialogResult=true,()=>window.DialogResult=false);
            if(ratio<1)panel.LayoutTransform=new ScaleTransform(ratio,ratio);
            panel.Margin=new Thickness(26,16,26,20);
            window.Content=panel;
            window.PreviewKeyDown+=(s,e)=>{if(e.Key==Key.Escape){e.Handled=true;window.DialogResult=false;}};
            return window.ShowDialog()==true;
        }
    }
}
