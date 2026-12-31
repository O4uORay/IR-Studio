using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using RI.DesktopHost;

internal sealed class LocalUpdateFeed:HttpMessageHandler
{
    // No listener or DNS. This transport only handles the two fixed fixture requests.
    internal readonly UpdateTrust Trust;
    internal readonly byte[] Envelope;
    internal readonly UpdateManifest Release;
    internal byte[] Payload;
    internal bool Pause,CorruptSignature,WrongRange;
    internal readonly List<long> Requests=[];
    internal LocalUpdateFeed(byte[] payload,string channel="preview",string version="1.2.1")
    {
        Payload=payload;
        using var key=ECDsa.Create(ECCurve.NamedCurves.nistP256);
        Trust=new(channel,"https://updates.invalid/check.json",Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()));
        Release=new(1,channel,version,DateTimeOffset.UtcNow.AddHours(-1),new(){
            ["zh"]="改进照片墙和瀑布流衔接，修复大目录导入时的等待。升级保留个人设置、笔记与原始素材。",
            ["en"]="Smoother transitions from the photo wall. Start a large folder import immediately. Keep your settings, notes and original files.",
            ["zh-Hant"]="改善相片牆與瀑布流的切換，大型資料夾可立即匯入。升級時保留偏好設定、筆記與原始素材。",
            ["ja"]="写真ウォールから一覧への切り替えを改善しました。大きなフォルダーもすぐに取り込めます。設定、ノート、元のファイルは保持されます。"
        },"IR-Studio-Setup-"+version+"-x64.exe",payload.Length,Convert.ToHexString(SHA256.HashData(payload)));
        Envelope=Sign(Release,key);
    }
    internal static byte[] Sign(UpdateManifest m,ECDsa key)
    {
        var payload=JsonSerializer.SerializeToUtf8Bytes(m,UpdateManifest.Json);
        return JsonSerializer.SerializeToUtf8Bytes(new{payload,signature=key.SignData(payload,HashAlgorithmName.SHA256)});
    }
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
    {
        if(request.RequestUri==new Uri(Trust.Manifest)){
            var bytes=Envelope.ToArray();
            if(CorruptSignature)bytes[^8]=bytes[^8]==65?(byte)66:(byte)65;
            return new(HttpStatusCode.OK){Content=new ByteArrayContent(bytes)};
        }
        if(request.RequestUri!=new Uri(new Uri(Trust.Manifest),Release.File))throw new InvalidOperationException("unexpected request");
        int offset=checked((int)(request.Headers.Range?.Ranges.Single().From??0));
        Requests.Add(offset);
        if(Pause)await Task.Delay(Timeout.Infinite,ct);
        var content=new ByteArrayContent(Payload,offset,Payload.Length-offset);
        if(offset>0)content.Headers.ContentRange=new ContentRangeHeaderValue(WrongRange?0:offset,Payload.Length-1,Payload.Length);
        return new(offset>0?HttpStatusCode.PartialContent:HttpStatusCode.OK){Content=content};
    }
}
