using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using static RI.DesktopHost.PortableArchive;

namespace RI.DesktopHost;

public sealed partial class DesktopBridge
{
    private sealed partial class PortablePlan
    {
        private static int NumberField(JsonObject obj,string name)=>obj[name]?.GetValue<int>()??throw Bad(global::IRSnap.InterfaceLanguage.Text("缺少 ", "Missing ")+name);
        private static double Real(JsonNode? n)
        {
            if(n==null||!n.AsValue().TryGetValue<double>(out var v)||!double.IsFinite(v)||Math.Abs(v)>1000000)
                throw Bad(global::IRSnap.InterfaceLanguage.Text("绘画坐标无效", "Invalid drawing coordinates"));
            return v;
        }

        private void Art(JsonObject book)
        {
            if(Str(book,"kind")!="sketchbook"||ListOf(book,"blocks").Count!=0)throw Bad(global::IRSnap.InterfaceLanguage.Text("画册结构不符", "Invalid sketchbook structure"));
            var pages=ListOf(book,"sketchPages");
            if(pages.Count is <1 or >1000)throw Bad(global::IRSnap.InterfaceLanguage.Text("请选择 1–1000 页", "Choose 1–1,000 pages"));
            var original=Str(book,"id");
            var id=_save?original:Uid();
            book["id"]=id;
            var cover=(string?)book["coverPageId"];
            var seen=new HashSet<string>();
            for(var i=0;i<pages.Count;i++)
            {
                var meta=Obj(pages[i]);
                var pid=Str(meta,"id");
                if(!seen.Add(pid))throw Bad(global::IRSnap.InterfaceLanguage.Text("画页标识重复", "Duplicate page ID"));
                foreach(var key in meta.Select(pair=>pair.Key).ToArray())
                    if(key is not ("id" or "width" or "height" or "name" or "ppi" or "paper" or "preview" or "updated" or "strokeCount"))
                        meta.Remove(key);
                var w=NumberField(meta,"width");var h=NumberField(meta,"height");
                if(w is <16 or >8192||h is <16 or >8192||(long)w*h>12582912)throw Bad(global::IRSnap.InterfaceLanguage.Text("画布尺寸超限", "Canvas dimensions exceed limits"));
                if(meta["preview"]!=null&&!(new[]{"data:image/png;base64,","data:image/jpeg;base64,","data:image/webp;base64,"})
                    .Any(prefix=>Str(meta,"preview").StartsWith(prefix,StringComparison.Ordinal)))
                    meta.Remove("preview");
                var entry=$"pages/{i:D4}.json";
                JsonObject page;
                if(_save)
                {
                    var content=SketchbookStorage.LoadPage(original,pid);
                    if(content is null&&((int?)meta["strokeCount"]>0||meta["preview"]!=null))throw Bad(global::IRSnap.InterfaceLanguage.Text($"找不到第 {i+1} 页的内容", $"Missing content on page {i+1}"));
                    page=content is JsonElement el?Parse(JsonSerializer.SerializeToUtf8Bytes(el)):new JsonObject{
                        ["version"]=1,["width"]=w,["height"]=h,["pageId"]=pid,["updated"]=meta["updated"]?.DeepClone(),["strokes"]=new JsonArray()};
                }
                else page=Parse(_archive.Read(entry));
                if(Str(page,"pageId")!=pid||NumberField(page,"width")!=w||NumberField(page,"height")!=h||
                   NumberField(page,"version") is <1 or >3)throw Bad(global::IRSnap.InterfaceLanguage.Text($"第 {i+1} 页元数据不匹配", $"Metadata mismatch on page {i+1}"));
                ValidateStrokes(ListOf(page,"strokes"));
                if(page["stack"] is JsonObject stack)
                {
                    var layers=ListOf(stack,"layers");
                    if(layers.Count is <1 or >48)throw Bad(global::IRSnap.InterfaceLanguage.Text("画页图层数量无效", "Invalid layer count"));
                    CheckLayers(layers,stack,0);
                }
                else if(NumberField(page,"version")!=1)throw Bad(global::IRSnap.InterfaceLanguage.Text("缺少图层", "Missing layers"));
                ArtResources(page);
                if(!_save)
                {
                    var fresh=Uid();meta["id"]=fresh;page["pageId"]=fresh;
                    if(cover==pid)book["coverPageId"]=fresh;
                    var bytes=JsonSerializer.SerializeToUtf8Bytes(page);
                    if(bytes.Length>16*MiB)throw Bad(global::IRSnap.InterfaceLanguage.Text("画页超过 16 MiB", "Page exceeds 16 MiB"));
                    _writes.Add(Path.Combine(Root,"Sketchbooks",id,fresh+".json"),bytes);
                }
                else _archive.Add(entry,JsonSerializer.SerializeToUtf8Bytes(page));
            }
            if(cover!=null&&!seen.Contains(cover))throw Bad("封面页无效");
        }

