using System.Buffers.Binary;
using System.Text;
using RI.Infrastructure.Imaging;

internal static class ComfyAudioSmoke
{
    internal static void Run()
    {
        static void Expect(byte[] bytes, string ext, string? key, string? expected = null, int start = 0)
        {
            using var file = new MemoryStream(bytes) { Position = start };
            var found = new List<(string, string)>();
            ComfyAudioTags.Read(file, ext, (k, v) => found.Add((k, v)));
            if (key == null ? found.Count != 0 : found.Count != 1 || found[0] != (key, expected))
                throw new InvalidOperationException("Unexpected audio tags: " + ext);
        }
        const string json = "{\"seed\":73}";
        byte[] tag = Encoding.UTF8.GetBytes("PrOmPt=" + json);
        static byte[] Comments(byte[] item) =>
            [0,0,0,0, 2,0,0,0, 7,0,0,0, .."TITLE=X"u8, ..BitConverter.GetBytes(item.Length), ..item];
        var comments = Comments(tag);
        byte[] flac = [.."fLaC"u8, 6,0,0,3, 1,2,3, 132,0,0,(byte)comments.Length, ..comments];
        Expect(flac, ".flac", "prompt", json);
        Expect(flac[..^1], ".flac", null);
        Expect([.."fLaC"u8,128,0,0,0,..flac], ".flac", null);
        static byte[] Id3(string frame, byte[] payload)
        {
            byte[] length = new byte[4];
            BinaryPrimitives.WriteInt32BigEndian(length, payload.Length);
            return [.."ID3"u8,3,0,0,0,0,0,(byte)(payload.Length+10),
                ..Encoding.ASCII.GetBytes(frame),..length,0,0,..payload];
        }
        var song = Id3("TXXX", [3,.."workflow"u8,0,..Encoding.UTF8.GetBytes(json)]);
        Expect(song, ".mp3", "workflow", json);
        Expect([1,2,3,..song], ".mp3", "workflow", json, 3);
        Expect(Id3("COMM", [3,.."eng"u8,0,..Encoding.UTF8.GetBytes(json)]), ".MP3", "comment", json);
        Expect(Id3("TXXX", [1,255,254,..Encoding.Unicode.GetBytes("prompt\0"+json)]), ".mp3", "prompt", json);
        Expect(Id3("TXXX", [3,.."artist"u8,0,.."{}"u8]), ".mp3", null);
        Expect(Id3("APIC", tag), ".mp3", null);
        Expect(song[..^1], ".mp3", null);
        static byte[] Page(byte number, byte flags, byte[] payload) =>
            [.."OggS"u8,0,flags,..new byte[12],number,0,0,0,..new byte[4],1,(byte)payload.Length,..payload];
        byte[] header = Page(0,2,[.."OpusHead"u8,..new byte[11]]);
        Expect([..header,..Page(1,0,[.."OpusTags"u8,..comments])], ".ogg", "prompt", json);
        var large = new string('x', 300);
        byte[] body = [.."OpusTags"u8,..Comments(Encoding.UTF8.GetBytes("description="+large))];
        Expect([..header,..Page(1,0,body[..255]),..Page(2,1,body[255..])], ".opus", "description", large);
        Expect([..header,..Page(1,0,body[..255]),..Page(3,1,body[255..])], ".ogg", null);
    }
}
