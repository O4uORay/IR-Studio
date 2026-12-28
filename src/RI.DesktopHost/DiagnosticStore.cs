using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace RI.DesktopHost;

// These are the only diagnostic values accepted from application code. Never
// serialize an exception object, a request, exception text, a file name or a log.
internal enum DiagnosticSignal
{
    Manual, Interrupted, ManagedCrash, Startup, FirstFrame, BrowserExit, RendererExit,
    RendererSlow, HostSlow, Storage, Database, WebError, Module
}
internal enum DiagnosticArea { App, Workspace, Library, Prism, Cut, Drawing, Notebook, Media, Phone, Storage }

internal sealed class DiagnosticStore : IDisposable
{
    internal sealed record Entry(string Id, DateTimeOffset AtUtc, string Version, string Build,
        string Signal, string Area, string OS, string Runtime, string Renderer, int UptimeSeconds,
        int WorkingSetMB, string[] EventCodes, int[] StackTokens);

    private readonly object _lock = new();
    private readonly string _folder;
    private readonly string _running;
    private readonly string _notice;
    private FileStream? _lease;
    private readonly long _start = Environment.TickCount64;
    private readonly Queue<string> _events = new();
    private readonly Dictionary<DiagnosticSignal,long> _last = new();
    private string? _previous;
    private string _renderer = "0";
    private const int MaxFile = 32768;
    private const string Prefix = "IR-Report-";
    private static readonly JsonSerializerOptions Format = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    internal DiagnosticStore(string dataRoot)
    {
        _folder = Path.Combine(Path.GetFullPath(dataRoot), "Diagnostics-v1");
        _running = Path.Combine(_folder, "running");
        _notice = Path.Combine(_folder, "notice");
    }

