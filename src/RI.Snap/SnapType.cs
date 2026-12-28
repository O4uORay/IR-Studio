using System.Drawing.Drawing2D;
namespace IRSnap;

internal sealed partial class Overlay
{
    sealed record TypeSpec(string Family,float Pixels,FontStyle Style=FontStyle.Regular,
        StringAlignment Align=StringAlignment.Near,int Wrap=0);
    TypeSpec typeDefaults = new(SnapVisualTokens.UiFontName,22);
    static Font LabelFont(Mark m)
    {
        if(m.Type is not {} type) return new(SnapVisualTokens.UiFontName,15.5f,FontStyle.Bold,GraphicsUnit.Pixel);
        try { return new Font(type.Family,type.Pixels,type.Style,GraphicsUnit.Pixel); }
        catch (ArgumentException) { return new Font(SnapVisualTokens.UiFontName,type.Pixels,FontStyle.Regular,GraphicsUnit.Pixel); }
    }
    static StringFormat TextLayout(Mark m) => new(StringFormat.GenericTypographic) {
        Alignment=m.Type?.Align ?? StringAlignment.Near, Trimming=StringTrimming.None
    };
    static Rectangle TextBounds(Mark m)
    {
        using var font=LabelFont(m);
        using var layout=TextLayout(m);
        using var b=new Bitmap(1,1);
        using var g=Graphics.FromImage(b);
        g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAlias;
        int wrap=m.Type?.Wrap??0;
        var sz=g.MeasureString(m.Text,font,wrap>0?wrap:65535,layout);
        return new(m.A,new Size(wrap>0?wrap:(int)Math.Ceiling(sz.Width)+2,(int)Math.Ceiling(sz.Height)+2));
    }
    static Point[] TypeHandles(Rectangle b) => [b.Location,new(b.Right,b.Bottom),new(b.Right,b.Top),new(b.Left,b.Bottom),
        new(b.Left,b.Top+b.Height/2),new(b.Right,b.Top+b.Height/2)];

    Mark ResizeText(Mark m,Point p)
    {
        var box=m.Box;
        var face=m.Type!;
        if (grip>=4)
        {
            int width=Math.Clamp(Math.Abs(p.X-pivot.X),Math.Max(16,(int)face.Pixels+2),16384);
            return m with {Type=face with {Wrap=width}, A=new(grip==4?pivot.X-width:pivot.X,box.Top)};
        }
        double ratio=Math.Sqrt((Math.Pow(p.X-pivot.X,2)+Math.Pow(p.Y-pivot.Y,2))/
            (box.Width*(double)box.Width+box.Height*(double)box.Height));
        float px=Math.Clamp((float)(face.Pixels*ratio),6,512);
        var next=m with {Type=face with {Pixels=px,Wrap=face.Wrap==0?0:Math.Clamp((int)Math.Round(face.Wrap*px/face.Pixels),16,16384)}};
        var bounds=next.Box;
        return next with {A=new(grip is 0 or 3?pivot.X-bounds.Width:pivot.X,grip is 0 or 2?pivot.Y-bounds.Height:pivot.Y)};
    }

