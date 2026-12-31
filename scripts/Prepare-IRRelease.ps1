[CmdletBinding()]
param([Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$stage=Get-Item -LiteralPath $Directory -Force
if(!$stage.PSIsContainer -or ($stage.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    $stage.Name -notmatch '^IRStudio-publish-\d+-\d+$' -or
    $stage.Parent.FullName -ne (Get-Item -LiteralPath $env:TEMP).FullName){
    throw 'Use the fresh staging directory created by publish.cmd.'
}
$items=@(Get-ChildItem -LiteralPath $stage.FullName -Force)
if($items.Count -ne 1 -or $items[0].Name -cne 'IR.exe' -or ($items[0].Attributes -band [IO.FileAttributes]::ReparsePoint)){
    throw 'Unexpected dotnet publish output; nothing has been deployed.'
}
# Keep runtime libraries at their loader paths. All acknowledgements share a
# single inventory with Assert-IRRelease, including the cutout notices.
$notices=Import-PowerShellDataFile -LiteralPath "$PSScriptRoot/ReleaseNotices.psd1"
$files=@{}
foreach($lang in 'zh-CN','en','zh-Hant','ja'){
    $files["Help/USER-GUIDE.$lang.md"]="docs/USER-GUIDE.$lang.md"
}
foreach($entry in $notices.GetEnumerator()){
    $files["Licenses/$($entry.Key)"]=$entry.Value
}
foreach($name in @('onnxruntime.dll','onnxruntime_providers_shared.dll')){
    $files["Models/Cutout/$name"]="tools/cutout/package/Models/Cutout/$name"
}
foreach($folder in 'Models/Cutout','Licenses','Help'){
    New-Item -ItemType Directory -Path (Join-Path $stage.FullName $folder) | Out-Null
}
foreach($item in $files.GetEnumerator()){
    $inputPath=if($item.Value -match '\.dll$'){$env:IRReleaseInputs}else{$root}
    foreach($part in $item.Value.Split('/')){
        $inputPath=Join-Path $inputPath $part
        if((Get-Item -LiteralPath $inputPath -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){
            throw "Linked release resource: $part"
        }
    }
    [IO.File]::Copy($inputPath,(Join-Path $stage.FullName $item.Key),$false)
}
& (Join-Path $PSScriptRoot 'Assert-IRRelease.ps1') -Directory $stage.FullName -RequireCutout