        private void ValidateStrokes(JsonArray strokes)
        {
            foreach(var stroke in strokes.Select(Obj))
            {
                if(!_save)stroke["id"]=Uid();
                if(stroke["affine"] is JsonArray matrix){if(matrix.Count!=6)throw Bad(global::IRSnap.InterfaceLanguage.Text("画笔变换无效", "Invalid brush transform"));foreach(var v in matrix)Real(v);}
                if(stroke["size"]!=null)Real(stroke["size"]);
                if(stroke["color"]!=null)Str(stroke,"color");
                foreach(var p in ListOf(stroke,"points"))
                {
                    var pt=p?.AsArray()??throw Bad(global::IRSnap.InterfaceLanguage.Text("画笔点无效", "Invalid brush point"));
                    if(pt.Count!=3)throw Bad(global::IRSnap.InterfaceLanguage.Text("画笔点维度不符", "Invalid brush point dimensions"));
                    foreach(var x in pt)Real(x);
                }
                if(stroke["fill"] is JsonObject fill)
                {
                    var w=NumberField(fill,"w");var h=NumberField(fill,"h");
                    var runs=ListOf(fill,"runs");
                    if(w<1||h<1||(long)w*h>12582912||runs.Count%4!=0)throw Bad(global::IRSnap.InterfaceLanguage.Text("填充数据无效", "Invalid fill data"));
                    for(int k=0;k<runs.Count;k+=4)
                    {
                        int row=(int)runs[k]!,x=(int)runs[k+1]!,len=(int)runs[k+2]!,alpha=(int)runs[k+3]!;
                        if(row<0||row>=h||x<0||len<1||(long)x+len>w||alpha is <0 or >255)throw Bad(global::IRSnap.InterfaceLanguage.Text("填充像素越界", "Fill pixels out of bounds"));
                    }
                }
            }
        }

