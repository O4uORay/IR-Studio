using System.Drawing.Drawing2D;
namespace IRSnap;

internal sealed partial class Overlay
{
    int grip = -1;
    Point pivot;
    TextBox? editor;
    Panel? editorPanel;
    Point textAnchor;
    int textIndex;

    void StartText(Point a, int target)
    {
        textIndex = target;
        textAnchor = a;
        var pal = SnapVisualTokens.Current;
        int D(int dip) => SnapVisualTokens.ScaleInt(dip, EffectiveDpi);
        int w = Math.Min(D(312), ClientSize.Width), h = Math.Min(D(120), ClientSize.Height);
        var panel = editorPanel = new Panel {
            Bounds = new(Math.Clamp(a.X - 4, 0, ClientSize.Width - w), Math.Clamp(a.Y - 4, 0, ClientSize.Height - h), w, h),
            BackColor = Color.FromArgb(255, pal.SurfaceElevated), ForeColor = pal.InkPrimary
        };
        var box = editor = new TextBox {
            Text = target < 0 ? "" : marks[target].Text, Multiline = true, AcceptsReturn = true,
            ImeMode = ImeMode.On, WordWrap = false, ScrollBars = ScrollBars.Both,
            Bounds = new(4, 4, w - 8, h - D(38) - 4),
            BackColor = Color.FromArgb(255, pal.SurfaceSubtle), ForeColor = pal.InkPrimary,
            Font = LabelFont(target < 0 ? new Mark("text", a, a, ink, weight, alpha, "", [],Type:typeDefaults) : marks[target])
        };
        panel.Controls.Add(box);
        foreach (var ok in new[] {false, true})
        {
            var button = new Button {
                Text = ok ? global::IRSnap.InterfaceLanguage.Text("确定", "OK") : global::IRSnap.InterfaceLanguage.Text("取消", "Cancel"), Bounds = new(w - D(ok ? 74 : 148), h - D(34), D(68), D(29)),
                BackColor = Color.FromArgb(255, ok ? pal.Accent : pal.SurfaceSubtle),
                ForeColor = ok ? pal.AccentInk : pal.InkPrimary, FlatStyle = FlatStyle.Flat
            };
            button.FlatAppearance.BorderSize = 0;
            button.Click += (_, _) => EndText(ok);
            panel.Controls.Add(button);
        }
        Controls.Add(panel);
        panel.BringToFront();
        box.Focus();
        box.SelectionStart = box.TextLength;
    }

    void EndText(bool commit)
    {
        if (editor == null) return;
        string value = editor.Text;
        var font = editor.Font;
        editor = null;
        editorPanel?.Dispose();
        editorPanel = null;
        font.Dispose();
        if (commit && !string.IsNullOrWhiteSpace(value) && (textIndex < 0 || value != marks[textIndex].Text))
        {
            Remember();
            if (textIndex >= 0) marks[textIndex] = marks[textIndex] with { Text = value };
            else marks.Add(new("text", textAnchor, textAnchor, ink, weight, alpha, value, [],Type:typeDefaults));
        }
        if (!ending) { Focus(); Invalidate(); }
    }

    bool AbortDraft()
    {
        if (editor != null) { EndText(false); return true; }
        // Initial capture still exits directly. Only an existing selection can roll back.
        if (editing == null && (!down || !wasSelected)) return false;
        if (down) { area = original; selected = wasSelected; }
        ReleaseGesture(false);
        Invalidate();
        return true;
    }

    static Point[] Handles(Mark m) => m.Kind switch {
        "text" => TypeHandles(m.Box),
        "arrow" => [m.A, m.B],
        "rect" or "ellipse" or "pixel" or "blur" => [m.A, m.B, new(m.A.X, m.B.Y), new(m.B.X, m.A.Y)],
        _ => []
    };

    int HandleAt(Point p)
    {
        if (index < 0 || tool != "select") return -1;
        int tolerance = SnapVisualTokens.ScaleInt(8, EffectiveDpi);
        return Array.FindIndex(Handles(marks[index]), q => Math.Abs(q.X-p.X)<=tolerance && Math.Abs(q.Y-p.Y)<=tolerance);
    }

    static void PaintHandles(Graphics g, Mark m, int dpi, SnapPalette pal)
    {
        using var pen = new Pen(pal.SelectionInner, SnapVisualTokens.Scale(1.4f, dpi));
        using var fill = new SolidBrush(pal.Surface);
        int r = SnapVisualTokens.ScaleInt(4, dpi);
        pen.DashStyle = DashStyle.Dash;
        g.DrawRectangle(pen, Rectangle.Inflate(m.Box, r, r));
        pen.DashStyle = DashStyle.Solid;
        foreach (var pt in Handles(m))
        {
            var rect = new Rectangle(pt.X-r, pt.Y-r, r*2, r*2);
            g.FillEllipse(fill, rect);
            g.DrawEllipse(pen, rect);
        }
    }

