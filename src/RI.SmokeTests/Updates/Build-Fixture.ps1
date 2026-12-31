#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^build-[a-f0-9]{32}$')][string]$Build)
$ErrorActionPreference='Stop'
$source=(Get-Item -LiteralPath "$PSScriptRoot/../../IR.Setup").FullName
$tmp=(Get-Item -LiteralPath "$PSScriptRoot/../../../.tmp-test/$Build").FullName
if((Get-Item $tmp).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link'}
$dir=Join-Path $tmp 'update-fixture'
New-Item -Path $dir -ItemType Directory -Force|Out-Null
$net=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler=Join-Path (Split-Path (Get-Command dotnet -CommandType Application|Select-Object -First 1).Source) ('sdk/'+(dotnet --version)+'/Roslyn/bincore/csc.dll')
$flags=@('/noconfig','/nostdlib+','/nologo','/deterministic+','/warnaserror+','/optimize+','/langversion:latest','/utf8output','/codepage:65001','/target:winexe')
foreach($ref in 'mscorlib','System','System.Core','System.Web.Extensions','System.Web','System.Xml','Microsoft.CSharp'){$flags+="/reference:$net\$ref.dll"}
foreach($name in 'OLD','NEXT'){
    dotnet $compiler @flags "/define:$name" "/out:$dir/$name.exe" "$PSScriptRoot/RestartProbe.cs.txt"
    if($LASTEXITCODE){throw 'Probe failed'}
}
[IO.File]::WriteAllText("$dir/version.cs",'namespace IR.Setup { static class Build { public const string Version="1.2.1",Root=@"'+$dir+'"; }}')
[IO.File]::WriteAllText("$dir/mark.txt",'1.2.1')
$entries=@()
foreach($item in @(@('NEXT.exe','IR.exe'),@('mark.txt','Licenses\version.txt'))){
    $src=Get-Item "$dir/$($item[0])"
    $id='resource'+$entries.Count
    $flags+="/resource:$($src.FullName),$id"
    $entries+=$item[1]+'|'+$id+'|'+(Get-FileHash $src.FullName).Hash+'|'+$src.Length
}
$entries|Set-Content -Encoding ascii "$dir/files.txt"
dotnet $compiler @flags /define:IR_UPDATE_TEST "/resource:$dir/files.txt,IR.Index" "/out:$dir/SampleSetup.exe" "$dir/version.cs" "$source/Installer.cs" "$source/UpdateMode.cs" "$PSScriptRoot/IsolatedDistribution.cs.txt"
if($LASTEXITCODE){throw 'Setup fixture failed'}
'ISOLATED_INSTALLER_COMPILED'
