using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using RI.Infrastructure.Data;

namespace RI.DesktopHost;

// Opt-in transcript only. Never resurrect executable drafts, grants or model context.
internal static class IrChatHistory
{
    private static readonly string FilePath = Path.Combine(DatabaseFactory.DataDirectory, "assistant-history-v1.bin");
    private static readonly byte[] Context = "ir-studio/history/v1"u8.ToArray();
    private static readonly object Gate=new();
    internal static void Clear()
    {
        lock(Gate)File.Delete(FilePath);
    }
    internal static void Write(JsonElement messages)
    {
        if(messages.GetArrayLength()==0){Clear();return;}
        if(messages.GetArrayLength()>80)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("聊天记录过长", "Chat history too long"));
        var list=messages.EnumerateArray().Select(message=>{
            var role=message.GetProperty("role").GetString();
            var content=message.GetProperty("content").GetString();
            if(role is not ("user" or "assistant") || content is null || content.Length>65536)
                throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("无法保存对话", "Cannot save chat"));
            return new {role,content};
        }).ToArray();
        var clear=JsonSerializer.SerializeToUtf8Bytes(list);
        try{
            if(clear.Length>2*1024*1024)throw new IrToolException(global::IRSnap.InterfaceLanguage.Text("聊天记录过长", "Chat history too long"));
            var bytes=ProtectedData.Protect(clear,Context,DataProtectionScope.CurrentUser);
            lock(Gate){
                var temp=FilePath+"."+Guid.NewGuid().ToString("N")+".tmp";
                try{
                    File.WriteAllBytes(temp,bytes);
                    File.Move(temp,FilePath,true);
                }finally{if(File.Exists(temp))File.Delete(temp);}
            }
        }finally{CryptographicOperations.ZeroMemory(clear);}
    }
    internal static object Read()
    {
        lock(Gate){
            var f=new FileInfo(FilePath);
            if(!f.Exists||f.Length>3*1024*1024||f.Attributes.HasFlag(FileAttributes.ReparsePoint))return Array.Empty<string>();
            var bytes=ProtectedData.Unprotect(File.ReadAllBytes(FilePath),Context,DataProtectionScope.CurrentUser);
            try{return JsonSerializer.Deserialize<JsonElement>(bytes);}
            finally{CryptographicOperations.ZeroMemory(bytes);}
        }
    }
}
