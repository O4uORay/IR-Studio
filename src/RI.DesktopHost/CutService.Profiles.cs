using System.Globalization;
using System.IO;
using System.Text.Json;

namespace RI.DesktopHost;

internal sealed partial class CutService
{
    // The bridge accepts finite profiles. Encoder arguments and suffixes are never caller-provided.
    private sealed record OutputProfile(string Kind, string Video, string Audio, int Quality, int Bitrate, int Rate, int Channels)
    {
        internal bool StillSequence => Kind == "png";
        internal bool AudioOnly => Video.Length == 0;
        internal string Extension => "." + Kind;
        internal static OutputProfile Parse(JsonElement args)
        {
            int Int(string key, int fallback) => args.TryGetProperty(key, out var n) ? n.GetInt32() : fallback;
            string kind = args.GetProperty("format").GetString() ?? "";
            string codec = Optional(args, "codec") ?? kind switch
            {
                "mp4" or "mkv" => "h264", "mov" => "prores422", "webm" => "vp9", "gif" => "gif", "png" => "png", _ => ""
            };
            string video = (kind, codec) switch
            {
                ("mp4" or "mkv" or "mov", "h264") => MediaCodecCatalog.Profiles[kind].Codec,
                ("mp4" or "mkv" or "mov", "hevc") => MediaCodecCatalog.Profiles["hevc"].Codec,
                ("webm", "vp9") => MediaCodecCatalog.Profiles["webm"].Codec,
                ("mov", "prores422" or "prores4444") => codec,
                ("gif", "gif") or ("png", "png") => kind,
                ("wav" or "flac" or "mp3" or "aac" or "m4a" or "opus" or "ogg" or "aiff", "") => "",
                _ => throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("不兼容的容器与编码器组合。", "Incompatible container and codec."))
            };
            // Match the format factory's existing encoders. MOV production profiles retain PCM audio.
            string audio = kind switch
            {
                "mov" => MediaCodecCatalog.Profiles["wav"].Codec,
                "gif" or "png" => "",
                _ when video.Length == 0 => MediaCodecCatalog.Profiles[kind].Codec,
                _ => MediaCodecCatalog.Profiles[kind].Audio ?? ""
            };
            if (args.TryGetProperty("mute", out var mute) && mute.GetBoolean()) audio = "";
            var q = Int("quality", 18);
            var rate = Int("sampleRate", 48000);
            var bitrate = Int("bitrate", 192);
            var channels = Int("channels", 2);
            if (q is < 8 or > 40 || channels is < 1 or > 2 || rate is not (44100 or 48000 or 96000)
                || bitrate is not (64 or 96 or 128 or 160 or 192 or 256 or 320)
                || (rate == 96000 && audio is not ("flac" or "pcm_s24le" or "pcm_s24be"))
                || (audio == "libopus" && rate != 48000) || (audio.Length == 0 && video.Length == 0))
                throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("导出参数超出该格式允许范围。", "Export settings exceed format limits."));
            return new(kind, video, audio, q, bitrate, rate, channels);
        }

        internal string[] VideoOptions()
        {
            if (Video == "gif")
                return ["-vf","split[a][b];[a]palettegen=stats_mode=single[pal];[b][pal]paletteuse=new=1","-loop","0","-c:v","gif"];
            var args = new List<string> { "-threads:v","4","-vf","scale=in_range=full:out_range=tv:out_color_matrix=bt709",
                "-colorspace","bt709","-color_primaries","bt709","-color_trc","bt709" };
            string q = Quality.ToString(CultureInfo.InvariantCulture);
            switch (Video)
            {
                case "libx264":
                    args.AddRange(["-c:v",Video,"-preset","veryfast","-crf",q,"-pix_fmt","yuv420p"]);
                    break;
                case "libx265":
                    args.AddRange(["-c:v",Video,"-preset","fast","-x265-params","pools=2:frame-threads=2:log-level=error","-crf",q,"-pix_fmt","yuv420p"]);
                    if (Kind is "mp4" or "mov") args.AddRange(["-tag:v","hvc1"]);
                    break;
                case "prores422":
                    args.AddRange(["-c:v","prores_ks","-profile:v","3","-pix_fmt","yuv422p10le"]);
                    break;
                case "prores4444":
                    args.AddRange(["-c:v","prores_ks","-profile:v","4","-pix_fmt","yuva444p10le","-alpha_bits","16"]);
                    break;
                case "libvpx-vp9":
                    args.AddRange(["-c:v",Video,"-deadline","good","-cpu-used","4","-row-mt","1","-b:v","0","-crf",q,"-pix_fmt","yuv420p"]);
                    break;
                default: throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("没有可用的视频编码器。", "No video encoder available."));
            }
            if (Kind is "mp4" or "mov") args.AddRange(["-movflags","+faststart"]);
            return args.ToArray();
        }

        internal string[] AudioOptions()
        {
            var args = new List<string>{"-c:a",Audio,"-ar",Rate.ToString(CultureInfo.InvariantCulture),
                "-ac",Channels.ToString(CultureInfo.InvariantCulture)};
            if (Audio is "libmp3lame" or "libopus" or "aac") args.AddRange(["-b:a",Bitrate.ToString(CultureInfo.InvariantCulture)+"k"]);
            if (Audio=="libvorbis") args.AddRange(["-q:a",Bitrate >= 256 ? "8" : Bitrate >= 160 ? "6" : "4"]);
            if (Audio=="flac") args.AddRange(["-sample_fmt","s32","-bits_per_raw_sample","24"]);
            if (Kind=="wav") args.AddRange(["-rf64","auto"]);
            if (Kind is "mp4" or "mov" or "m4a") args.AddRange(["-movflags","+faststart"]);
            return args.ToArray();
        }
    }
}

