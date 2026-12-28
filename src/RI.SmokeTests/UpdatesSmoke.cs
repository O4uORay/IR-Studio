using RI.DesktopHost;
internal static class UpdatesSmoke
{
    public static int Run() {
        const string remote="""{"tag_name":"v1.0.0","draft":false,"prerelease":false,"body":"Hello","published_at":"2026-12-01T00:00:00Z"}""";
        if(ReleaseChecks.Read(remote,"1.0.0-release01d.local").State!="update"||
           ReleaseChecks.Read(remote,"1.0.0").State!="current"||
           ReleaseChecks.Read(remote.Replace("1.0.0","1.0.1"),"1.0.0").State!="update"||
           ReleaseChecks.Read(remote.Replace("false","true"),"0.9.0").State!="unavailable"||
           ReleaseChecks.Read("invalid","1.0.0").State!="unavailable"||
           ReleaseChecks.Read(remote,"0.9.0").Notes!="Hello")return 1;
        foreach(var provider in new[]{"gmail","outlook"}) {
            var link=new Uri(ReleaseIdentity.Destination(provider)!);
            if(link.Scheme!="https" || link.Host!=(provider=="gmail"?"mail.google.com":"outlook.live.com") ||
                !link.Query.Contains("to=O4uO127%40gmail.com",StringComparison.Ordinal) ||
                !link.Query.Contains("IR%20Studio",StringComparison.Ordinal))return 1;
        }
        if(ReleaseIdentity.Destination("business")!=null || ReleaseIdentity.Destination("invalid")!=null)return 1;
        foreach(var (id,file) in new[]{("authors","AUTHORS.txt"),("privacy","PRIVACY.txt"),("notices","THIRD-PARTY-NOTICES.txt"),("components","WINDOWS-COMPONENTS.txt")})
            if(ReleaseIdentity.Destination(id)!=System.IO.Path.Combine(AppContext.BaseDirectory,"Licenses",file))return 1;
        Console.WriteLine("LICENSE_PATHS=PASS");
        Console.WriteLine("CONTACT_LINKS=PASS");
        Console.WriteLine("STABLE_UPDATES=PASS");
        return 0;
    }
}
