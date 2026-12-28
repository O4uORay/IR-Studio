#nullable enable
using System;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;

namespace IR.Distribution
{
    // Shared by the .NET Framework installer and the self-contained desktop app.
    // The text comes from the executable. No editable sidecar controls the prompt.
    internal static class WindowsComponentTerms
    {
        private static readonly string All = ReadTerms();
        internal static readonly string Revision = Digest(All);
        private static string ReadTerms()
        {
            using var input = typeof(WindowsComponentTerms).Assembly.GetManifestResourceStream("IR.WindowsComponents")
                ?? throw new InvalidDataException("Missing Windows component terms");
            using var reader = new StreamReader(input, new UTF8Encoding(false, true));
            var terms = reader.ReadToEnd().Replace("\r\n","\n").Trim();
            if (!terms.StartsWith("Windows 随附组件使用条件\n",StringComparison.Ordinal) ||
                !terms.Contains("\nWindows component terms\n")) throw new InvalidDataException("Incomplete component terms");
            return terms;
        }
        internal static string Display(bool english)
        {
            int split = All.IndexOf("\nWindows component terms\n",StringComparison.Ordinal);
            var part = english ? All.Substring(split+1) : All.Substring(0,split);
            return part.Substring(part.IndexOf('\n')+1).Trim();
        }
        internal static string Digest(string text)
        {
            using var sha = SHA256.Create();
            return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(text))).Replace("-", "");
        }
        // A shared PC or a copied profile must never inherit someone else's agreement.
        internal static string Receipt(string data, string home)
        {
            using var account = WindowsIdentity.GetCurrent();
            string id = account.User?.Value ?? throw new InvalidOperationException("Missing account");
            var copy = Path.GetFullPath(home).TrimEnd('\\','/').ToUpperInvariant();
            return Path.Combine(data,".ir-component-terms-"+Digest(copy+"\n"+id).Substring(0,32)+".txt");
        }
        private static bool Plain(string path)
        {
            var f=new FileInfo(path);
            return f.Exists && (f.Attributes & FileAttributes.ReparsePoint)==0 && f.Length<=256;
        }
        internal static bool Accepted(string path)
        {
            try {
                if (!Plain(path)) return false;
                var lines=File.ReadAllLines(path);
                return lines.Length==5 && lines[0]=="IR_WINDOWS_COMPONENT_TERMS_V1" && lines[1]==Revision && lines[4]==Digest(Path.GetFileName(path)) &&
                    (lines[2]=="setup" || lines[2]=="startup") &&
                    DateTimeOffset.TryParseExact(lines[3],"O",CultureInfo.InvariantCulture,DateTimeStyles.None,out var stamp) &&
                    stamp.Offset==TimeSpan.Zero;
            } catch (Exception e) when(e is IOException || e is UnauthorizedAccessException) { return false; }
        }
        internal static bool Remember(string path,bool setup)
        {
            // Never follow a link or truncate a pre-existing file on an untrusted drive.
            string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
            try {
                using (var file = new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                using (var w = new StreamWriter(file,new UTF8Encoding(false))) {
                    w.WriteLine("IR_WINDOWS_COMPONENT_TERMS_V1");
                    w.WriteLine(Revision);
                    w.WriteLine(setup?"setup":"startup");
                    w.WriteLine(DateTimeOffset.UtcNow.ToString("O",CultureInfo.InvariantCulture));
                    w.WriteLine(Digest(Path.GetFileName(path)));
                }
                if (!File.Exists(path)) File.Move(temp,path);
                else {
                    if (!Plain(path)) return false;
                    File.Replace(temp,path,null);
                }
                return Accepted(path);
            } catch(Exception e) when(e is IOException || e is UnauthorizedAccessException || e is NotSupportedException) {
                return false;
            } finally {
                try { File.Delete(temp); } catch(IOException) {} catch(UnauthorizedAccessException) {}
            }
        }
    }
}