    static double Distance(Point p, Point a, Point b)
    {
        double dx = b.X-a.X, dy = b.Y-a.Y;
        double k = Math.Clamp(((p.X-a.X)*dx + (p.Y-a.Y)*dy) / Math.Max(1,dx*dx+dy*dy),0,1);
        return Math.Sqrt(Math.Pow(p.X-a.X-k*dx,2) + Math.Pow(p.Y-a.Y-k*dy,2));
    }

    int HitMark(Point p) => marks.FindLastIndex(m => {
        if (!Rectangle.Inflate(m.Box,6,6).Contains(p)) return false;
        if (m.Kind == "arrow") return Distance(p,m.A,m.B) <= 6 + m.Weight/2;
        if (m.Widths == null) return true;
        for (int i = 0; i < m.Path.Count; i++)
            if (Distance(p,m.Path[Math.Max(0,i-1)],m.Path[i]) <= 5 + m.Widths[i]*m.Weight/2) return true;
        return false;
    });

    bool StartMark(Point p)
    {
        grip = HandleAt(p);
        if (grip < 0 && !area.Contains(p)) return false;
        origin = p;
        drawing = tool != "select";
        if (!drawing)
        {
            if (grip < 0) index = HitMark(p);
            if (index < 0) return false;
            editing = marks[index];
            if (editing.Type is { } face) typeDefaults = face;
            if (grip >= 0) pivot = Handles(editing)[grip ^ 1];
            ink = editing.Ink; alpha = editing.Alpha;
            if (editing.Kind == "smudge") diameter = editing.Weight;
            else weight = editing.Weight;
            if (editing.Kind is "smudge" or "pixel") block = editing.Block;
            if (editing.Kind is "rect" or "ellipse") filledShape = editing.Filled;
        }
        else
        {
            index = -1;
            if (tool == "text") { drawing = false; StartText(p, -1); return true; }
            string kind = tool == "pixel" && !pixelRect ? "smudge" : tool;
            var item = new Mark(kind,p,p,ink,kind == "smudge" ? diameter : weight,alpha,"",[],filledShape,Block:block);
            if (kind == "number")
            {
                Remember();
                marks.Add(item with { Text = (1+marks.Count(m => m.Kind == "number")).ToString() });
                drawing = false;
                Invalidate();
                return true;
            }
            editing = kind is "pen" or "smudge" or "highlight" ? StartStroke(item) : item;
        }
        if (activePen == 0) Capture = true; // WM_POINTER has implicit contact capture.
        Invalidate();
        return true;
    }

    bool EditMove(Point p)
    {
        if (editing == null) return false;
        p = new(Math.Clamp(p.X, area.Left, area.Right-1), Math.Clamp(p.Y, area.Top, area.Bottom-1));
        if (drawing)
        {
            if (editing.Widths != null)
            {
                // Only the smoothed tail and hover ring change. Earlier samples stay frozen.
                var tail = Between(samples[Math.Max(0,samples.Count-3)],p);
                for (int i = Math.Max(0,samples.Count-2); i < samples.Count; i++)
                    tail = Rectangle.Union(tail, new Rectangle(samples[i],new Size(1,1)));
                int pad = editing.Kind == "highlight" ? editing.Weight * 3 + 4 : editing.Weight + 5;
                Invalidate(Rectangle.Intersect(area,Rectangle.Inflate(tail,pad,pad)));
                ExtendStroke(p);
            }
            editing = editing with { B = p };
        }
        else if (grip >= 0)
            editing = editing.Kind == "text" ? ResizeText(marks[index],p) : grip == 0 ? editing with { A = p, B = pivot } : editing with { A = pivot, B = p };
        else
        {
            var box = marks[index].Box;
            int dx = Math.Clamp(p.X-origin.X, Math.Min(0, area.Left-box.Left), Math.Max(0, area.Right-box.Right));
            int dy = Math.Clamp(p.Y-origin.Y, Math.Min(0, area.Top-box.Top), Math.Max(0, area.Bottom-box.Bottom));
            editing = marks[index].Shift(dx,dy);
        }
        return true;
    }

    bool EditUp()
    {
        if (editing is not { } item) return false;
        bool valid = item.Kind switch {
            "rect" or "ellipse" or "pixel" or "blur" => item.Box.Width > 0 && item.Box.Height > 0,
            "arrow" => item.A != item.B,
            _ => true
        };
        if (valid && (drawing || item.A != marks[index].A || item.B != marks[index].B || item.Type != marks[index].Type))
        {
            Remember();
            if (drawing) marks.Add(item);
            else marks[index] = item;
        }
        editing = null;
        drawing = false;
        Capture = false;
        return true;
    }
}
