using System.Text.Json;

namespace RI.DesktopHost;

// Pure legacy release-note parser. It never grants installation permission.
internal static class ReleaseChecks
{
    internal sealed record Result(string State,string? Version=null,string? Notes=null,DateTimeOffset? Published=null);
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