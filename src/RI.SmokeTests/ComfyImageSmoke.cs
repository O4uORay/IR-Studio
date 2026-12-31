using System.Buffers.Binary;
using System.Text;
using RI.Infrastructure.Imaging;

internal static class ComfyImageSmoke
{
    internal static void Run()
    {
        const string graph = """{"1":{"class_type":"KSampler"}}""";
        const string flow = """{"nodes":[]}""";
        static byte[] Tiff(ushort tag, string value)
        {
            using var s = new MemoryStream();
            using var w = new BinaryWriter(s);
            w.Write("II"u8); w.Write((ushort)42); w.Write(8); w.Write((ushort)1);
            byte[] text = Encoding.UTF8.GetBytes(value+"\0");
            w.Write(tag); w.Write((ushort)2); w.Write(text.Length); w.Write(26); w.Write(0); w.Write(text);
            return s.ToArray();
        }
        static void Check(string ext, byte[] bytes, string? key, string? value)
        {
            using var input = new MemoryStream(bytes);
            var hits = new List<(string,string)>();
            ComfyImageTags.Read(input, ext, (k,v)=>hits.Add((k,v)));
            if (input.Position != 0 || (key == null ? hits.Count != 0 : hits.Count != 1 || hits[0] != (key,value)))
                throw new InvalidDataException("Image tag: "+ext);
        }
        byte[] payload = Tiff(0x010f, "workflow: " + flow);
        byte[] riff = [.. "RIFF"u8,0,0,0,0,.. "WEBPVP8 "u8,1,0,0,0,42,0,.. "EXIF"u8,
                       .. BitConverter.GetBytes(payload.Length),.. payload];
        if ((riff.Length & 1) != 0) riff = [..riff,0];
        BinaryPrimitives.WriteInt32LittleEndian(riff.AsSpan(4),riff.Length - 8);
        Check(".webp",riff,"workflow",flow);
        Check(".webp",riff[..^3],null,null);
        byte[] tag = Tiff(0x0110, "prompt:" + graph);
        byte[] jpeg = [255,216,255,225,0,(byte)(tag.Length+8),.. "Exif\0\0"u8,.. tag,255,217];
        Check(".jpg",jpeg,"prompt",graph);
        Check(".jpeg",jpeg[..^3],null,null);
        Check(".tiff",Tiff(0x010e,graph),"comment",graph);
        Check(".tif",Tiff(0x9286,"ASCII\0\0\0prompt:"+graph),"prompt",graph);
        Check(".tif",Tiff(0x010f,"Ordinary camera"),null,null);
        BinaryPrimitives.WriteUInt32LittleEndian(tag.AsSpan(18),uint.MaxValue);
        Check(".tiff",tag,null,null);
        Console.WriteLine("COMFY_IMAGE_QA=PASS");
    }
}
