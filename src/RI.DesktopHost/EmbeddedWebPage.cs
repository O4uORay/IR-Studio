using System.IO;
using System.Text;
using Microsoft.Web.WebView2.Core;

namespace RI.DesktopHost;

// One document per WebView. Never fall through to DNS for an unknown app resource.
internal sealed class EmbeddedWebPage
{
    internal const string Origin = "https://ir-app.local";
    private readonly CoreWebView2 _web;
    private readonly string _address;
    private bool HasViewer => _address == Origin + "/viewer.html" || _address == Origin + "/index.html";
    private byte[] _content;
    private int _langOffset;
    private const string Processor = Origin + "/video-output.js";
    private const string Headers =
        "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\n" +
        "X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n" +
        "Content-Security-Policy: base-uri 'none'; object-src 'none'; frame-src 'none'; " +
        "frame-ancestors 'none'; form-action 'none'; worker-src 'none'; script-src 'unsafe-inline'";

    // The HTML is already UTF-8. Leave room for the bootstrap and move
    // only the head, avoiding several full UTF-16 copies per WebView.
    private static byte[] ReadDocument(bool viewer, string? pagePath, string? script)
    {
        var assembly = typeof(EmbeddedWebPage).Assembly;
        // Only the native window constructor selects an embedded document.
        // A resource request cannot use an arbitrary path to read the assembly.
        var entry = viewer ? "viewer" : pagePath switch
        {
            "/prism.html" => "prism",
            "/cut.html" => "cut",
            _ => null
        };
        using var page = (entry == null ? null : assembly.GetManifestResourceStream($"IR.DesktopHost.Web.{entry}.html"))
            ?? assembly.GetManifestResourceStream("IR.DesktopHost.Web.index.html")
            ?? throw new InvalidDataException(IRSnap.InterfaceLanguage.Text("应用程序集缺失内联网页资源。", "Embedded page missing."));
        var injection = script is null ? "" : "<script>" + script + "</script>";
        var room = Encoding.UTF8.GetByteCount(injection);
        var document = GC.AllocateUninitializedArray<byte>(checked((int)page.Length + room));
        var content = document.AsSpan(room);
        page.ReadExactly(content);
        var end = content.IndexOf("</head>"u8);
        if (end < 0) throw new InvalidDataException(IRSnap.InterfaceLanguage.Text("内联网页缺少 head 结束标签。", "Missing page header."));
        if (room != 0)
        {
            content[..end].CopyTo(document);
            Encoding.UTF8.GetBytes(injection, document.AsSpan(end, room));
        }
        return document;
    }

    internal EmbeddedWebPage(CoreWebView2 web, string? script = null, bool viewer = false, string? pagePath = null)
    {
        _web = web;
        _address = Origin + (pagePath ?? (viewer ? "/viewer.html" : "/index.html"));
        _content = ReadDocument(viewer, pagePath, script);
        _langOffset = _content.AsSpan().IndexOf("lang=\"zh-CN\""u8);
        web.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        web.WebResourceRequested += Respond;
        web.NavigationStarting += (_, e) =>
        {
            if (e.Uri != _address || e.IsRedirected) e.Cancel = true;
        };
        web.FrameNavigationStarting += (_, e) => e.Cancel = true;
        web.NewWindowRequested += (_, e) => e.Handled = true;
    }

    internal void Navigate() => _web.Navigate(_address);

    // Only the recovery command re-enters an existing Cut document. Reuse
    // the resource handlers, but never replay the original appearance hint.
    internal void ReloadCut(string bootstrap)
    {
        if (_address != Origin + "/cut.html") throw new InvalidOperationException();
        _content = ReadDocument(false, "/cut.html", bootstrap);
        _langOffset = _content.AsSpan().IndexOf("lang=\"zh-CN\""u8);
        Navigate();
    }

    internal bool Accepts(CoreWebView2WebMessageReceivedEventArgs e) =>
        e.Source == _address && _web.Source == _address;

    // Keep the reference itself out of the hot method. Resolving a method token can
    // load its containing assembly when Respond is JIT-compiled, even on an HTML request.
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    private static Stream? OpenOptionalFace(string face) => OptionalTypography.OptionalFaces.Open(face);

