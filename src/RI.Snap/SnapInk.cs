using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
namespace IRSnap;

internal sealed partial class Overlay
{
    bool pixelRect;
    int diameter = 38, block = 12, cachedBlock;
    Bitmap? mosaic;
    Rectangle lastBrush;
    float? pressure;
    uint activePen;
    long lastSample;
    List<Point> samples = [];
    List<PointF> curve = [];
    List<float> widths = [];

    [StructLayout(LayoutKind.Sequential)]
    struct PointerInfo
    {
        public uint type, id, frame, flags;
        public nint device, target;
        public Point position, metric, raw, rawMetric;
        public uint time, count, data, keys;
        public ulong performance;
        public uint change;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PenInfo
    {
        public PointerInfo pointer;
        public uint flags, mask, pressure, rotation;
        public int tiltX, tiltY;
    }

    [DllImport("user32.dll")]
    static extern bool GetPointerPenInfo(uint id, out PenInfo info);

    protected override void WndProc(ref Message m)
    {
        const int UpdatePen = 0x245, DownPen = 0x246, UpPen = 0x247;
        uint id = (uint)(m.WParam.ToInt64() & 0xffff);
        if (m.Msg == 0x24c && id == activePen && activePen != 0) AbortDraft();
        if (m.Msg is DownPen or UpdatePen or UpPen && selected && editor == null &&
            (tool == "pen" || (tool == "pixel" && !pixelRect)) &&
            GetPointerPenInfo(id, out var data))
        {
            Point p = PointToClient(data.pointer.position);
            if (m.Msg == DownPen && editing == null && area.Contains(p) && !IsOverToolbarOrSubbar(p))
                activePen = id;
            if (id == activePen && activePen != 0)
            {
                pressure = (data.mask & 1) != 0 && data.pressure > 0 ? Math.Min(1f, data.pressure/1024f) : null;
                try
                {
                    point = p;
                    if (m.Msg == DownPen) StartMark(p);
                    else if (m.Msg == UpPen) { activePen = 0; OnMouseUp(new(MouseButtons.Left,1,p.X,p.Y,0)); }
                    else OnMouseMove(new(MouseButtons.Left,1,p.X,p.Y,0));
                }
                finally { pressure = null; }
                m.Result = 0;
                return; // don't promote these pen samples to duplicate mouse strokes
            }
        }
        else if (m.Msg == UpPen && activePen != 0 && activePen == id) { AbortDraft(); return; }
        base.WndProc(ref m);
    }

    float WidthFactor(string kind, float speed)
    {
        if (kind == "highlight") return 5;
        if (pressure is float p) return .28f + .92f * MathF.Sqrt(p);
        return kind == "smudge" ? 1 : 1 - Math.Clamp(speed * .055f, 0, .28f);
    }

    Mark StartStroke(Mark m)
    {
        lastSample = Stopwatch.GetTimestamp();
        samples = [m.A]; curve = [m.A];
        widths = [WidthFactor(m.Kind,0)];
        return m with { Path = samples, Widths = widths, Curve = m.Kind == "pen" ? curve : null };
    }

    void ExtendStroke(Point p)
    {
        Point prev = samples[^1];
        if (p == prev) return;
        long now = Stopwatch.GetTimestamp();
        float ms = Math.Max(1, (float)Stopwatch.GetElapsedTime(lastSample,now).TotalMilliseconds);
        lastSample = now;
        float d = MathF.Sqrt((p.X-prev.X)*(p.X-prev.X)+(p.Y-prev.Y)*(p.Y-prev.Y));
        float w = WidthFactor(editing!.Kind,d/ms);
        // Smooth the previous pen point only. Keep corners and the live tip exact.
        if (editing.Kind == "pen" && samples.Count >= 2 && d < 32)
        {
            var a = samples[^2];
            if ((p.X-prev.X)*(prev.X-a.X)+(p.Y-prev.Y)*(prev.Y-a.Y) > 0 &&
                Math.Abs(a.X-prev.X)+Math.Abs(a.Y-prev.Y)<32)
                curve[^1] = new(.65f*prev.X+.175f*(a.X+p.X),.65f*prev.Y+.175f*(a.Y+p.Y));
        }
        widths.Add(d < 32 ? w*.77f + widths[^1]*.23f : w);
        samples.Add(p);
        if (editing.Kind == "pen") curve.Add(p);
    }

    static Rectangle StrokeBounds(Mark m)
    {
        var box = Rectangle.FromLTRB(m.Path.Min(p=>p.X),m.Path.Min(p=>p.Y),m.Path.Max(p=>p.X),m.Path.Max(p=>p.Y));
        int r = (int)Math.Ceiling(m.Weight * m.Widths!.Max() / 2);
        return Rectangle.Inflate(box,r,r);
    }

    TextureBrush MosaicTexture(int k)
    {
        if (mosaic == null || cachedBlock != k)
        {
            mosaic?.Dispose();
            mosaic = new Bitmap((image.Width+k-1)/k, (image.Height+k-1)/k,PixelFormat.Format32bppRgb);
            using var ctx = Graphics.FromImage(mosaic);
            using var attr = new ImageAttributes();
            attr.SetWrapMode(WrapMode.TileFlipXY);
            ctx.InterpolationMode = InterpolationMode.HighQualityBilinear;
            ctx.DrawImage(image,new Rectangle(Point.Empty,mosaic.Size),0,0,image.Width,image.Height,GraphicsUnit.Pixel,attr);
            cachedBlock = k;
        }
        var brush = new TextureBrush(mosaic,WrapMode.TileFlipXY);
        brush.ScaleTransform(k,k);
        return brush;
    }