        private void CheckLayers(JsonArray layers,JsonObject? stack,int depth)
        {
            if(depth>12)throw Bad(global::IRSnap.InterfaceLanguage.Text("合并图层嵌套过深", "Merged layers nested too deeply"));
            var ids=new Dictionary<string,string>();
            var parents=new Dictionary<string,string>();
            var groups=new HashSet<string>();
            foreach(var layer in layers.Select(Obj))
            {
                var old=Str(layer,"id");
                Str(layer,"name");
                Real(layer["opacity"]);
                if(!ids.TryAdd(old,_save?old:Uid()))throw Bad(global::IRSnap.InterfaceLanguage.Text("图层标识重复", "Duplicate layer ID"));
                if((bool?)layer["group"]==true)groups.Add(old);
                if((string?)layer["parent"] is string parent)parents[old]=parent;
                ValidateStrokes(ListOf(layer,"strokes"));
                if(layer["parts"] is JsonArray parts)CheckLayers(parts,null,depth+1);
                if(layer["raster"] is JsonObject raster)
                {
                    if(!CreativeResources.ValidKey(Str(raster,"key")))throw Bad(global::IRSnap.InterfaceLanguage.Text("图片层引用无效", "Invalid image layer reference"));
                    if(raster["affine"] is JsonArray m){if(m.Count!=6)throw Bad(global::IRSnap.InterfaceLanguage.Text("图片变换无效", "Invalid image transform"));foreach(var v in m)Real(v);}
                }
            }
            foreach(var layer in layers.Select(Obj))
            {
                var old=Str(layer,"id");
                var cur=old;int count=0;
                while(parents.TryGetValue(cur,out var parent))
                {
                    if(!groups.Contains(parent)||++count>6||groups.Contains(old)&&count>=6)throw Bad("画册图层组结构无效");
                    cur=parent;
                }
                if(!_save)
                {
                    layer["id"]=ids[old];
                    if(parents.TryGetValue(old,out var p))layer["parent"]=ids[p];
                }
            }
            if(stack==null)return;
            if(!ids.TryGetValue(Str(stack,"active"),out var active))throw Bad(global::IRSnap.InterfaceLanguage.Text("选中图层无效", "Invalid selected layer"));
            stack["active"]=active;
            if(stack["selection"] is JsonArray selection)
                for(var i=0;i<selection.Count;i++)selection[i]=ids.TryGetValue((string)selection[i]!,out var x)?x:throw Bad(global::IRSnap.InterfaceLanguage.Text("图层选择损坏", "Damaged layer selection"));
            var assets=Obj(stack["assets"]);
            foreach(var pair in assets)
                if(Convert.FromBase64String(Str(Obj(pair.Value),"mask")).Length==0)throw Bad(global::IRSnap.InterfaceLanguage.Text("笔刷蒙版为空", "Empty brush mask"));
        }

        private void ArtResources(JsonNode? node)
        {
            if(node is JsonArray list){foreach(var child in list)ArtResources(child);return;}
            if(node is not JsonObject obj)return;
            foreach(var (field,value) in obj)
            {
                if(value is JsonObject or JsonArray){ArtResources(value);continue;}
                if(value is not JsonValue scalar||!scalar.TryGetValue<string>(out var key))continue;
                if(field is "filePath" or "sourcePath" or "url" or "path" or "thumbUrl")throw Bad(global::IRSnap.InterfaceLanguage.Text("画页含外部路径，请先嵌入图片", "Embed externally linked images first."));
                var lut=field=="lutId"&&key.Length>0;
                if(!lut&&field is not ("imageKey" or "baseKey")&&
                   !(field=="key"&&obj["mask"]==null&&CreativeResources.ValidKey(key)))continue;
                if(!CreativeResources.ValidKey(key))throw Bad(global::IRSnap.InterfaceLanguage.Text("画页资源标识无效", "Invalid page resource ID"));
                var asset="assets/"+key+(lut?".cube":".png");
                if(_local.ContainsKey(asset))continue;
                var file=lut?ImageEditorStorage.LutPath(key,false):Path.Combine(Root,"CreativeImages",key+".png");
                var data=_save?Local(lut?file:CreativeResources.Locate(key),lut?8*MiB:64*MiB):_archive.Read(asset);
                if(Hash(data)!=key)throw Bad(global::IRSnap.InterfaceLanguage.Text("图层资源校验失败", "Layer resource verification failed"));
                if(lut)
                {
                    var text=Encoding.UTF8.GetString(data);
                    if(!text.Contains("LUT_1D_SIZE")&&!text.Contains("LUT_3D_SIZE"))throw Bad("调色表无效");
                }
                else
                {
                    using var codec=SkiaSharp.SKCodec.Create(new MemoryStream(data,false));
                    if(codec==null||codec.EncodedFormat!=SkiaSharp.SKEncodedImageFormat.Png||
                       codec.Info.Width is <1 or >8192||codec.Info.Height is <1 or >8192||
                       (long)codec.Info.Width*codec.Info.Height>32*MiB)throw Bad(global::IRSnap.InterfaceLanguage.Text("画册图层 PNG 无效", "Invalid sketchbook PNG"));
                }
                if(_save)_archive.Add(asset,data);
                else _writes.Add(file,data);
                _local.Add(asset,file);
            }
        }
    }
}
