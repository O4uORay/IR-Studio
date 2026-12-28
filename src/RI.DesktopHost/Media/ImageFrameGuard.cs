using System.IO;
using System.Windows.Media.Imaging;

namespace RI.DesktopHost;

// Browsers can display animation, but a single-frame canvas edit must not be
// advertised as a lossless round trip for an animated or multi-page input.
internal static class ImageFrameGuard
{
    internal static bool IsStill(string path)
    {
        var ext=Path.GetExtension(path).ToLowerInvariant();
        if (!ImageEditorStorage.Supports(ext)) return false;
        try
        {
            using var input=File.Open(path,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
            if(ext is ".tif" or ".tiff")
                return BitmapDecoder.Create(input,BitmapCreateOptions.DelayCreation,BitmapCacheOption.None).Frames.Count==1;
            if(ext==".webp")
            {
                Span<byte> header=stackalloc byte[21];
                return input.Read(header)==21&&(!header[12..16].SequenceEqual("VP8X"u8)||(header[20]&2)==0);
            }
            if(ext is ".png" or ".jpg" or ".jpeg")CheckStillHeader(input);
            return true;
        }
        catch(Exception ex)when(ex is IOException or UnauthorizedAccessException or InvalidDataException or
            FormatException or NotSupportedException or System.Runtime.InteropServices.COMException){return false;}
    }
    internal static void CheckStillHeader(Stream stream)
    {
        // Some codecs expose just the first frame of an APNG or MPO.
        Span<byte> header=stackalloc byte[8];
        stream.ReadExactly(header);
        if(header.SequenceEqual(new byte[]{137,80,78,71,13,10,26,10}))
        {
            while(stream.Position+8<=stream.Length)
            {
                stream.ReadExactly(header);
                if(header[4..].SequenceEqual("acTL"u8))throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("动画 PNG 已跳过", "Skipped animated PNG"));
                if(header[4..].SequenceEqual("IDAT"u8))break;
                stream.Position+=4L+System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(header);
            }
        }
        else if(header[0]==255&&header[1]==216)
        {
            stream.Position=2;
            while(stream.Position+8<=stream.Length)
            {
                stream.ReadExactly(header);
                if(header[0]!=255||header[1]==218)break;
                if(header[1]==226&&header[4..].SequenceEqual("MPF\0"u8))throw new InvalidDataException(global::IRSnap.InterfaceLanguage.Text("多图 JPEG 已跳过", "Skipped multi-image JPEG"));
                int length=System.Buffers.Binary.BinaryPrimitives.ReadUInt16BigEndian(header[2..]);
                if(length<2)break;
                stream.Position+=length-6;
            }
        }
    }
}