    void PaintTypeControls(Graphics g,int dpi,SnapPalette pal)
    {
        bool has=index>=0 && marks[index].Kind=="text";
        TypeSpec face=has?marks[index].Type!:typeDefaults;
        void Change(TypeSpec next)
        {
            typeDefaults=next;
            if(has){Remember();marks[index]=marks[index] with { Type=next };}
            Invalidate();
        }
        int D(int n)=>SnapVisualTokens.ScaleInt(n,dpi);
        int x=subBar.Left+D(6);
        using var font=new Font(SnapVisualTokens.UiFontName,D(12),GraphicsUnit.Pixel);
        using var fmt=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center,Trimming=StringTrimming.EllipsisCharacter,FormatFlags=StringFormatFlags.NoWrap};
        void Slot(string label,int width,Action action,bool tinted=false)
        {
            var r=new Rectangle(x,subBar.Top+D(4),D(width),subBar.Height-D(8));
            subSlots.Add((label,r,action));
            using var brush=new SolidBrush(tinted?ink:pal.InkPrimary);
            if(hoverSubKey==label){using var bg=new SolidBrush(pal.HoverBg);g.FillRectangle(bg,r);}
            g.DrawString(label,font,brush,r,fmt);
            x+=D(width);
        }
        Slot(face.Family+" ▾",110,()=>{
            using var f=LabelFont(new Mark("text",default,default,ink,weight,alpha,"",[],Type:face));
            using var dlg=new FontDialog{Font=f,ShowEffects=false,FontMustExist=true};
            if(dlg.ShowDialog(this)==DialogResult.OK)Change(face with {Family=dlg.Font.Name,Style=dlg.Font.Style,
                Pixels=Math.Clamp(dlg.Font.SizeInPoints*96f/72f,6,512)});
        });
        Slot("−",23,()=>Change(face with {Pixels=Math.Max(6,face.Pixels-2)}));
        Slot($"{face.Pixels:0.#} px",61,()=>Change(face with {Wrap=0}));
        Slot("＋",23,()=>Change(face with {Pixels=Math.Min(512,face.Pixels+2)}));
        Slot("●",30,()=>{using var dlg=new ColorDialog{Color=ink,FullOpen=true};
            if(dlg.ShowDialog(this)==DialogResult.OK)ApplyStyleChange(newInk:dlg.Color);},true);
        Slot(global::IRSnap.InterfaceLanguage.Text("更多", "More"),40,()=>{
            var menu=new ContextMenuStrip();
            foreach(var (label,style) in new[]{(global::IRSnap.InterfaceLanguage.Text("加粗", "Bold"),FontStyle.Bold),(global::IRSnap.InterfaceLanguage.Text("斜体", "Italic"),FontStyle.Italic),(global::IRSnap.InterfaceLanguage.Text("下划线", "Underline"),FontStyle.Underline)})
                menu.Items.Add(new ToolStripMenuItem(label,null,(_,_)=>Change(face with {Style=face.Style^style})){Checked=face.Style.HasFlag(style)});
            foreach(var (label,align) in new[]{(global::IRSnap.InterfaceLanguage.Text("左对齐", "Left"),StringAlignment.Near),(global::IRSnap.InterfaceLanguage.Text("居中", "Center"),StringAlignment.Center),(global::IRSnap.InterfaceLanguage.Text("右对齐", "Right"),StringAlignment.Far)})
                menu.Items.Add(new ToolStripMenuItem(label,null,(_,_)=>Change(face with {Align=align})){Checked=face.Align==align});
            menu.Items.Add(global::IRSnap.InterfaceLanguage.Text("自动宽度", "Auto width"),null,(_,_)=>Change(face with {Wrap=0}));
            menu.Closed+=(_,_)=>menu.Dispose();
            menu.Show(this,new Point(subBar.Right-D(38),subBar.Bottom));
        });
    }

    // Sample a smoothed centreline and build one winding outline, keeping all coordinates fractional.
    static void DrawCurveInk(Graphics g,Mark m,Brush brush)
    {
        var pts=m.Curve!;
        using var path=new GraphicsPath(FillMode.Winding);
        float Radius(int i)=>Math.Max(.6f,m.Widths![i]*m.Weight*.5f)*
            (pts.Count>2?Math.Min(1,.58f+.21f*Math.Min(i,pts.Count-1-i)):1);
        PointF q=pts[0];
        float last=Radius(0);
        path.AddEllipse(q.X-last,q.Y-last,2*last,2*last);
        for(int i=1;i<pts.Count;i++)
        {
            var a=pts[Math.Max(0,i-2)];var b=pts[i-1];var c=pts[i];var d=pts[Math.Min(i+1,pts.Count-1)];
            int steps=Math.Clamp((int)(Math.Abs(b.X-c.X)+Math.Abs(b.Y-c.Y))/3,2,10);
            for(int j=1;j<=steps;j++)
            {
                float t=(float)j/steps;
                float Interp(float x,float y,float z,float w)
                {
                    float delta=z-y;
                    float Tangent(float v)=>Math.Clamp(v,-Math.Abs(delta),Math.Abs(delta));
                    return y+delta*t*t*(3-2*t)+t*(1-t)*((1-t)*Tangent((z-x)/2)-t*Tangent((w-y)/2));
                }
                var p=new PointF(Interp(a.X,b.X,c.X,d.X),Interp(a.Y,b.Y,c.Y,d.Y));
                float r=Radius(i-1)*(1-t)+Radius(i)*t;
                float dx=p.X-q.X,dy=p.Y-q.Y,dist=MathF.Sqrt(dx*dx+dy*dy);
                if(dist<.001f)continue;
                float nx=dy/dist,ny=-dx/dist;
                path.AddPolygon(new PointF[]{new(q.X+nx*last,q.Y+ny*last),new(p.X+nx*r,p.Y+ny*r),
                    new(p.X-nx*r,p.Y-ny*r),new(q.X-nx*last,q.Y-ny*last)});
                path.AddEllipse(p.X-r,p.Y-r,2*r,2*r);
                q=p;last=r;
            }
        }
        var bounds=Rectangle.Intersect(Rectangle.Inflate(Rectangle.Ceiling(path.GetBounds()),3,3),Rectangle.Ceiling(g.VisibleClipBounds));
        if(bounds.Width<=0||bounds.Height<=0)return;
        using var tr=g.Transform;
        if(tr.Elements[0]>1.1f || (long)bounds.Width*bounds.Height>360000){g.FillPath(brush,path);return;}
        // Local 3x supersampling only. Limit temporary memory on large selections.
        using var tile=new Bitmap(bounds.Width*3,bounds.Height*3,System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        using(var local=Graphics.FromImage(tile))
        {
            local.SmoothingMode=SmoothingMode.AntiAlias;
            local.ScaleTransform(3,3);
            local.TranslateTransform(-bounds.Left,-bounds.Top);
            local.FillPath(brush,path);
        }
        var state=g.Save();
        g.InterpolationMode=InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode=PixelOffsetMode.Half;
        g.DrawImage(tile,bounds,0,0,tile.Width,tile.Height,GraphicsUnit.Pixel);
        g.Restore(state);
    }
}
