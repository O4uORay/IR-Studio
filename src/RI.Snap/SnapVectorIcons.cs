using System.Drawing.Drawing2D;

namespace IRSnap;

/// <summary>
/// IR Studio DESIGN-04 原创高精度矢量线性图标（24x24 规范坐标，1.75 dip 统一圆角笔触）。
/// 零 Emoji、零系统符号字符、零位图缩放失真，可直接复用于原生工具栏、托盘菜单与贴图菜单。
/// </summary>
internal static class SnapVectorIcons
{
    internal static void Draw(Graphics g, string id, RectangleF box, Color color, float strokeDip = 1.72f)
    {
        if (box.Width <= 1 || box.Height <= 1) return;
        var state = g.Save();
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        float unit = Math.Min(box.Width, box.Height) / 24f;
        float ox = box.X + (box.Width - 24f * unit) * 0.5f;
        float oy = box.Y + (box.Height - 24f * unit) * 0.5f;
        g.TranslateTransform(ox, oy);
        g.ScaleTransform(unit, unit);

        using var pen = new Pen(color, strokeDip)
        {
            StartCap = LineCap.Round,
            EndCap = LineCap.Round,
            LineJoin = LineJoin.Round
        };
        using var fill = new SolidBrush(color);

        switch (id)
        {
            case "prism":
                g.DrawPolygon(pen,new PointF[]{new(12,3),new(22,20),new(2,20)});
                g.DrawLine(pen,12,3,15,20);
                break;
            case "rect":
                DrawRoundRect(g, pen, 4f, 5f, 16f, 14f, 2.5f);
                break;

            case "rect-filled":
                using (var p = Rounded(4f, 5f, 16f, 14f, 2.5f)) g.FillPath(fill, p);
                break;

            case "ellipse":
                g.DrawEllipse(pen, 4f, 4.5f, 16f, 15f);
                break;

            case "arrow":
                g.DrawLine(pen, 5.5f, 18.5f, 18.2f, 5.8f);
                g.DrawLines(pen, [new PointF(10.5f, 5.5f), new PointF(18.5f, 5.5f), new PointF(18.5f, 13.5f)]);
                break;

            case "pen":
                // Clean diagonal stylus silhouette
                g.DrawLines(pen, [
                    new PointF(4.5f, 19.5f),
                    new PointF(6f, 14.2f),
                    new PointF(15.6f, 4.6f),
                    new PointF(19.4f, 8.4f),
                    new PointF(9.8f, 18f),
                    new PointF(4.5f, 19.5f)
                ]);
                g.DrawLine(pen, 13.4f, 6.8f, 17.2f, 10.6f);
                break;

            case "highlight":
                g.DrawLines(pen, [
                    new PointF(8f, 15f),
                    new PointF(15.5f, 4.5f),
                    new PointF(19.5f, 7.5f),
                    new PointF(12f, 18f),
                    new PointF(8f, 15f)
                ]);
                g.DrawLine(pen, 5f, 19.5f, 17f, 19.5f);
                break;

            case "text":
                g.DrawLine(pen, 5.5f, 6f, 18.5f, 6f);
                g.DrawLine(pen, 5.5f, 6f, 5.5f, 8.2f);
                g.DrawLine(pen, 18.5f, 6f, 18.5f, 8.2f);
                g.DrawLine(pen, 12f, 6f, 12f, 18.5f);
                g.DrawLine(pen, 9.2f, 18.5f, 14.8f, 18.5f);
                break;

            case "number":
                g.DrawEllipse(pen, 4f, 4f, 16f, 16f);
                g.DrawLines(pen, [new PointF(10.2f, 9.4f), new PointF(12f, 8f), new PointF(12f, 16f)]);
                g.DrawLine(pen, 10f, 16f, 14f, 16f);
                break;

            case "pixel":
                // Crisp 3x3 mosaic checker squares
                float s = 4.2f, gap = 1.2f, start = 4.5f;
                int[,] mask = { { 1, 0, 1 }, { 0, 1, 0 }, { 1, 0, 1 } };
                for (int r = 0; r < 3; r++)
                for (int c = 0; c < 3; c++)
                {
                    float rx = start + c * (s + gap), ry = start + r * (s + gap);
                    if (mask[r, c] == 1)
                    {
                        using var p = Rounded(rx, ry, s, s, 0.9f);
                        g.FillPath(fill, p);
                    }
                    else
                    {
                        using var light = new SolidBrush(Color.FromArgb(88, color));
                        using var p = Rounded(rx, ry, s, s, 0.9f);
                        g.FillPath(light, p);
                    }
                }
                break;

            case "blur":
                // Water-drop blur emblem
                using (var gp = new GraphicsPath())
                {
                    gp.AddBezier(12f, 4.2f, 12f, 4.2f, 18f, 10.6f, 18f, 14.3f);
                    gp.AddArc(6f, 8.3f, 12f, 12f, 0, 180);
                    gp.AddBezier(6f, 14.3f, 6f, 10.6f, 12f, 4.2f, 12f, 4.2f);
                    g.DrawPath(pen, gp);
                }
                g.DrawArc(pen, 8.8f, 11.2f, 6.4f, 6.4f, 15, 75);
                break;

            case "undo":
                g.DrawLines(pen, [new PointF(8.5f, 6.2f), new PointF(4.8f, 9.8f), new PointF(8.5f, 13.4f)]);
                using (var gp = new GraphicsPath())
                {
                    gp.AddLine(5.4f, 9.8f, 13.8f, 9.8f);
                    gp.AddArc(9.4f, 9.8f, 9.2f, 8.6f, 270, 180);
                    gp.AddLine(13.8f, 18.4f, 9.2f, 18.4f);
                    g.DrawPath(pen, gp);
                }
                break;

            case "redo":
                g.DrawLines(pen, [new PointF(15.5f, 6.2f), new PointF(19.2f, 9.8f), new PointF(15.5f, 13.4f)]);
                using (var gp = new GraphicsPath())
                {
                    gp.AddLine(18.6f, 9.8f, 10.2f, 9.8f);
                    gp.AddArc(5.4f, 9.8f, 9.2f, 8.6f, 270, -180);
                    gp.AddLine(10.2f, 18.4f, 14.8f, 18.4f);
                    g.DrawPath(pen, gp);
                }
                break;

            case "more":
                g.FillEllipse(fill, 4.6f, 10.5f, 3f, 3f);
                g.FillEllipse(fill, 10.5f, 10.5f, 3f, 3f);
                g.FillEllipse(fill, 16.4f, 10.5f, 3f, 3f);
                break;

            case "pin":
                // Refined angled thumbtack
                g.DrawLine(pen, 4.8f, 19.2f, 9.8f, 14.2f);
                g.DrawLines(pen, [
                    new PointF(7.2f, 11.4f),
                    new PointF(12.6f, 16.8f)
                ]);
                g.DrawLines(pen, [
                    new PointF(8.4f, 12.6f),
                    new PointF(12.8f, 7.6f),
                    new PointF(11.8f, 6.2f),
                    new PointF(17.8f, 12.2f),
                    new PointF(16.4f, 11.2f),
                    new PointF(11.4f, 15.6f)
                ]);
                break;

            case "save":
                // Modern download-to-tray icon
                g.DrawLine(pen, 12f, 4.8f, 12f, 14.6f);
                g.DrawLines(pen, [new PointF(8.2f, 11.2f), new PointF(12f, 15f), new PointF(15.8f, 11.2f)]);
                g.DrawLines(pen, [new PointF(4.8f, 15.4f), new PointF(4.8f, 18.5f), new PointF(19.2f, 18.5f), new PointF(19.2f, 15.4f)]);
                break;

            case "cancel":
                g.DrawLine(pen, 6.5f, 6.5f, 17.5f, 17.5f);
                g.DrawLine(pen, 17.5f, 6.5f, 6.5f, 17.5f);
                break;

            case "copy":
            case "check":
                pen.Width = strokeDip * 1.15f;
                g.DrawLines(pen, [new PointF(5.2f, 12.6f), new PointF(9.8f, 17.2f), new PointF(18.8f, 7.2f)]);
                break;

            case "copy-doc":
                DrawRoundRect(g, pen, 8.5f, 8.5f, 10.5f, 11f, 2f);
                g.DrawLines(pen, [new PointF(6.5f, 15.5f), new PointF(5f, 15.5f), new PointF(5f, 5f), new PointF(15.5f, 5f), new PointF(15.5f, 6.5f)]);
                break;

            case "capture":
                // Viewfinder corners + subtle center dot
                g.DrawLines(pen, [new PointF(4.5f, 8.8f), new PointF(4.5f, 5.2f), new PointF(8.8f, 5.2f)]);
                g.DrawLines(pen, [new PointF(15.2f, 5.2f), new PointF(19.5f, 5.2f), new PointF(19.5f, 8.8f)]);
                g.DrawLines(pen, [new PointF(19.5f, 15.2f), new PointF(19.5f, 18.8f), new PointF(15.2f, 18.8f)]);
                g.DrawLines(pen, [new PointF(8.8f, 18.8f), new PointF(4.5f, 18.8f), new PointF(4.5f, 15.2f)]);
                g.FillEllipse(fill, 10.4f, 10.4f, 3.2f, 3.2f);
                break;

            case "openApp":
                DrawRoundRect(g, pen, 4.2f, 5f, 15.6f, 14f, 2.6f);
                g.DrawLine(pen, 4.6f, 9.2f, 19.4f, 9.2f);
                g.FillEllipse(fill, 6.6f, 6.6f, 1.5f, 1.5f);
                g.FillEllipse(fill, 9.2f, 6.6f, 1.5f, 1.5f);
                break;

            case "eye":
                using (var gp = new GraphicsPath())
                {
                    gp.AddBezier(3.5f, 12f, 6.8f, 6.8f, 17.2f, 6.8f, 20.5f, 12f);
                    gp.AddBezier(20.5f, 12f, 17.2f, 17.2f, 6.8f, 17.2f, 3.5f, 12f);
                    g.DrawPath(pen, gp);
                }
                g.DrawEllipse(pen, 9.4f, 9.4f, 5.2f, 5.2f);
                break;

            case "music":
                g.DrawLine(pen, 9.5f, 17f, 9.5f, 7.2f);
                g.DrawLine(pen, 18f, 15.2f, 18f, 5.5f);
                g.DrawLine(pen, 9.5f, 7.2f, 18f, 5.5f);
                g.DrawEllipse(pen, 5.5f, 14.8f, 4f, 3.8f);
                g.DrawEllipse(pen, 14f, 13.2f, 4f, 3.8f);
                break;

            case "lyrics":
                g.DrawLine(pen, 5f, 7.5f, 19f, 7.5f);
                g.DrawLine(pen, 5f, 12f, 15.5f, 12f);
                g.DrawLine(pen, 5f, 16.5f, 12f, 16.5f);
                g.FillEllipse(fill, 15.8f, 14.8f, 3.4f, 3.4f);
                break;

            case "settings":
                g.DrawEllipse(pen, 9.2f, 9.2f, 5.6f, 5.6f);
                for (int i = 0; i < 8; i++)
                {
                    double a = i * Math.PI / 4.0;
                    float x1 = 12f + (float)Math.Cos(a) * 6.4f, y1 = 12f + (float)Math.Sin(a) * 6.4f;
                    float x2 = 12f + (float)Math.Cos(a) * 8.8f, y2 = 12f + (float)Math.Sin(a) * 8.8f;
                    g.DrawLine(pen, x1, y1, x2, y2);
                }
                break;

            case "exit":
                g.DrawLine(pen, 12f, 4.5f, 12f, 11.2f);
                g.DrawArc(pen, 5.5f, 6.2f, 13f, 13f, -45, 270);
                break;

            case "play":
                g.FillPolygon(fill, [new PointF(8.2f, 6f), new PointF(18.2f, 12f), new PointF(8.2f, 18f)]);
                break;

            case "pause":
                using (var p1 = Rounded(7.2f, 6f, 3.2f, 12f, 1.2f)) g.FillPath(fill, p1);
                using (var p2 = Rounded(13.6f, 6f, 3.2f, 12f, 1.2f)) g.FillPath(fill, p2);
                break;

            case "prev":
                g.DrawLine(pen, 6.5f, 6.5f, 6.5f, 17.5f);
                g.FillPolygon(fill, [new PointF(17.5f, 6.8f), new PointF(9.5f, 12f), new PointF(17.5f, 17.2f)]);
                break;

            case "next":
                g.DrawLine(pen, 17.5f, 6.5f, 17.5f, 17.5f);
                g.FillPolygon(fill, [new PointF(6.5f, 6.8f), new PointF(14.5f, 12f), new PointF(6.5f, 17.2f)]);
                break;

            case "lock":
                DrawRoundRect(g, pen, 5.5f, 10.5f, 13f, 9f, 2.2f);
                g.DrawArc(pen, 8.2f, 4.8f, 7.6f, 9.6f, 180, 180);
                break;

            case "through":
                g.DrawEllipse(pen, 4.8f, 4.8f, 14.4f, 14.4f);
                g.DrawLine(pen, 6.2f, 17.8f, 17.8f, 6.2f);
                break;

            case "rotate":
                g.DrawArc(pen, 5.2f, 5.2f, 13.6f, 13.6f, -35, 285);
                g.DrawLines(pen, [new PointF(15.2f, 4.8f), new PointF(18.6f, 7.6f), new PointF(14.8f, 9.6f)]);
                break;

            case "flip":
                g.DrawLine(pen, 12f, 4.5f, 12f, 19.5f);
                g.DrawPolygon(pen, [new PointF(9.2f, 7.5f), new PointF(4.8f, 16.5f), new PointF(9.2f, 16.5f)]);
                g.DrawPolygon(pen, [new PointF(14.8f, 7.5f), new PointF(19.2f, 16.5f), new PointF(14.8f, 16.5f)]);
                break;

            case "crop":
                g.DrawLines(pen, [new PointF(7.5f, 4.5f), new PointF(7.5f, 16.5f), new PointF(19.5f, 16.5f)]);
                g.DrawLines(pen, [new PointF(4.5f, 7.5f), new PointF(16.5f, 7.5f), new PointF(16.5f, 19.5f)]);
                break;

            case "locate":
                g.DrawEllipse(pen, 6.2f, 6.2f, 11.6f, 11.6f);
                g.DrawLine(pen, 12f, 3.8f, 12f, 7f);
                g.DrawLine(pen, 12f, 17f, 12f, 20.2f);
                g.DrawLine(pen, 3.8f, 12f, 7f, 12f);
                g.DrawLine(pen, 17f, 12f, 20.2f, 12f);
                g.FillEllipse(fill, 10.5f, 10.5f, 3f, 3f);
                break;

            case "remove":
                g.DrawLine(pen, 5f, 7f, 19f, 7f);
                g.DrawLine(pen, 9.5f, 4.8f, 14.5f, 4.8f);
                g.DrawLines(pen, [new PointF(6.8f, 7f), new PointF(7.8f, 19f), new PointF(16.2f, 19f), new PointF(17.2f, 7f)]);
                break;

            case "select":
                g.DrawPolygon(pen, new PointF[] {new(4,3),new(20,12),new(13,13),new(16,20),new(13,21),new(10,14),new(5,18)});
                break;
            case "whole":
                DrawRoundRect(g, pen, 4f, 5.2f, 16f, 13.6f, 2f);
                g.DrawLine(pen, 9f, 9f, 15f, 15f);
                g.DrawLine(pen, 15f, 9f, 9f, 15f);
                break;

            case "library":
                DrawRoundRect(g, pen, 4.2f, 5.2f, 15.6f, 13.6f, 2.2f);
                g.DrawLines(pen, [new PointF(5.5f, 16.5f), new PointF(9.8f, 11.8f), new PointF(13.2f, 14.8f), new PointF(15.6f, 12.2f), new PointF(18.5f, 16.5f)]);
                g.FillEllipse(fill, 8.2f, 8.2f, 2.2f, 2.2f);
                break;

            case "forge":
                g.DrawLines(pen, [
                    new PointF(12f, 4.5f), new PointF(13.8f, 10.2f), new PointF(19.5f, 12f),
                    new PointF(13.8f, 13.8f), new PointF(12f, 19.5f), new PointF(10.2f, 13.8f),
                    new PointF(4.5f, 12f), new PointF(10.2f, 10.2f), new PointF(12f, 4.5f)
                ]);
                break;

            case "palette":
                g.DrawArc(pen, 4.5f, 4.5f, 15f, 15f, 0, 290);
                g.FillEllipse(fill, 8.2f, 8.2f, 2.2f, 2.2f);
                g.FillEllipse(fill, 13.2f, 7.6f, 2.2f, 2.2f);
                g.FillEllipse(fill, 7.6f, 13.2f, 2.2f, 2.2f);
                break;

            case "chevron":
                g.DrawLines(pen, [new PointF(9.5f, 7f), new PointF(14.5f, 12f), new PointF(9.5f, 17f)]);
                break;
        }

        g.Restore(state);
    }

    private static void DrawRoundRect(Graphics g, Pen pen, float x, float y, float w, float h, float r)
    {
        using var path = Rounded(x, y, w, h, r);
        g.DrawPath(pen, path);
    }

    private static GraphicsPath Rounded(float x, float y, float w, float h, float r)
    {
        var p = new GraphicsPath();
        float d = r * 2f;
        p.AddArc(x, y, d, d, 180, 90);
        p.AddArc(x + w - d, y, d, d, 270, 90);
        p.AddArc(x + w - d, y + h - d, d, d, 0, 90);
        p.AddArc(x, y + h - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }
}
