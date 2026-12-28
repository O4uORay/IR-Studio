using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Text.Json;

namespace RI.DesktopHost;

internal static class ReleaseChecks
{
    private static readonly HttpClient Http = new(new HttpClientHandler {
        AllowAutoRedirect=false, UseCookies=false, UseDefaultCredentials=false
    }) { Timeout=TimeSpan.FromSeconds(10), MaxResponseContentBufferSize=512*1024 };

    internal sealed record Result(string State,string? Version=null,string? Notes=null,DateTimeOffset? Published=null);
    internal static async Task<Result> Check()
    {
        try
        {
            using var request=new HttpRequestMessage(HttpMethod.Get,"https://api.github.com/repos/O4uORay/IR-Studio/releases/latest");
            request.Headers.UserAgent.ParseAdd("IR-Studio/1.0");
            request.Headers.Accept.ParseAdd("application/vnd.github+json");
            using var response=await Http.SendAsync(request).ConfigureAwait(false);
            if(response.StatusCode==HttpStatusCode.NotFound)return new("unavailable");
            if(response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests)return new("limited");
            if(!response.IsSuccessStatusCode)return new("offline");
            var current=typeof(ReleaseChecks).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
            return Read(await response.Content.ReadAsStringAsync().ConfigureAwait(false),current??"1.0.0");
        }
        catch(Exception e) when(e is HttpRequestException or OperationCanceledException or InvalidOperationException)
        {return new("offline");}
    }

    internal static Result Read(string json,string current)
    {
        try
        {
            using var document=JsonDocument.Parse(json);
            var item=document.RootElement;
            if(item.ValueKind!=JsonValueKind.Object||!item.TryGetProperty("draft",out var draft)||draft.ValueKind!=JsonValueKind.False||
                !item.TryGetProperty("prerelease",out var pre)||pre.ValueKind!=JsonValueKind.False||
                !item.TryGetProperty("tag_name",out var tag)||tag.ValueKind!=JsonValueKind.String)return new("unavailable");
            string value=tag.GetString()!;
            if(value.StartsWith('v')||value.StartsWith('V'))value=value[1..];
            if(!Version.TryParse(value,out var version)||version.Build<0||version.Revision>=0 ||
                !Version.TryParse(current.Split('-','+')[0],out var here))return new("unavailable");
            bool newer=version>here||version==here&&current.Contains('-');
            string? body=item.TryGetProperty("body",out var notes)&&notes.ValueKind==JsonValueKind.String?notes.GetString():null;
            DateTimeOffset? date=item.TryGetProperty("published_at",out var published)&&published.ValueKind==JsonValueKind.String&&
                published.TryGetDateTimeOffset(out var stamp)?stamp:null;
            return new(newer?"update":"current",version.ToString(),body?.Length>5000?body[..5000]+"…":body,date);
        }
        catch(JsonException){return new("unavailable");}
    }
}