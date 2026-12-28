using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Builder.Extensions;
using RI.Infrastructure.Data;

namespace RI.Infrastructure.Sharing;

/// <summary>鏈満/灞€鍩熺綉鍙帶鍒嗕韩鏈嶅姟銆傞粯璁ゅ叧闂€佷粎鍥炵幆缁戝畾銆佷护鐗岃闂€佺粷涓嶈緭鍑虹粷瀵硅矾寰勩€?/summary>
public sealed class ShareServer : IAsyncDisposable
{
    public static ShareServer Shared { get; } = new();
    private WebApplication? _app;
    private string? _token;
    public bool IsRunning => _app is not null;
    public string? Url { get; private set; }
    public string? LanUrl { get; private set; }
    public string? PublicPromptsUrl { get; private set; }
    public string? Token => _token;
    public bool ShareAll { get; private set; }
    public bool AllowPromptCopy { get; private set; }
    public bool AllowWorkflowDownload { get; private set; }
    public bool AllowMediaDownload { get; private set; }
    public bool AllowModelDownload { get; private set; }

    public async Task StartAsync(int port = 8765, bool lan = false, bool shareAll = false, bool allowPromptCopy = true, bool allowWorkflowDownload = true, bool allowMediaDownload = false, bool allowModelDownload = false)
    {
        if (IsRunning) return;
        ShareAll = shareAll; AllowPromptCopy = allowPromptCopy; AllowWorkflowDownload = allowWorkflowDownload; AllowMediaDownload = allowMediaDownload; AllowModelDownload = allowModelDownload;
        _token = CreateToken();
        using (var c = DatabaseFactory.Open()) using (var cmd = c.CreateCommand()) { cmd.CommandText = "INSERT OR REPLACE INTO share_tokens(token,name,enabled,created_at) VALUES($t,'IR Studio',1,$n)"; cmd.Parameters.AddWithValue("$t", _token); cmd.Parameters.AddWithValue("$n", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()); cmd.ExecuteNonQuery(); }
        var host = lan ? "0.0.0.0" : "127.0.0.1";
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { ApplicationName = typeof(ShareServer).Assembly.GetName().Name });
        builder.WebHost.UseKestrel().UseUrls($"http://{host}:{port}");
        var app = builder.Build();
        app.MapGet("/", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Content(RenderHome(request), "text/html; charset=utf-8"));
        app.MapGet("/api/resources", (HttpRequest request) => { if (!Authorized(request)) return Results.Unauthorized(); return Results.Json(ListResources(request.Query["kind"].FirstOrDefault())); });
        app.MapGet("/api/prompts", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Json(ListPrompts()));
        app.MapGet("/api/public/prompts", () => Results.Json(ListPublicPrompts()));
        app.MapGet("/prompts", () => Results.Content(RenderPublicPrompts(), "text/html; charset=utf-8"));
        app.MapGet("/prompt-image/{id:long}", (long id) => { var path = FindPublicPromptImage(id); return path is null ? Results.NotFound() : Results.File(path, GetContentType(path)); });
        app.MapGet("/api/workflows", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Json(ListWorkflows()));
        app.MapGet("/api/models", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Json(ListModels()));
        app.MapGet("/api/tags", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Json(ListTags()));
        app.MapGet("/api/characters", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Json(ListPrivateNames("characters")));
        app.MapGet("/api/projects", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Json(ListPrivateNames("projects")));
        app.MapGet("/api/search", (HttpRequest request) => !Authorized(request) ? Results.Unauthorized() : Results.Json(Search(request.Query["q"].FirstOrDefault() ?? "")));
        app.MapGet("/media/{id:long}", (long id, HttpRequest request) => { if (!Authorized(request)) return Results.Unauthorized(); if (request.Query["download"] == "1" && !AllowMediaDownload) return Results.StatusCode(StatusCodes.Status403Forbidden); var path = FindPath(id); if (path is null || (!ShareAll && !IsShared(path))) return Results.NotFound(); var type = GetContentType(path); LogAccess(request, $"media/{id}"); return Results.File(path, type, enableRangeProcessing: true); });
        app.MapGet("/workflow/{id:long}", (long id, HttpRequest request) => { if (!Authorized(request)) return Results.Unauthorized(); if (!AllowWorkflowDownload) return Results.StatusCode(StatusCodes.Status403Forbidden); var json = FindWorkflowJson(id); return json is null ? Results.NotFound() : Results.Text(json, "application/json", Encoding.UTF8); });
        app.MapGet("/model/{id:long}", (long id, HttpRequest request) => { if (!Authorized(request)) return Results.Unauthorized(); if (!AllowModelDownload) return Results.StatusCode(StatusCodes.Status403Forbidden); var path = FindModelPath(id); return path is null || !File.Exists(path) ? Results.NotFound() : Results.File(path, "application/octet-stream", enableRangeProcessing: true); });
        await app.StartAsync(); _app = app; Url = $"http://127.0.0.1:{port}/?token={_token}"; LanUrl = lan ? $"http://{GetLanAddress()}:{port}/?token={_token}" : null; PublicPromptsUrl = lan ? $"http://{GetLanAddress()}:{port}/prompts" : $"http://127.0.0.1:{port}/prompts";
    }

    public async Task StopAsync()
    {
        if (_app is null) return;
        try { await _app.StopAsync(); await _app.DisposeAsync(); } finally { _app = null; Url = null; LanUrl = null; PublicPromptsUrl = null; }
    }
    public async ValueTask DisposeAsync() => await StopAsync();
    public int ShareFavorites()
    {
        if (string.IsNullOrWhiteSpace(_token)) return 0;
        using var c = DatabaseFactory.Open(); using var cmd = c.CreateCommand(); cmd.CommandText = "INSERT OR IGNORE INTO shared_resources(token_id,resource_path) SELECT id,path FROM images,share_tokens WHERE share_tokens.token=$t AND images.favorite=1 AND images.hidden=0"; cmd.Parameters.AddWithValue("$t", _token); return cmd.ExecuteNonQuery();
    }
    public void SetShareAll(bool enabled) => ShareAll = enabled;
    private bool Authorized(HttpRequest request) { var token = request.Query["token"].FirstOrDefault() ?? request.Headers.Authorization.ToString().Replace("Bearer ", "", StringComparison.OrdinalIgnoreCase); return !string.IsNullOrWhiteSpace(token) && token == _token; }
    private string RenderHome(HttpRequest request)
    {
        if (!Authorized(request)) return "<!doctype html><meta charset='utf-8'><title>IR Studio Share</title><h2>Access token required</h2>";
        var resources = ListResources();
        var sb = new StringBuilder("<!doctype html><meta charset='utf-8'><title>IR Studio Share</title><style>body{font:14px system-ui;margin:32px;background:#f6f7f9}main{max-width:1100px;margin:auto}.grid{display:grid;grid-template-columns:repeat(auto-fill,180px);gap:14px}.card{background:white;border-radius:10px;padding:8px}.card img{width:100%;height:150px;object-fit:contain;background:#eef0f3}.name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:6px}</style><main><h1>IR Studio Share</h1><p>Shared resources (paths are never exposed)</p><div class='grid'>");
        foreach (var r in resources) sb.Append($"<div class='card'><img src='/media/{r.Id}?token={WebUtility.UrlEncode(_token)}'><div class='name'>{WebUtility.HtmlEncode(r.Name)}</div></div>");
        sb.Append("</div><h2>Prompts</h2><p><a href='/api/prompts?token=" + WebUtility.UrlEncode(_token) + "'>Prompt JSON</a></p><h2>Workflows</h2><p><a href='/api/workflows?token=" + WebUtility.UrlEncode(_token) + "'>Workflow index</a></p><h2>Models</h2><p><a href='/api/models?token=" + WebUtility.UrlEncode(_token) + "'>Model index</a></p></main>");
        return sb.ToString();
    }    private IReadOnlyList<object> ListPrompts()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT p.id,p.title,p.prompt,p.negative_prompt,p.note,p.visibility,g.name,p.image_path FROM prompts p LEFT JOIN prompt_groups g ON g.id=p.group_id ORDER BY p.updated_at DESC LIMIT 500"; using var r=cmd.ExecuteReader(); var list=new List<object>(); while(r.Read()) list.Add(new { Id=r.GetInt64(0), Title=r.GetString(1), Prompt=AllowPromptCopy ? r.GetString(2) : "", NegativePrompt=AllowPromptCopy ? r.GetString(3) : "", Note=AllowPromptCopy ? r.GetString(4) : "", Visibility=r.GetString(5), Group=r.IsDBNull(6)?null:r.GetString(6), HasImage=!r.IsDBNull(7) }); return list;
    }
    private IReadOnlyList<PublicPromptItem> ListPublicPrompts()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT p.id,p.title,p.prompt,p.negative_prompt,p.note,g.name,p.image_path FROM prompts p LEFT JOIN prompt_groups g ON g.id=p.group_id WHERE p.visibility='public' ORDER BY p.updated_at DESC LIMIT 500"; using var r=cmd.ExecuteReader(); var list=new List<PublicPromptItem>(); while(r.Read()) list.Add(new PublicPromptItem(r.GetInt64(0),r.GetString(1),r.GetString(2),r.GetString(3),r.GetString(4),r.IsDBNull(5)?null:r.GetString(5),!r.IsDBNull(6)&&File.Exists(r.GetString(6)))); return list;
    }
    private string RenderPublicPrompts()
    {
        var items=ListPublicPrompts(); var sb=new StringBuilder("""
<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>IR Studio 提示词库</title>
<style>*{box-sizing:border-box}body{margin:0;background:#0f131a;color:#eef2f8;font:14px system-ui,-apple-system,'Segoe UI',sans-serif}.top{position:sticky;top:0;z-index:2;display:flex;gap:16px;align-items:center;padding:18px 28px;background:#121822eF;border-bottom:1px solid #242d3b;backdrop-filter:blur(16px)}h1{font-size:18px;margin:0}.count{color:#8491a5}.search{margin-left:auto;width:min(360px,40vw);padding:10px 14px;border:1px solid #2c3747;border-radius:10px;background:#0d1219;color:#fff}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px;padding:24px 28px}.card{overflow:hidden;border:1px solid #242d3b;border-radius:14px;background:#171e29;box-shadow:0 12px 30px #0003}.cover{width:100%;height:160px;object-fit:cover;background:linear-gradient(135deg,#223049,#17243a)}.body{padding:14px}.title{font-weight:700;font-size:15px;margin-bottom:8px}.prompt{color:#c7d0dd;line-height:1.6;height:68px;overflow:hidden;white-space:pre-wrap}.meta{display:flex;align-items:center;gap:8px;margin-top:12px}.tag{padding:4px 8px;border-radius:999px;background:#23314a;color:#8fc0ff;font-size:11px}.copy{margin-left:auto;border:0;border-radius:8px;padding:7px 11px;background:#3d83f7;color:white;cursor:pointer}.empty{padding:80px;text-align:center;color:#8491a5}</style>
<div class="top"><h1>IR Studio 提示词库</h1><span class="count">公开资料</span><input class="search" placeholder="搜索标题、提示词或分类" oninput="filterCards(this.value)"></div><main class="grid" id="grid">
""");
        foreach(var p in items){var title=WebUtility.HtmlEncode(p.Title);var prompt=WebUtility.HtmlEncode(p.Prompt);var group=WebUtility.HtmlEncode(p.Group??"未分类");var img=p.HasImage?$"<img class='cover' src='/prompt-image/{p.Id}' alt=''>":"<div class='cover'></div>";var js=WebUtility.HtmlEncode(p.Prompt.Replace("\\","\\\\").Replace("`","\\`").Replace("${","\\${"));sb.Append($"<article class='card' data-search='{title} {group} {prompt}'>{img}<div class='body'><div class='title'>{title}</div><div class='prompt'>{prompt}</div><div class='meta'><span class='tag'>{group}</span><button class='copy' onclick=\"navigator.clipboard.writeText(`{js}`)\">复制</button></div></div></article>");}
        if(items.Count==0)sb.Append("<div class='empty'>还没有公开提示词</div>");sb.Append("</main><script>function filterCards(q){q=q.toLowerCase();document.querySelectorAll('.card').forEach(x=>x.style.display=x.dataset.search.toLowerCase().includes(q)?'block':'none')}</script></html>");return sb.ToString();
    }
    private IReadOnlyList<object> ListWorkflows()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT id,name,updated_at FROM workflows ORDER BY updated_at DESC LIMIT 500"; using var r=cmd.ExecuteReader(); var list=new List<object>(); while(r.Read()) list.Add(new { Id=r.GetInt64(0), Name=r.GetString(1), UpdatedAt=r.GetInt64(2) }); return list;
    }
    private IReadOnlyList<object> ListModels()
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); cmd.CommandText="SELECT id,name,kind,category,size_bytes FROM model_assets ORDER BY name COLLATE NOCASE LIMIT 500"; using var r=cmd.ExecuteReader(); var list=new List<object>(); while(r.Read()) list.Add(new { Id=r.GetInt64(0), Name=r.GetString(1), Kind=r.GetString(2), Category=r.IsDBNull(3)?null:r.GetString(3), Size=r.GetInt64(4) }); return list;
    }
    private IReadOnlyList<SharedItem> ListResources(string? kind = null)
    {
        using var c=DatabaseFactory.Open(); using var cmd=c.CreateCommand(); var extFilter = kind?.ToLowerInvariant() switch { "video" => "AND lower(i.ext) IN ('.mp4','.mov','.webm','.mkv','.avi')", "audio" => "AND lower(i.ext) IN ('.mp3','.wav','.flac','.m4a','.ogg')", "image" => "AND lower(i.ext) IN ('.png','.jpg','.jpeg','.webp','.gif','.bmp','.tif','.tiff')", _ => "" }; cmd.CommandText=ShareAll ? $"SELECT id,file_name,path FROM images i WHERE hidden=0 {extFilter} ORDER BY indexed_at DESC LIMIT 500" : $"SELECT i.id,i.file_name,i.path FROM images i JOIN shared_resources s ON s.resource_path=i.path WHERE i.hidden=0 {extFilter} LIMIT 500"; using var r=cmd.ExecuteReader(); var list=new List<SharedItem>(); while(r.Read()) list.Add(new SharedItem(r.GetInt64(0),r.GetString(1),r.GetString(2))); return list;
    }
    private string? FindWorkflowJson(long id){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="SELECT json FROM workflows WHERE id=$i";cmd.Parameters.AddWithValue("$i",id);return cmd.ExecuteScalar() as string;}
    private string? FindModelPath(long id){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="SELECT path FROM model_assets WHERE id=$i";cmd.Parameters.AddWithValue("$i",id);return cmd.ExecuteScalar() as string;}
    private string? FindPublicPromptImage(long id){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="SELECT image_path FROM prompts WHERE id=$i AND visibility='public'";cmd.Parameters.AddWithValue("$i",id);var p=cmd.ExecuteScalar() as string;return !string.IsNullOrWhiteSpace(p)&&File.Exists(p)?p:null;}
    private IReadOnlyList<object> ListTags(){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="SELECT name FROM tags ORDER BY name COLLATE NOCASE LIMIT 1000";using var r=cmd.ExecuteReader();var list=new List<object>();while(r.Read())list.Add(new {Name=r.GetString(0)});return list;}
    private IReadOnlyList<object> ListPrivateNames(string table){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText=$"SELECT id,name,visibility FROM {table} ORDER BY name COLLATE NOCASE LIMIT 500";using var r=cmd.ExecuteReader();var list=new List<object>();while(r.Read())list.Add(new {Id=r.GetInt64(0),Name=r.GetString(1),Visibility=r.GetString(2)});return list;}
    private IReadOnlyList<object> Search(string q){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="SELECT id,file_name FROM images WHERE hidden=0 AND file_name LIKE $q ORDER BY indexed_at DESC LIMIT 200";cmd.Parameters.AddWithValue("$q", "%"+q+"%");using var r=cmd.ExecuteReader();var list=new List<object>();while(r.Read())list.Add(new {Id=r.GetInt64(0),Name=r.GetString(1)});return list;}    private string? FindPath(long id){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="SELECT path FROM images WHERE id=$i AND hidden=0";cmd.Parameters.AddWithValue("$i",id);return cmd.ExecuteScalar() as string;}
    private bool IsShared(string path){using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="SELECT 1 FROM shared_resources WHERE resource_path=$p LIMIT 1";cmd.Parameters.AddWithValue("$p",path);return cmd.ExecuteScalar() is not null;}
    private void LogAccess(HttpRequest req,string path){try{using var c=DatabaseFactory.Open();using var cmd=c.CreateCommand();cmd.CommandText="INSERT INTO access_logs(path,remote,accessed_at) VALUES($p,$r,$t)";cmd.Parameters.AddWithValue("$p",path);cmd.Parameters.AddWithValue("$r",req.HttpContext.Connection.RemoteIpAddress?.ToString()??"");cmd.Parameters.AddWithValue("$t",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());cmd.ExecuteNonQuery();}catch{}}
    private static string GetLanAddress(){try{return Dns.GetHostEntry(Dns.GetHostName()).AddressList.FirstOrDefault(a=>a.AddressFamily==AddressFamily.InterNetwork&&!IPAddress.IsLoopback(a))?.ToString()??"127.0.0.1";}catch{return "127.0.0.1";}}
    private static string CreateToken(){Span<byte> b=stackalloc byte[24];RandomNumberGenerator.Fill(b);return Convert.ToHexString(b).ToLowerInvariant();}
    private static string GetContentType(string p)=>Path.GetExtension(p).ToLowerInvariant() switch { ".jpg" or ".jpeg"=>"image/jpeg", ".png"=>"image/png", ".webp"=>"image/webp", ".gif"=>"image/gif", _=>"application/octet-stream" };
    private sealed record SharedItem(long Id,string Name,string Path);
    private sealed record PublicPromptItem(long Id,string Title,string Prompt,string NegativePrompt,string Note,string? Group,bool HasImage);
}
