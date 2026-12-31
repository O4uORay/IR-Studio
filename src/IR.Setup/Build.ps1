#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Program,[Parameter(Mandatory)][string]$Output,
      [string]$TestSource)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
$Program=(Get-Item -LiteralPath $Program).FullName
$root=(Get-Item -LiteralPath "$PSScriptRoot/../..").FullName
& "$root/scripts/Assert-IRRelease.ps1" -Directory $Program -RequireCutout -RequireOfficial
$Output=[IO.Path]::GetFullPath($Output)
if(Test-Path -LiteralPath $Output){throw 'Choose a new output directory.'}
$null=New-Item -Type Directory -Path $Output
$ver=(Get-Item -LiteralPath "$Program/IR.exe").VersionInfo.ProductVersion
if($ver -notmatch '^[0-9][a-z0-9.-]{1,70}$'){throw 'Invalid product version'}
$net=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$dotnet=Get-Command dotnet -CommandType Application|Select-Object -First 1
$csc=Join-Path (Split-Path $dotnet.Source) ("sdk/"+(dotnet --version)+"/Roslyn/bincore/csc.dll")
if(!(Test-Path $csc)){throw 'SDK compiler missing.'}
$refs=@('mscorlib','System','System.Core','System.Net.Http','System.IO.Compression','System.Web.Extensions','System.Web','System.Xaml','System.Xml','System.Windows.Forms','Microsoft.CSharp','System.Drawing','WPF\PresentationCore','WPF\PresentationFramework','WPF\WindowsBase')
$argsList=@('/noconfig','/nostdlib+','/nologo','/warnaserror+','/deterministic+','/optimize+','/debug-','/langversion:latest','/utf8output','/codepage:65001','/platform:anycpu','/target:winexe',"/win32icon:$root/src/RI.DesktopHost/Assets/C-Crystal.ico","/win32manifest:$PSScriptRoot/setup.manifest","/resource:$PSScriptRoot/Mellow.png,IR.Mellow")
foreach($ref in $refs){$argsList+="/reference:$net\$ref.dll"}
$generated="$Output/Version.cs"
$version=[Version]($ver.Split('-')[0])
$numeric=[Version]::new($version.Major,$version.Minor,[Math]::Max(0,$version.Build),[Math]::Max(0,$version.Revision)).ToString()
[IO.File]::WriteAllText($generated,'[assembly:System.Reflection.AssemblyVersion("'+$numeric+'")] [assembly:System.Reflection.AssemblyFileVersion("'+$numeric+'")] [assembly:System.Reflection.AssemblyInformationalVersion("'+$ver+'")] namespace IR.Setup { internal static class Build { internal const string Version="'+$ver+'"; }}')
$argsList+=@("/resource:$root/eng/media.json,IR.Media.json","$root/src/RI.DesktopHost/MediaTools.cs","$root/src/RI.DesktopHost/MediaTransfer.cs","$root/src/RI.DesktopHost/FileIntegration.cs",$generated,"$PSScriptRoot/Installer.cs","$PSScriptRoot/Prerequisites.cs","$root/src/RI.DesktopHost/BrandLogo06.cs","$root/src/RI.DesktopHost/SplashGlass.cs","$PSScriptRoot/SetupFlow.cs","$PSScriptRoot/Program.cs")
$argsList+=@("$PSScriptRoot/SetupWindow.cs","$PSScriptRoot/RemovalReview.cs","$PSScriptRoot/RemovalWindow.cs","$PSScriptRoot/SetupText.cs","$PSScriptRoot/UpdateMode.cs","/resource:$PSScriptRoot/Card.xaml,IR.Card")
$argsList+=@("$root/src/RI.DesktopHost/Distribution/WindowsComponentTerms.cs","$root/src/RI.DesktopHost/Distribution/ComponentAgreement.cs","$root/src/RI.DesktopHost/Distribution/ComponentAgreementText.cs","/resource:$root/docs/WINDOWS-COMPONENTS.txt,IR.WindowsComponents")
$index=@()
$payload=@()
function Add-IRPackageFile([string]$File,[string]$Name) {
    $key="IR.File$($script:index.Count)"
    $i=Get-Item -LiteralPath $File
    if($Name -notmatch '^[a-zA-Z0-9 \\. _-]+$' -or $Name.Contains('..') -or $i.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Bad package entry $Name"}
    $script:index+=($Name+'|'+$key+'|'+(Get-FileHash -LiteralPath $File).Hash+'|'+$i.Length)
    $script:payload+="/resource:$File,$key"
}
foreach($file in Get-ChildItem -LiteralPath $Program -File -Recurse -Force|Sort-Object FullName) {
    Add-IRPackageFile $file.FullName ([IO.Path]::GetRelativePath($Program,$file.FullName))
}
$indexFile="$Output/setup-index.txt"
$index|Set-Content -LiteralPath $indexFile -Encoding ascii
$argsList+="/resource:$indexFile,IR.Index"
$manager="$Output/Uninstall.exe"
& $dotnet.Source $csc @argsList /define:MANAGER "/out:$manager"
if($LASTEXITCODE){throw 'Maintenance compilation failed.'}
if($TestSource){
    $argsList+="/define:QA"
    $argsList+=$TestSource
    $argsList+='/target:exe'
}
Add-IRPackageFile $manager 'Uninstall.exe'
$index|Set-Content -LiteralPath $indexFile -Encoding ascii
$target=if($TestSource){"$Output/Test.exe"}else{"$Output/IR-Studio-Setup-$ver-x64.exe"}
& $dotnet.Source $csc @argsList @payload "/out:$target"
if($LASTEXITCODE){throw 'Setup compilation failed.'}
Get-FileHash -LiteralPath $target | Format-List Path,Hash

& "$root/scripts/Assert-RayIcon.ps1" -Executable $target -CrystalIcon
& "$root/scripts/Assert-RayIcon.ps1" -Executable $manager -CrystalIcon
