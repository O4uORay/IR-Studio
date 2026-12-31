[CmdletBinding()]
param(
    [ValidateSet('Build','Test','Publish','Run')][string]$Task = 'Build',
    [string]$Inputs = $env:IRReleaseInputs,
    [string]$PackageFeed = $env:IRNugetFeed,
    [string]$Store = $env:IRPnpmStore,
    [switch]$Official,
    [switch]$Offline
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Get-Item -LiteralPath (Split-Path $PSScriptRoot)).FullName
$release=Join-Path $root 'release'
$web=Join-Path $root 'src/RI.Web'
function Assert-PlainPath([string]$Path){
    for($dir=Get-Item -LiteralPath $Path -Force; $null -ne $dir; $dir=$dir.Parent){
        if($dir.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Unexpected linked directory: $Path"}
    }
}
function Invoke-Tool([string]$Tool,[string[]]$Arguments){
    # Generated C# names can depend on both the checkout and the randomly
    # named scratch directory. Match the more specific path first. Preserve
    # custom compiler settings and avoid interpreting delimiters in paths.
    $map=($Tool -eq 'dotnet' -and !$env:PathMap -and $root -notmatch '[,=]')
    try{
        if($map){$env:PathMap="$work=/_/out,$root=/_/src"}
        & $Tool @Arguments
        if($LASTEXITCODE -ne 0){throw "$Tool failed ($LASTEXITCODE)"}
    }finally{
        if($map){$env:PathMap=$null}
    }
}
Assert-PlainPath $root
if($Task -eq 'Run'){
    Assert-PlainPath $release
    $id=[IO.File]::ReadAllText("$release/current.txt").Trim()
    if($id -cnotmatch '^local-[0-9a-f]{32}$'){throw 'Invalid preview reference'}
    $dir=Join-Path $release $id
    Assert-PlainPath $dir
    foreach($name in 'IR.exe','.ir-studio-preview-data'){
        $item=Get-Item -LiteralPath "$dir/$name" -Force
        if($item.PSIsContainer -or $item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Invalid preview file'}
    }
    Start-Process -FilePath "$dir/IR.exe" -WorkingDirectory $dir
    return
}
if(!$Inputs){$Inputs=Join-Path $root '.local/inputs'}
if(!(Test-Path -LiteralPath $Inputs -PathType Container)){throw 'Missing build inputs. See docs/BUILD.md. No download has been attempted.'}
$Inputs=(Get-Item -LiteralPath $Inputs).FullName
Assert-PlainPath $Inputs
$assets=Get-Content -Raw -LiteralPath "$root/eng/inputs.json"|ConvertFrom-Json -AsHashtable
foreach($relative in $assets.Keys){
    $file=[IO.Path]::GetFullPath((Join-Path $Inputs $relative))
    if(!$file.StartsWith($Inputs+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Invalid input path'}
    Assert-PlainPath (Split-Path $file)
    if((Get-Item -LiteralPath $file).Attributes -band [IO.FileAttributes]::ReparsePoint -or
        (Get-FileHash -LiteralPath $file).Hash -ne $assets[$relative]){throw "Unverified input: $relative"}
}
$env:IRReleaseInputs=$Inputs
$env:IRPlatformToolsPath=$null
$env:DOTNET_CLI_TELEMETRY_OPTOUT='1'
$env:DOTNET_CLI_USE_MSBUILD_SERVER='0'
$env:MSBUILDDISABLENODEREUSE='1'
$env:DOTNET_NOLOGO='1'
$env:CI='true'
$scratch=Join-Path $root '.tmp-test'
$null=[IO.Directory]::CreateDirectory($scratch)
Assert-PlainPath $scratch
$id=[guid]::NewGuid().ToString('N')
$work=Join-Path $scratch "build-$id"
New-Item -ItemType Directory -Path $work|Out-Null
$env:TEMP=$env:TMP=$work
$env:DOTNET_CLI_HOME=Join-Path $work 'dotnet'
$env:NUGET_PACKAGES=Join-Path $root '.nuget\packages'
$feed=@()
if($PackageFeed){$feed=@('--source',(Get-Item -LiteralPath $PackageFeed).FullName)}
elseif($Offline){throw 'Offline mode requires a local -PackageFeed.'}
else{$feed=@('--source','https://api.nuget.org/v3/index.json')}
$pnpmArgs=@('install','--frozen-lockfile','--ignore-scripts')
if($Store){$pnpmArgs+=@('--store-dir',$Store)}
if($Offline){$pnpmArgs+='--offline'}
Push-Location $web
try{
    Invoke-Tool 'pnpm' $pnpmArgs
    Invoke-Tool 'node' @('node_modules/typescript/bin/tsc','--project','tsconfig.json','--incremental','false','--noEmit')
    if($Task -eq 'Test'){
        Invoke-Tool 'node' @('--experimental-transform-types','--test','--test-concurrency=3','tests/*.test.mjs')
    }
    $vite=@('node_modules/vite/bin/vite.js','build','--configLoader','runner')
    Invoke-Tool 'node' ($vite+@('--mode','workbench','--outDir',"$work/web"))
    foreach($editor in 'prism','cut'){
        Invoke-Tool 'node' ($vite+@('--mode',$editor,'--outDir',"$work/$editor"))
    }
    Invoke-Tool 'node' ($vite+@('--mode','viewer','--outDir',"$work/viewer"))
    if((Get-Item "$work/viewer/index.html").Length -ge (Get-Item "$work/web/index.html").Length){
        throw 'The dedicated viewer unexpectedly includes the entire workspace.'
    }
}finally{Pop-Location}
$env:IR_STUDIO_PUBLISH_TEST_MODE = [string]$env:IR_STUDIO_PUBLISH_TEST_MODE
$testMode=$env:IR_STUDIO_PUBLISH_TEST_MODE -or $env:IR_STUDIO_PUBLISH_TEST_OUTPUT
if($Official -and $Task -ne 'Publish'){throw 'Official requires Publish'}
$preview=if($Official){'false'}else{'true'}
$common=@('-c','Release',"-p:IRPreviewChannel=$preview","-p:IROfficial=$($Official.IsPresent)",'-p:IRCompactResources=true' ,'-p:UseSharedCompilation=false',
    '-p:IncludeSourceRevisionInInformationalVersion=false',
    "-p:ArtifactsPath=$work/dotnet-build","-p:IRWebHtmlPath=$work/web/index.html","-p:IRViewerHtmlPath=$work/viewer/index.html",
    "-p:IRPrismHtmlPath=$work/prism/index.html","-p:IRCutHtmlPath=$work/cut/index.html",'-warnaserror')+$feed
if($Offline){$common+='-p:NuGetAudit=false'}
if($Task -ne 'Publish'){
    $proj=if($Task -eq 'Test'){'RI.SmokeTests'}else{'RI.DesktopHost'}
    Invoke-Tool 'dotnet' (@('build',"$root/src/$proj/$proj.csproj")+$common)
    if($Task -eq 'Test'){
        $smoke="$work/dotnet-build/bin/RI.SmokeTests/release/RI.SmokeTests.exe"
        foreach($arg in '--preview-guard','--lyrics-fetch','--audio-metadata','--phone-import','--cache-preferences','--local-diagnostics','--updates','--bridge-domains','--folder-import','--close-policy'){Invoke-Tool $smoke @($arg)}
    }
    return
}
if($testMode){
    if($env:IR_STUDIO_PUBLISH_TEST_MODE -ne '1' -or !$env:IR_STUDIO_PUBLISH_TEST_OUTPUT){throw 'Invalid publish smoke request'}
    $target=[IO.Path]::GetFullPath($env:IR_STUDIO_PUBLISH_TEST_OUTPUT)
    & "$root/src/RI.SmokeTests/AssertPublishTestTarget.ps1" -ProjectRoot $root -Target $target
}
$stage=Join-Path $work "IRStudio-publish-$PID-1"
Invoke-Tool 'dotnet' (@('publish',"$root/src/RI.DesktopHost/RI.DesktopHost.csproj",'-r','win-x64','--self-contained','true',
    '-p:IRDistribution=true','-p:PublishSingleFile=true','-p:EnableCompressionInSingleFile=true','-p:PublishTrimmed=false',
    '-p:IncludeNativeLibrariesForSelfExtract=true','-p:EnableSingleFileAnalyzer=false','-p:DebugType=None',
    '-p:DebugSymbols=false','-p:AllowedReferenceRelatedFileExtensions=.pdb','-o',$stage)+$common)
& "$root/scripts/Prepare-IRRelease.ps1" -Directory $stage
if($Official){
    & "$root/scripts/Assert-IRRelease.ps1" -Directory $stage -RequireCutout -RequireOfficial
    $target=Join-Path $work 'official'
    [IO.Directory]::Move($stage,$target)
    Write-Host "OFFICIAL_CORE=$target"
    return
}
if($testMode){
    # Retire only the previous package files in this explicitly marked, owned
    # smoke directory. Never mirror a directory with user content.
    $oldManifest=Join-Path (Split-Path $target) 'test-owned.json'
    $prior=@{}
    if(Test-Path -LiteralPath $oldManifest){
        $prior=Get-Content -LiteralPath $oldManifest -Raw|ConvertFrom-Json -AsHashtable
        foreach($name in $prior.Keys){
            if($name -notmatch '^[A-Za-z0-9 _.-]+\.(exe|bin|dll|txt)$'){throw 'Invalid previous test manifest'}
            $src=Join-Path $target $name
            if(!(Test-Path -LiteralPath $src) -or (Test-Path -LiteralPath "$stage/$name")){continue}
            if((Get-Item -LiteralPath $src).Attributes -band [IO.FileAttributes]::ReparsePoint -or
               (Get-FileHash -LiteralPath $src).Hash -ne $prior[$name]){throw 'Stale test artifact changed'}
            [IO.File]::Move($src,(Join-Path $work $name))
        }
    }

    $owned=@{}
    foreach($file in Get-ChildItem -LiteralPath $stage -File -Recurse){
        $rel=[IO.Path]::GetRelativePath($stage,$file.FullName)
        $dest=Join-Path $target $rel
        $digest=(Get-FileHash -LiteralPath $file.FullName).Hash
        if($file.Directory.FullName -eq $stage){$owned[$rel]=$digest}
        $null=[IO.Directory]::CreateDirectory((Split-Path $dest))
        Assert-PlainPath (Split-Path $dest)
        if(Test-Path -LiteralPath $dest){
            if((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link in smoke target'}
            $current=(Get-FileHash -LiteralPath $dest).Hash
            if($current -eq $digest){continue}
            if(!$prior.ContainsKey($rel) -or $prior[$rel] -ne $current){throw "Unowned or modified smoke file: $rel"}
            [IO.File]::Replace($file.FullName,$dest,(Join-Path $work "previous-$rel"),$true)
        } else { [IO.File]::Copy($file.FullName,$dest,$false) }
        if((Get-FileHash -LiteralPath $dest).Hash -ne $digest){throw "Read-back mismatch: $rel"}
    }
    $owned|ConvertTo-Json|Set-Content -LiteralPath $oldManifest
    return
}
# Never overwrite or mirror existing installs. Only update the pointer after
# package validation and initialization of an isolated preview profile.
$null=[IO.Directory]::CreateDirectory($release)
Assert-PlainPath $release
$leaf="local-$id"
$target=Join-Path $release $leaf
[IO.Directory]::Move($stage,$target)
$null=New-Item -Type Directory -Path "$target/PreviewData"
Invoke-Tool 'node' @('--disable-warning=ExperimentalWarning','-e','const db=new(require("node:sqlite").DatabaseSync)(process.argv[1]);db.exec("VACUUM");db.close()',"$target/PreviewData/ri.db")
[IO.File]::WriteAllLines("$target/.ir-studio-preview-data",@('IR_STUDIO_PREVIEW_DATA_V1','DATA_DIR=PreviewData','WEBVIEW_DIR=PreviewData\WebView2Profile'))
$marker="$target/.ir-studio-preview-data"
[IO.File]::SetAttributes($marker, [IO.File]::GetAttributes($marker) -bor [IO.FileAttributes]::Hidden)
[IO.File]::WriteAllText("$release/current-$id.txt",$leaf)
[IO.File]::Move("$release/current-$id.txt","$release/current.txt",$true)
Write-Host "LOCAL PREVIEW ONLY: $target"