    private void Respond(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var request = e.Request;
        if (!request.Uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)) return;
        if (request.Method == "GET" && request.Uri == Origin + "/favicon.ico")
        {
            e.Response = _web.Environment.CreateWebResourceResponse(Stream.Null, 204, "No Content", "Cache-Control: private, max-age=86400\r\nContent-Length: 0");
            return;
        }
        if (request.Method == "GET" && HasViewer && request.Uri == Processor &&
            typeof(EmbeddedWebPage).Assembly.GetManifestResourceStream("IR.Media.OutputProcessor.js") is { } processor)
        {
            e.Response = _web.Environment.CreateWebResourceResponse(processor, 200, "OK",
                $"Content-Type: text/javascript; charset=utf-8\r\nContent-Length: {processor.Length}\r\nCache-Control: no-store");
            return;
        }
        // Keep bilingual screenshots out of the HTML of every editor window.
        const string guidePrefix = Origin + "/guide/";
        if (request.Method == "GET" && e.ResourceContext == CoreWebView2WebResourceContext.Image &&
            request.Uri.StartsWith(guidePrefix, StringComparison.Ordinal) && request.Uri.Length <= guidePrefix.Length + 20)
        {
            var file = request.Uri[guidePrefix.Length..];
            if (System.Text.RegularExpressions.Regex.IsMatch(file, @"\A(zh|en)-(prism|cut)-[1-3]\.jpg\z") &&
                typeof(EmbeddedWebPage).Assembly.GetManifestResourceStream("IR.Guide." + file) is { } guide)
            {
                e.Response = _web.Environment.CreateWebResourceResponse(guide, 200, "OK",
                    $"Content-Type: image/jpeg\r\nContent-Length: {guide.Length}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff");
                return;
            }
        }
        // Serve only the two bundled faces, on demand, to our private origin.
        // Keeping font data out of the HTML avoids large font strings in each window.
        if (request.Method == "GET" && e.ResourceContext == CoreWebView2WebResourceContext.Font)
        {
            var face = request.Uri switch
            {
                Origin + "/fonts/SourceHanSans-VF.ttf" => "SourceHanSans-VF.ttf",
                Origin + "/fonts/SourceHanSerif-VF.otf" => "SourceHanSerif-VF.otf",
                _ => null
            };
            var stream = face switch
            {
                null => null,
                "SourceHanSans-VF.ttf" => System.Windows.Application.GetResourceStream(new Uri("pack://application:,,,/IR;component/Assets/Fonts/SourceHanSans-VF.ttf"))?.Stream,
                _ => OpenOptionalFace(face)
            };
            if (face is not null && stream is not null)
            {
                var mime = face.EndsWith(".otf", StringComparison.Ordinal) ? "font/otf" : "font/ttf";
                e.Response = _web.Environment.CreateWebResourceResponse(stream, 200, "OK",
                    $"Content-Type: {mime}\r\nContent-Length: {stream.Length}\r\nCache-Control: private, max-age=86400");
                return;
            }
        }
        if (request.Uri != _address || request.Method != "GET" ||
            e.ResourceContext != CoreWebView2WebResourceContext.Document)
        {
            e.Response = _web.Environment.CreateWebResourceResponse(Stream.Null, 403, "Forbidden",
                "Cache-Control: no-store\r\nContent-Length: 0");
            return;
        }
        // Read at navigation time so a reloaded, pre-warmed window inherits the latest setting.
        var content = _content;
        var tag = IRSnap.InterfaceLanguage.HtmlTag;
        if (tag != "zh-CN" && _langOffset >= 0)
        {
            // The original lang attribute is five ASCII bytes. zh-Hant needs
            // two more, so copy the suffix to its new position without
            // decoding the embedded bundle or overwriting the next attribute.
            const int originalLength = 5;
            var start = _langOffset + "lang=\""u8.Length;
            content = GC.AllocateUninitializedArray<byte>(checked(_content.Length + tag.Length - originalLength));
            _content.AsSpan(0, start).CopyTo(content);
            Encoding.ASCII.GetBytes(tag, content.AsSpan(start, tag.Length));
            _content.AsSpan(start + originalLength).CopyTo(content.AsSpan(start + tag.Length));
        }
        e.Response = _web.Environment.CreateWebResourceResponse(
            new MemoryStream(content, writable: false), 200, "OK", HasViewer ? Headers + " " + Processor : Headers);
    }
}
