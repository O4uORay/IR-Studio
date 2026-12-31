using System.Buffers.Binary;
using System.IO;
using System.Text;

namespace RI.Infrastructure.Imaging;

// A bounded tag walker. Seek past image/audio samples, video frames, cover
// art and attachments. Unknown boxes are never treated as JSON.
internal sealed class ComfyContainerTags(Stream input, Action<string, string> accept)
{
    private int remainingHeaders = 4096, remainingBytes = 4 * 1024 * 1024;
    private readonly byte[] header = new byte[8];
    private readonly record struct Box(uint Id, long Start, long End)
    {
        internal string Code => new string([(char)(Id >> 24), (char)((Id >> 16) & 255),
            (char)((Id >> 8) & 255), (char)(Id & 255)]);
    }

    internal static void Read(Stream input, string extension, Action<string,string> accept)
    {
        var reader = new ComfyContainerTags(input, accept);
        switch (extension)
        {
            case ".mov": case ".mp4": case ".m4a": reader.Movie(input.Length, 0); break;
            case ".avi": case ".wav": reader.Riff(); break;
            case ".mkv": case ".webm": reader.Matroska(input.Length, 0); break;
        }
    }

    private string Text(long end)
    {
        long size = end - input.Position;
        if (size <= 0 || size > remainingBytes || size > 2 * 1024 * 1024) return "";
        var bytes = new byte[(int)size];
        input.ReadExactly(bytes);
        remainingBytes -= bytes.Length;
        return Encoding.UTF8.GetString(bytes).TrimEnd('\0');
    }

    private IEnumerable<Box> Boxes(long end, bool riff = false)
    {
        while (end - input.Position >= 8 && --remainingHeaders >= 0)
        {
            long start = input.Position;
            input.ReadExactly(header);
            uint id = BinaryPrimitives.ReadUInt32BigEndian(header.AsSpan(riff ? 0 : 4));
            long size = riff ? 8L + BinaryPrimitives.ReadUInt32LittleEndian(header.AsSpan(4))
                             : BinaryPrimitives.ReadUInt32BigEndian(header);
            if (!riff && size == 1)
            {
                if (end - input.Position < 8) yield break;
                input.ReadExactly(header);
                size = BinaryPrimitives.ReadInt64BigEndian(header);
            }
            else if (!riff && size == 0) size = end - start;
            if (size < input.Position - start || size > end - start) yield break;
            long next = start + size;
            yield return new Box(id, input.Position, next);
            input.Position = next + (riff ? size & 1 : 0);
        }
    }

    private void Movie(long end, int depth)
    {
        if (depth > 5) return;
        foreach (var box in Boxes(end))
        {
            switch (box.Code)
            {
                case "moov": case "udta": Movie(box.End, depth+1); break;
                case "meta" when box.End - box.Start >= 4:
                    input.Position += 4;
                    Movie(box.End, depth+1);
                    break;
                case "keys" when box.End - box.Start >= 8:
                    input.Position += 8;
                    var index = 1u;
                    foreach (var key in Boxes(box.End))
                    {
                        if (key.End - key.Start <= 128) names[index] = Text(key.End);
                        index++;
                    }
                    break;
                case "ilst":
                    foreach (var tag in Boxes(box.End))
                    {
                        var name = tag.Code switch {
                            "©cmt" or "desc" or "ldes" => "comment",
                            "----" => "----",
                            _ => names.GetValueOrDefault(tag.Id)
                        };
                        if (name is null) continue;
                        foreach (var field in Boxes(tag.End))
                        {
                            if (field.Code=="name" && field.End-field.Start is >4 and <132)
                            {
                                input.Position+=4;
                                name=Text(field.End);
                            }
                            if (field.Code!="data" || field.End-field.Start<8) continue;
                            input.Position+=8;
                            var key=name.ToLowerInvariant();
                            if(key is "prompt" or "workflow" or "comment" or "description" or "comfyui" or "com.apple.quicktime.comment")
                                accept(key,Text(field.End));
                        }
                    }
                    break;
            }
        }
    }
    private readonly Dictionary<uint,string> names = new();

    private void Riff()
    {
        foreach (var box in Boxes(input.Length,true))
        {
            if (box.Code!="RIFF" || box.End-box.Start<4) return;
            input.Position+=4;
            foreach(var chunk in Boxes(box.End,true))
            {
                if(chunk.Code=="LIST" && chunk.End-chunk.Start>=4)
                {
                    input.ReadExactly(header.AsSpan(0,4));
                    if(!header.AsSpan(0,4).SequenceEqual("INFO"u8)) continue;
                    foreach(var field in Boxes(chunk.End,true))
                        if(field.Code=="ICMT") accept("comment",Text(field.End));
                }
                else if(chunk.Code is "id3 " or "ID3 " && chunk.End-chunk.Start is >=10 and <=2097152)
                {
                    var n=(int)(chunk.End-chunk.Start);
                    if(n>remainingBytes) continue;
                    remainingBytes-=n;
                    var data=new byte[n];
                    input.ReadExactly(data);
                    using var tag = new MemoryStream(data,false);
                    ComfyAudioTags.Read(tag,".mp3",accept);
                }
            }
        }
    }

    private long Vint(long end, bool id)
    {
        if(input.Position>=end) throw new EndOfStreamException();
        int first=input.ReadByte(), bit=128, length=1;
        while(bit!=0 && (first & bit)==0){ bit>>=1; length++; }
        if(first<=0 || length>(id?4:8) || end-input.Position<length-1) throw new InvalidDataException();
        long value=id?first:first&(bit-1);
        for(int i=1;i<length;i++) value=value<<8 | (byte)input.ReadByte();
        return !id && value==(1L<<(7*length))-1 ? end-input.Position : value;
    }

    private void Matroska(long end, int depth)
    {
        if(depth>7) return;
        string? name=null, value=null;
        while(input.Position<end && --remainingHeaders>=0)
        {
            long id=Vint(end,true), size=Vint(end,false);
            if(size>end-input.Position) break;
            long next=input.Position+size;
            switch(id)
            {
                case 0x18538067: case 0x1254C367: case 0x7373: case 0x67C8:
                    Matroska(next,depth+1);
                    break;
                case 0x45A3 when size<=128: name=Text(next).ToLowerInvariant(); break;
                case 0x4487: value=Text(next); break;
            }
            input.Position=next;
        }
        if(value!=null && name is "prompt" or "workflow" or "comment" or "description" or "comfyui")
            accept(name,value);
    }
}
