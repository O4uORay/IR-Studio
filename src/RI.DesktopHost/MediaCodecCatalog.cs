namespace RI.DesktopHost;

// Shared encoder names only. The timeline owns frame delivery and mixing.
internal static class MediaCodecCatalog
{
    internal readonly record struct Profile(string Extension,string Codec,string? Audio=null);
    internal static readonly IReadOnlyDictionary<string,Profile> Profiles=new Dictionary<string,Profile>()
    {
        ["mp3"]=new("mp3","libmp3lame"), ["wav"]=new("wav","pcm_s24le"),
        ["flac"]=new("flac","flac"), ["aac"]=new("aac","aac"),
        ["m4a"]=new("m4a","aac"), ["alac"]=new("m4a","alac"),
        ["ogg"]=new("ogg","libvorbis"), ["opus"]=new("opus","libopus"),
        ["wma"]=new("wma","wmav2"), ["aiff"]=new("aiff","pcm_s24be"),
        ["extract"]=new("mka","copy"),
        ["mp4"]=new("mp4","libx264","aac"), ["mkv"]=new("mkv","libx264","aac"),
        ["mov"]=new("mov","libx264","aac"), ["webm"]=new("webm","libvpx-vp9","libopus"),
        ["hevc"]=new("mp4","libx265","aac"), ["av1"]=new("mp4","libsvtav1","aac"),
        ["remux"]=new("mkv","copy","copy"), ["rewrap"]=new("mp4","copy","copy"),
        ["gif"]=new("gif","gif",""), ["frame"]=new("png","png","")
    };
}
