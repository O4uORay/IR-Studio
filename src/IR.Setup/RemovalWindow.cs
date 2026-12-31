using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace IR.Setup
{
    internal sealed partial class SetupWindow
    {
        void Removal(){
            Begin("remove",!maintenance);
            Mark(42,62);
            Label(T("removeTitle"),106,22,40,bold:true);
            var path=Label(plan.Home,148,13,55,56,616,color:muted);
            path.TextTrimming=TextTrimming.CharacterEllipsis;path.ToolTip=path.Text;
            var keep=Put(new CheckBox{Content=T("keepData"),Name="KeepData",IsChecked=true,FontSize=15,
                FontWeight=FontWeights.SemiBold,HorizontalContentAlignment=HorizontalAlignment.Left},118,208,502,32);
            var hint=Label(T("removeHint"),248,14,72,118,502,false,TextAlignment.Left,muted);
            var caution=ColorOf("#962F29");
            Btn(T("cancel"),()=>{if(maintenance)Close();else Home();},120,351,193,46);
            var action=Btn(T("confirmRemove"),()=>{
                if(keep.IsChecked==true){Start(true);return;}
                try{ReviewRemoval(new RemovalReview(plan.Home));}
                catch(Exception error) when(error is IOException||error is UnauthorizedAccessException||error is ArgumentException){
                    Failure(new IOException("unsafeCleanup"));
                }
            },333,351,275,46,true);
            keep.Unchecked+=(s,e)=>{
                action.Content=T("reviewRemoval");
                hint.Text=T("removeWarning");hint.Foreground=caution;
            };
            keep.Checked+=(s,e)=>{
                action.Content=T("confirmRemove");
                hint.Text=T("removeHint");hint.Foreground=muted;
            };
        }

        void ReviewRemoval(RemovalReview review){
            Begin("purge");
            Label(T("reviewRemoval"),48,21,38,bold:true);
            var danger=ColorOf("#982F27");
            Label(T("deleteWarning"),85,14,53,56,616,color:danger);
            var list=new StackPanel{Margin=new Thickness(10,4,10,4)};
            var viewBox=new ScrollViewer{Content=list,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
                                          HorizontalScrollBarVisibility=ScrollBarVisibility.Disabled};
            Put(new Border{Child=viewBox,CornerRadius=new CornerRadius(10),Background=ColorOf("#8CFFFFFF")},56,138,616,198);
            void PathRow(string path){
                list.Children.Add(new TextBlock{Text=path,ToolTip=path,TextWrapping=TextWrapping.Wrap,
                    Margin=new Thickness(23,0,0,3),FontSize=13,Foreground=ink});
            }
            list.Children.Add(new TextBlock{Text=T("deleteHome"),FontWeight=FontWeights.SemiBold,
                Margin=new Thickness(2,3,0,0),FontSize=14,Foreground=danger});
            PathRow(review.Home);
            var selected=new HashSet<RemovalReview.Location>();
            var ack=Put(new CheckBox{Content=T("understand"),Name="ConfirmErase",FontSize=14},
                77,340,579,32);
            var remove=Btn(T("eraseNow"),()=>{
                if(working||ack.IsChecked!=true)return;
                var consent=new RemovalReview.Consent(review,selected);
                RunInstall(true,false,null,null,consent);
            },352,381,296,44,true);
            remove.Name="EraseConfirmed";
            remove.Background=danger;remove.IsEnabled=false;
            ack.Checked+=(s,e)=>remove.IsEnabled=true;
            ack.Unchecked+=(s,e)=>remove.IsEnabled=false;
            foreach(var item in review.External){
                var label=T(item.Kind)+(item.Verified?"":" · "+T("notVerified"));
                var box=new CheckBox{Content=label,FontSize=13,IsChecked=false,IsEnabled=item.Verified,
                                     Margin=new Thickness(2,2,0,0),MinHeight=21};
                box.Checked+=(s,e)=>{selected.Add(item);ack.IsChecked=false;};
                box.Unchecked+=(s,e)=>{selected.Remove(item);ack.IsChecked=false;};
                list.Children.Add(box);
                PathRow(item.Folder);
            }
            Btn(T("back"),Removal,77,381,222,44);
        }

        void Cleaned(){
            Begin("done");
            Mark(74,90);
            Label(T("removed"),183,24,46,bold:true);
            Label(T("removedFolders"),237,15,80,94,540,color:muted);
            Btn(T("done"),Close,265,344,198,46,true);
        }
    }
}
