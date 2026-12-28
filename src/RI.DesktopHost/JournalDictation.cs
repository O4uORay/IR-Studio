using System.Runtime.InteropServices;
using System.Windows.Threading;

namespace RI.DesktopHost;

// Windows SAPI, in-process only. No audio device is opened for the capability check.
// Keep the COM event sink and the recognizer on their own STA, never on the WPF UI thread.
internal sealed class JournalDictation
{
    private static readonly Guid ContextEvents = new("7b8fcb42-0e9d-4f00-a048-7b04d6179d3d");
    private const int Recognition = 7;
    private volatile Dispatcher? _loop;
    private volatile bool _stop;
    private readonly List<string> _phrases = new();

    internal void Stop()
    {
        _stop = true;
        var loop = _loop;
        if (loop != null && !loop.HasShutdownStarted)
            loop.BeginInvokeShutdown(DispatcherPriority.Normal);
    }

    private void OnRecognition(int number, object position, int kind, object result)
    {
        try
        {
            dynamic phrase = ((dynamic)result).PhraseInfo;
            string text = phrase.GetText(0, -1, true);
            if (!string.IsNullOrWhiteSpace(text)) _phrases.Add(text.Trim());
        }
        catch (COMException) { /* The audio session was closed. */ }
    }

    internal Task<object> Run(string language, bool probe)
    {
        var done = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            try { done.TrySetResult(Capture(language, probe)); }
            catch (Exception ex) { done.TrySetResult(new { available = false, reason = ex.GetType().Name }); }
        }) { IsBackground = true, Name = "IR Journal Dictation" };
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        return done.Task;
    }

    private object Capture(string language, bool probe)
    {
        var handles = new Stack<object>();
        dynamic Own(object item) { handles.Push(item); return item; }
        dynamic Create(string name) => Own(Activator.CreateInstance(Type.GetTypeFromProgID(name, true)!)!);
        dynamic recognizer = Create("SAPI.SpInprocRecognizer");
        object? source = null;
        Action<int,object,int,object> handler = OnRecognition;
        try
        {
            recognizer.State = 0;
            dynamic tokens = Own(recognizer.GetRecognizers("", ""));
            object? selected = null;
            for (int i = 0; i < tokens.Count; ++i)
            {
                dynamic token = Own(tokens.Item(i));
                string hex = token.GetAttribute("Language");
                if (!int.TryParse(hex.Split(';')[0], System.Globalization.NumberStyles.HexNumber, null, out int id)) continue;
                if (language == "en" ? (id & 1023) == 9 : id == 0x804)
                {
                    selected = token;
                    break;
                }
            }
            if (selected == null) return new { available = false, reason = "language" };
            recognizer.Recognizer = (dynamic)selected;
            dynamic context = Own(recognizer.CreateRecoContext());
            dynamic grammar = Own(context.CreateGrammar(1));
            grammar.DictationLoad("", 0);
            ComEventsHelper.Combine(context, ContextEvents, Recognition, handler);
            source = context;
            if (probe || _stop) return new { available = true, text = "" };
            _loop = Dispatcher.CurrentDispatcher;
            if (_stop) return new { available = true, text = "" };
            dynamic audio = Create("SAPI.SpMMAudioIn");
            audio.DeviceId = -1;
            recognizer.AudioInputStream = audio;
            grammar.DictationSetState(1);
            recognizer.State = 1;
            var limit = new DispatcherTimer { Interval = TimeSpan.FromSeconds(45) };
            limit.Tick += (_, _) => Stop();
            limit.Start();
            try { Dispatcher.Run(); }
            finally { limit.Stop(); }
            return new { available = true, text = string.Join("\n", _phrases) };
        }
        finally
        {
            _loop = null;
            try { recognizer.State = 0; } catch (COMException) { }
            if (source != null) ComEventsHelper.Remove(source, ContextEvents, Recognition, handler);
            foreach (var handle in handles)
                if (Marshal.IsComObject(handle)) Marshal.ReleaseComObject(handle);
        }
    }
}

public partial class MainWindow
{
    private JournalDictation? _journalVoice;
    private async Task<object> DictateJournal(string language, bool probe, bool sheetActive=false)
    {
        if (_closed || _journalVoice != null || (!probe && (!(sheetActive||IsActive) || App.TestRunUsesIsolatedData)))
            return new { available = false };
        var session = _journalVoice = new JournalDictation();
        try { return await session.Run(language, probe); }
        finally { _journalVoice = null; }
    }
}
