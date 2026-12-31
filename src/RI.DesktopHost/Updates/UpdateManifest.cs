using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace RI.DesktopHost;

// The installation decides the channel and verification key. A server, the
// WebView and the downloaded document may not replace them.
internal sealed record UpdateTrust(string Channel, string Manifest, string PublicKey)
{
    internal static string BuildChannel=>PreviewChannelGuard.IsPreviewChannelBuild?"preview":"stable";
    internal static string Current=>typeof(UpdateTrust).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!
        .InformationalVersion.Split('+','-')[0];
    internal static UpdateTrust? Embedded()
    {
        using var source=typeof(UpdateTrust).Assembly.GetManifestResourceStream("IR.UpdateTrust");
        if(source==null)return null;
        var config=JsonSerializer.Deserialize<UpdateTrust>(source,UpdateManifest.Json)??throw new InvalidDataException();
        if(config.Channel!=BuildChannel||!Uri.TryCreate(config.Manifest,UriKind.Absolute,out var uri)||
            !IsSecure(uri)||config.Channel!="stable"||string.IsNullOrEmpty(config.PublicKey))
            throw new InvalidDataException();
        return config;
    }
    static bool IsSecure(Uri uri)=>uri.Scheme=="https" && uri.IsDefaultPort && !uri.IsLoopback &&
        !uri.IsUnc && uri.UserInfo.Length==0 && uri.Fragment.Length==0 && uri.Query.Length==0;
}

internal sealed record ReleaseCard(string State,string Channel,string? Version=null,DateTimeOffset? Published=null,
    Dictionary<string,string>? LocalizedNotes=null,long? Bytes=null,string? Sha256=null,bool Verified=false,bool CanInstall=false);

internal sealed record UpdateManifest(int Schema,string Channel,string Version,DateTimeOffset Published,
    Dictionary<string,string> Notes,string File,long Bytes,string Sha256)
{
    internal static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web){
        PropertyNameCaseInsensitive=false, UnmappedMemberHandling=JsonUnmappedMemberHandling.Disallow,
        AllowDuplicateProperties=false, NumberHandling=JsonNumberHandling.Strict,MaxDepth=6
    };
    private sealed record Envelope(string Payload,string Signature);
    internal static System.Version ParseVersion(string? value)
    {
        if(value==null||!System.Version.TryParse(value,out var v)||v.Build<0||v.Revision!=-1||v.ToString()!=value)
            throw new InvalidDataException();
        return v;
    }
    internal static UpdateManifest Authenticate(ReadOnlySpan<byte> data,UpdateTrust trust)
    {
        if(data.Length is 0 or >65536)throw new InvalidDataException();
        var signed=JsonSerializer.Deserialize<Envelope>(data,Json)??throw new InvalidDataException();
        if(string.IsNullOrEmpty(signed.Payload)||string.IsNullOrEmpty(signed.Signature))throw new InvalidDataException();
        var bytes=Convert.FromBase64String(signed.Payload);
        using var signer=ECDsa.Create();
        var key=Convert.FromBase64String(trust.PublicKey);
        signer.ImportSubjectPublicKeyInfo(key,out var read);
        if(read!=key.Length||signer.KeySize!=256||!signer.VerifyData(bytes,Convert.FromBase64String(signed.Signature),
           HashAlgorithmName.SHA256,DSASignatureFormat.IeeeP1363FixedFieldConcatenation))
            throw new InvalidDataException();
        var m=JsonSerializer.Deserialize<UpdateManifest>(bytes,Json)??throw new InvalidDataException();
        ParseVersion(m.Version);
        if(m.Schema!=1||m.Channel!=trust.Channel||m.Channel is not ("preview" or "stable")||
           m.File!="IR-Studio-Setup-"+m.Version+"-x64.exe"||m.Bytes is <=0 or >1073741824||
           m.Published==default||m.Published>DateTimeOffset.UtcNow.AddMinutes(10)||
           m.Sha256 is not {Length:64}||!m.Sha256.All(Uri.IsHexDigit)||
           m.Notes==null||!m.Notes.ContainsKey("zh")||!m.Notes.ContainsKey("en")||
           m.Notes.Any(pair=>pair.Key is not ("zh" or "en" or "zh-Hant" or "ja")||
               string.IsNullOrWhiteSpace(pair.Value)||pair.Value.Length>4096))
            throw new InvalidDataException();
        return m with{Sha256=m.Sha256.ToUpperInvariant()};
    }
}
