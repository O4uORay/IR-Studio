using IRSnap;

namespace RI.DesktopHost;

public partial class MainWindow
{
    internal void ApplyNativeLanguage()
    {
        if (_closed) return;
        if (_thumbPrev != null) _thumbPrev.Description = InterfaceLanguage.Text("上一首", "Previous track");
        if (_thumbNext != null) _thumbNext.Description = InterfaceLanguage.Text("下一首", "Next track");
        if (_thumbPlayPause != null)
            _thumbPlayPause.Description = _thumbPlayPause.IsEnabled
                ? NativeStrings.Get(ReferenceEquals(_thumbPlayPause.ImageSource, _iconPause) ? "暂停" : "播放")
                : NativeStrings.Get("播放 / 暂停");
        _music?.ApplyNativeLanguage();
        _widgets?.RefreshLanguage();
        _prismWindow?.ApplyNativeLanguage();
        _cutWindow?.ApplyNativeLanguage();
    }
}