    private static void CheckLocation(string path)
    {
        for (var d = new DirectoryInfo(path); d != null; d = d.Parent)
            if (d.Exists && (d.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException();
    }

    private string FileFor(string id)
    {
        if (!Guid.TryParseExact(id, "N", out _)) throw new InvalidDataException();
        return Path.Combine(_folder, Prefix + id + ".zip");
    }

    private static bool Plain(string path) => (File.GetAttributes(path) &
        (FileAttributes.ReparsePoint | FileAttributes.Directory)) == 0;

    internal void Begin()
    {
        lock (_lock)
        {
            CheckLocation(_folder);
            Directory.CreateDirectory(_folder);
            CheckLocation(_folder);
            var previous = File.Exists(_running);
            if (previous && (!Plain(_running) || new FileInfo(_running).Length!=0)) throw new IOException();
            if (File.Exists(_notice) && (!Plain(_notice) || new FileInfo(_notice).Length!=32 ||
                 !Guid.TryParseExact(File.ReadAllText(_notice),"N",out _))) throw new IOException();
            _lease = new FileStream(_running, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            Prune();
            if (File.Exists(_notice) && Plain(_notice) && new FileInfo(_notice).Length == 32)
            {
                var id = File.ReadAllText(_notice);
                if (Guid.TryParseExact(id, "N", out _) && File.Exists(FileFor(id))) _previous = id;
            }
            if (previous && _previous == null)
                _previous = Record(DiagnosticSignal.Interrupted, DiagnosticArea.App, null, true)?.Id;
        }
    }

    internal void End(bool normal)
    {
        lock (_lock)
        {
            if (_lease == null) return;
            _lease.Dispose();
            _lease = null;
            CheckLocation(_folder);
            if (normal && File.Exists(_running) && Plain(_running)) File.Delete(_running);
        }
    }
    public void Dispose() => End(true);

    internal void Mark(DiagnosticArea area)
    {
        if (!Monitor.TryEnter(_lock)) return;
        try
        {
            var code = area.ToString();
            if (_events.Count == 0 || _events.Last() != code) _events.Enqueue(code);
            if (_events.Count > 12) _events.Dequeue();
        }
        finally { Monitor.Exit(_lock); }
    }

    private static bool VersionValue(string value) =>
        value.Length <= 64 && Regex.IsMatch(value, @"\A[0-9][a-zA-Z0-9.+-]*\z");
    internal void Renderer(string value) { if (VersionValue(value)) _renderer = value; }

    private static int[] Frames(Exception? ex)
    {
        if (ex == null) return [];
        try
        {
            // Numeric metadata references in IR only, never method arguments, paths or source lines.
            return new StackTrace(ex, false).GetFrames().Select(x => x.GetMethod())
                .Where(x => x?.Module.Assembly == typeof(DiagnosticStore).Assembly)
                .Take(8).Select(x => x!.MetadataToken).ToArray();
        }
        catch { return []; }
    }

    private void EnsureOpen()
    {
        if (_lease == null) throw new IOException();
        CheckLocation(_folder);
    }

    // Stable, bounded archive. Rebuilding it when reading keeps unknown JSON
    // fields, extra files, ZIP comments and trailing bytes out of clipboard exports.
    private static byte[] Archive(Entry entry)
    {
        using var data = new MemoryStream();
        using (var zip=new ZipArchive(data,ZipArchiveMode.Create,true))
        {
            var item=zip.CreateEntry("Report.json", CompressionLevel.NoCompression);
            item.LastWriteTime=new DateTimeOffset(2000,1,1,0,0,0,TimeSpan.Zero);
            using var json=item.Open();
            JsonSerializer.Serialize(json,entry,Format);
        }
        if(data.Length>MaxFile)throw new InvalidDataException();
        return data.ToArray();
    }

    internal Entry? Record(DiagnosticSignal signal, DiagnosticArea area, Exception? error, bool notify)
    {
        lock (_lock)
        {
            EnsureOpen();
            long now = Environment.TickCount64;
            if (signal != DiagnosticSignal.Manual && _last.TryGetValue(signal,out var last) && now-last<60000) return null;
            _last[signal] = now;
            var assembly = typeof(DiagnosticStore).Assembly;
            var version = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "0";
            var record = new Entry(Guid.NewGuid().ToString("N"), DateTimeOffset.UtcNow, VersionValue(version)?version:"0",
                assembly.ManifestModule.ModuleVersionId.ToString("N"),signal.ToString(), area.ToString(),
                Environment.OSVersion.Version.ToString(),Environment.Version.ToString(),_renderer,
                (int)Math.Clamp((now-_start)/1000,0,int.MaxValue), (int)Math.Clamp(Environment.WorkingSet/1048576,0,int.MaxValue),
                _events.ToArray(),Frames(error));
            var dest=FileFor(record.Id);
            var temp=dest+".part";
            try
            {
                using (var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                    output.Write(Archive(record));
                File.Move(temp,dest);
            }
            finally { if(File.Exists(temp)&&Plain(temp)) File.Delete(temp); }
            if (notify)
            {
                var pending=dest+".notice";
                using(var output=new FileStream(pending,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                    output.Write(System.Text.Encoding.ASCII.GetBytes(record.Id));
                File.Move(pending,_notice,true);
            }
            Prune();
            return record;
        }
    }

    private FileInfo[] Files()
    {
        EnsureOpen();
        return new DirectoryInfo(_folder).EnumerateFiles(Prefix+"*.zip")
            .Where(f=>f.Name.Length==Prefix.Length+36 && Guid.TryParseExact(f.Name.Substring(Prefix.Length,32),"N",out _) &&
                      (f.Attributes&FileAttributes.ReparsePoint)==0)
            .OrderByDescending(f=>f.LastWriteTimeUtc).ToArray();
    }

    private void Prune()
    {
        int count=0;
        foreach(var file in Files())
        {
            // Never delete an unrecognized file, even if its name resembles ours.
            if(file.Length>MaxFile)continue;
            if(count<10 && file.LastWriteTimeUtc>=DateTime.UtcNow.AddDays(-7)){count++;continue;}
            try { Read(file.Name.Substring(Prefix.Length,32)); file.Delete(); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or JsonException or NullReferenceException) { }
        }
    }

    private Entry Read(string id)
    {
        EnsureOpen();
        var path=FileFor(id);
        if(!Plain(path)||new FileInfo(path).Length>MaxFile)throw new InvalidDataException();
        var bytes=File.ReadAllBytes(path);
        using var zip=new ZipArchive(new MemoryStream(bytes),ZipArchiveMode.Read);
        if(zip.Entries.Count!=1 || zip.Entries[0].FullName!="Report.json" || zip.Entries[0].Length>MaxFile)throw new InvalidDataException();
        if(zip.Entries[0].CompressedLength!=zip.Entries[0].Length)throw new InvalidDataException();
        using var json=zip.Entries[0].Open();
        var fields=new byte[(int)zip.Entries[0].Length];
        json.ReadExactly(fields);
        var data=JsonSerializer.Deserialize<Entry>(fields,Format) ?? throw new InvalidDataException();
        if (data.Id!=id || !Guid.TryParseExact(data.Build,"N",out _) ||
            !Enum.GetNames<DiagnosticSignal>().Contains(data.Signal) || !Enum.GetNames<DiagnosticArea>().Contains(data.Area) ||
            !VersionValue(data.Version) || !VersionValue(data.OS) || !VersionValue(data.Runtime) || !VersionValue(data.Renderer) ||
            data.EventCodes.Length>12 || data.StackTokens.Length>8 ||
            data.EventCodes.Any(x=>!Enum.GetNames<DiagnosticArea>().Contains(x)))throw new InvalidDataException();
        if(!bytes.AsSpan().SequenceEqual(Archive(data)))throw new InvalidDataException();
        return data;
    }

    internal string CheckedPath(string id) { lock(_lock){Read(id);return FileFor(id);} }
    internal string Folder {get {lock(_lock){EnsureOpen();return _folder;}}}
    internal void Acknowledge(string id)
    {
        lock(_lock)
        {
            EnsureOpen();
            if (_previous != id) return;
            _previous=null;
            if(File.Exists(_notice)&&Plain(_notice)&&new FileInfo(_notice).Length==32&&File.ReadAllText(_notice)==id)
                File.Delete(_notice);
        }
    }

    internal object ListReports(bool clear=false)
    {
        lock(_lock)
        {
            Prune();
            var entries=new List<Entry>();
            foreach(var file in Files())
            {
                try
                {
                    var entry=Read(file.Name.Substring(Prefix.Length,32));
                    if(clear)file.Delete();else entries.Add(entry);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidDataException or JsonException or NullReferenceException) { }
            }
            if(clear && _previous!=null)Acknowledge(_previous);
            return new { available=true, pending=entries.FirstOrDefault(x=>x.Id==_previous), reports=entries };
        }
    }
}
