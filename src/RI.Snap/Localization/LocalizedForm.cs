namespace IRSnap;

// Keep labels attached to their own form. No global events or reverse lookup
// from user-visible text. Editing controls are never rebuilt or translated.
internal class LocalizedForm : Form
{
    private readonly List<(Control Control, string Key)> labels = [];
    protected event Action? LocalizeDetails;

    internal T BindLabel<T>(T control, string key) where T : Control
    {
        labels.Add((control,key));
        control.Text=NativeStrings.Get(key);
        return control;
    }

    internal void ApplyLanguage()
    {
        if (IsDisposed || Disposing) return;
        SuspendLayout();
        try
        {
            foreach (var (control,key) in labels)
                if (!control.IsDisposed) control.Text=NativeStrings.Get(key);
            LocalizeDetails?.Invoke();
        }
        finally { ResumeLayout(true); }
    }
}