    // Fill once, including overlaps. Same winding for discs and tangent strips.
    void PaintStroke(Graphics g, Mark m, Brush inkBrush)
    {
        using var path = new GraphicsPath(FillMode.Winding);
        if (m.Curve != null) { DrawCurveInk(g,m,inkBrush); return; }
        float lastR = 0;
        for (int i=0; i<m.Path.Count; i++)
        {
            var pt = m.Path[i];
            float r = Math.Max(.65f,m.Weight*m.Widths![i]/2);
            if (m.Kind == "pen" && m.Path.Count > 2)
                r *= Math.Min(1,.6f+.2f*Math.Min(i,m.Path.Count-1-i));
            if (i>0)
            {
                var prev = m.Path[i-1];
                float dx=pt.X-prev.X, dy=pt.Y-prev.Y, len=MathF.Sqrt(dx*dx+dy*dy);
                if (len > 0)
                {
                    float x=dy/len,y=-dx/len;
                    path.AddPolygon(new PointF[]{new(prev.X+x*lastR,prev.Y+y*lastR),new(pt.X+x*r,pt.Y+y*r),
                        new(pt.X-x*r,pt.Y-y*r),new(prev.X-x*lastR,prev.Y-y*lastR)});
                }
            }
            path.AddEllipse(pt.X-r,pt.Y-r,2*r,2*r);
            lastR = r;
        }
        if (m.Kind == "smudge")
        {
            using var texture = MosaicTexture(m.Block);
            g.FillPath(texture,path);
        }
        else g.FillPath(inkBrush,path);
    }

    Rectangle BrushBounds()
    {
        if (pixelRect || tool != "pixel" || !area.Contains(point) || IsOverToolbarOrSubbar(point)) return default;
        int d = editing is { Kind:"smudge" } m ? (int)Math.Round(m.Weight*m.Widths![^1]) : diameter;
        return new(point.X-d/2,point.Y-d/2,d,d);
    }

    void InvalidateBrush()
    {
        if (!lastBrush.IsEmpty) Invalidate(Rectangle.Inflate(lastBrush,3,3));
        var next = BrushBounds();
        if (!next.IsEmpty) Invalidate(Rectangle.Inflate(next,3,3));
    }

    void PaintBrush(Graphics g)
    {
        lastBrush = BrushBounds();
        if (lastBrush.IsEmpty) return;
        using var outer = new Pen(Color.Black,3);
        g.DrawEllipse(outer,lastBrush);
        g.DrawEllipse(Pens.White,lastBrush);
    }

    void PaintPixelControls(Graphics g,int dpi,SnapPalette pal)
    {
        int D(int value) => SnapVisualTokens.ScaleInt(value,dpi);
        int x=subBar.Left+D(6), cy=subBar.Top+subBar.Height/2;
        using var font = new Font(SnapVisualTokens.UiFontName,D(12),GraphicsUnit.Pixel);
        using var fmt = new StringFormat {Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center};
        bool rect = index >= 0 ? marks[index].Kind == "pixel" : pixelRect;
        void Slot(string key,string label,int width,bool selected,Action? action=null,int radius=0)
        {
            var bounds = new Rectangle(x,cy-D(13),D(width)-2,D(26));
            if (action != null) subSlots.Add((key,bounds,action));
            if (selected || hoverSubKey == key)
            {
                using var bg = new SolidBrush(selected ? pal.ActiveBg : pal.HoverBg);
                using var path = SnapVisualTokens.RoundedRect(bounds,D(6));
                g.FillPath(bg,path);
            }
            using var pen = new SolidBrush(selected ? pal.Accent : pal.InkPrimary);
            if (radius == 0) g.DrawString(label,font,pen,bounds,fmt);
            else g.FillEllipse(pen,x+D(width)/2-D(radius),cy-D(radius),D(2*radius),D(2*radius));
            x+=D(width);
        }
        void Mode(bool box)
        {
            index = -1; tool = "pixel"; pixelRect = box;
        }
        Slot("free",global::IRSnap.InterfaceLanguage.Text("涂抹", "Smudge"),48,!rect,()=>Mode(false));
        Slot("box",global::IRSnap.InterfaceLanguage.Text("矩形框选", "Rectangle"),70,rect,()=>Mode(true));
        if (!rect)
        {
            Slot("diameter",global::IRSnap.InterfaceLanguage.Text("笔径", "Width"),40,false);
            foreach (int size in new[]{18,38,72})
                Slot("d"+size,"",26,diameter==size,()=>{
                    diameter=size;
                    if(index>=0){Remember();marks[index]=marks[index] with {Weight=size};}
                },size==18?3:size==38?5:7);
        }
        Slot("block",global::IRSnap.InterfaceLanguage.Text("色块", "Swatch"),41,false);
        foreach (int k in new[]{8,12,24})
            Slot("b"+k,k.ToString(),32,k==block,()=>{
                block=k;
                if(index>=0){Remember();marks[index]=marks[index] with {Block=k};}
            });
    }
}
