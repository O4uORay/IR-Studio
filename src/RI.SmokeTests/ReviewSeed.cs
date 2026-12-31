using RI.Infrastructure.Data;
using RI.DesktopHost;
using SkiaSharp;

internal sealed partial class PhotoWallSmoke
{
    // A deterministic illustration with an asymmetric silhouette and gradients.
    // Exact groups copy a single encoded file. Visual groups use separate encodes.
    private static void ReviewArt(string path, int seed, int quality=94)
    {
        using var bitmap=new SKBitmap(1200,900);
        using var canvas=new SKCanvas(bitmap);
        var rng=new Random(881+seed);
        var hue=(seed*47+195)%360;
        using var ink=new SKPaint {IsAntialias=true};
        SKColor Color(int offset,int saturation,int value) => SKColor.FromHsv((hue+offset+360)%360,saturation,value);
        void Gradient(int start,int end,params SKColor[] colors)
        {
            using var shade=SKShader.CreateLinearGradient(new SKPoint(0,start),new SKPoint(0,end),
                colors,null,SKShaderTileMode.Clamp);
            ink.Shader=shade;
            canvas.DrawRect(0,start,1200,end-start,ink);
            ink.Shader=null;
        }
        var sun=seed==0?794:rng.Next(194,992);
        int water=520+seed%3*34;
        Gradient(0,water,Color(12,62,68),Color(-5,34,88),SKColor.Parse("#FFE6B5"),SKColor.Parse("#FFA373"));
        ink.Color=SKColor.Parse("#FFF3CA");
        canvas.DrawCircle(sun,water-192,104,ink);
        for(int i=0;i<69;i++){
            ink.Color=SKColors.White.WithAlpha((byte)rng.Next(12,60));
            canvas.DrawRoundRect(rng.Next(-50,1200),rng.Next(139,water-83),rng.Next(39,244),rng.Next(1,9),5,5,ink);
        }
        for(int k=0;k<5;k++){
            using var p=new SKPath();
            p.MoveTo(0,water);
            double phase=rng.NextDouble()*6;
            for(int x=0;x<=1200;x+=6){
                double dx=Math.Abs(x-sun)/800d;
                var y=water-45-(4-k)*18-dx*(4-k)*44+Math.Sin(x/80d+phase)*22+Math.Cos(x/170d+k)*22+rng.Next(-4,4);
                p.LineTo(x,(float)y);
            }
            p.LineTo(1200,water);p.Close();
            ink.Color=Color(13,31+k*10,74-k*10);
            canvas.DrawPath(p,ink);
        }
        Gradient(water,900,Color(-5,32,87),Color(-8,59,65),Color(6,78,34));
        for(int i=0;i<1290;i++){
            int y=rng.Next(water,900),x=rng.Next(-80,1200);
            var light=Math.Abs(x-sun)<rng.Next(40,210);
            ink.Color=(light?SKColor.Parse("#FFDB98"):SKColors.White).WithAlpha((byte)(light?rng.Next(80,212):rng.Next(15,65)));
            canvas.DrawRoundRect(x,y,rng.Next(2,59),rng.Next(1,4),2,2,ink);
        }
        float sail=seed==0?492:1200-sun;
        canvas.Save();canvas.Translate(sail,water+116);
        ink.Color=SKColor.Parse("#FFF0D9");
        using var sails=new SKPath();
        sails.MoveTo(0,-139);sails.LineTo(0,-8);sails.LineTo(-68,-10);sails.Close();
        sails.MoveTo(7,-108);sails.LineTo(52,-12);sails.LineTo(7,-9);sails.Close();
        canvas.DrawPath(sails,ink);
        ink.Color=Color(15,71,18);
        canvas.DrawRoundRect(-78,0,147,10,6,6,ink);canvas.Restore();
        for(int i=0;i<64;i++){
            int x=i<42?rng.Next(-40,338):rng.Next(986,1240);
            int h=(int)(Math.Pow(Math.Abs(x-600)/600d,3)*428)+rng.Next(0,113);
            ink.Color=Color(7,71,rng.Next(12,28));
            using var tree=new SKPath();
            tree.MoveTo(x,900-h);
            for(int side=-1;side<=1;side+=2){
                for(int j=1;j<=12;j++){
                    int y=900-h+h*j/12;
                    tree.LineTo(x+side*h*j/85,y);
                    tree.LineTo(x+side*h*j/168,y-4);
                }
                tree.LineTo(x,902);tree.LineTo(x,900-h);
            }
            canvas.DrawPath(tree,ink);
        }
        using var encoded=bitmap.Encode(quality==100?SKEncodedImageFormat.Png:SKEncodedImageFormat.Jpeg,quality);
        File.WriteAllBytes(path,encoded.ToArray());
    }

    private static void SeedReview(string root)
    {
        if(!App.TestRunUsesIsolatedData||DatabaseFactory.DataDirectory!=root)throw new InvalidOperationException("Review test needs isolated storage.");
        using var db=DatabaseFactory.Open();
        string[] names=["霞光湖畔","夜色渐深","远山来信","风过松林","星落原野","湖心小舟","山间薄暮","晨雾与海","远方灯塔"];
        for(int i=0;i<names.Length;i++){
            var dir=Directory.CreateDirectory(Path.Combine(root,"旅行画集",names[i])).FullName;
            var folder=new LibraryRepository().AddFolder(dir);
            var source=Path.Combine(dir,names[i]+".png");
            ReviewArt(source,i,100);
            for(int j=0;j<3;j++){
                var dest=j==0?source:Path.Combine(dir,names[i]+(j==1?" - 副本":" - 备份")+(i<6?".png":".jpg"));
                if(j!=0){
                    if(i<6)File.Copy(source,dest);else ReviewArt(dest,i,j==1?96:82);
                }
                var file=new FileInfo(dest);
                using var cmd=db.CreateCommand();
                cmd.CommandText="""
                    INSERT INTO images(path,file_name,ext,size_bytes,mtime,width,height,folder_id,status,indexed_at)
                    VALUES($p,$n,$e,$b,$t,1200,900,$f,0,$when);
                    INSERT INTO image_metadata(path,parsed_at,workflow_json)
                    VALUES($p,1,$meta);
                    """;
                cmd.Parameters.AddWithValue("$p",file.FullName);
                cmd.Parameters.AddWithValue("$n",file.Name);
                cmd.Parameters.AddWithValue("$e",file.Extension);
                cmd.Parameters.AddWithValue("$b",file.Length);
                cmd.Parameters.AddWithValue("$t",file.LastWriteTimeUtc.Ticks);
                cmd.Parameters.AddWithValue("$f",folder.Id);
                cmd.Parameters.AddWithValue("$when",DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                cmd.Parameters.AddWithValue("$meta",j==0?"{\"nodes\":[]}":"{}");
                cmd.ExecuteNonQuery();
            }
        }
    }
}
