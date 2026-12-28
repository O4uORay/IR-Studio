#Requires -Version 7.2
[CmdletBinding()]
param([string]$Archive,[string]$Destination="$PSScriptRoot/../.local/media")
$ErrorActionPreference='Stop'
$spec=Get-Content "$PSScriptRoot/../eng/media.json" -Raw|ConvertFrom-Json -AsHashtable
if(!$Archive){
    $dir=New-Item -ItemType Directory -Force "$PSScriptRoot/../.local"
    $Archive=Join-Path $dir "$($spec.build).zip"
    if(!(Test-Path -LiteralPath $Archive)){
        Invoke-WebRequest "https://www.gyan.dev/ffmpeg/builds/packages/$($spec.build).zip" -OutFile $Archive
    }
}
if((Get-FileHash -LiteralPath $Archive).Hash -ne $spec.archiveSha256){throw 'Unexpected archive digest'}
$null=New-Item -ItemType Directory -Force $Destination
$zip=[IO.Compression.ZipFile]::OpenRead((Get-Item -LiteralPath $Archive).FullName)
try {
    foreach($name in 'ffmpeg.exe','ffprobe.exe'){
        $entry=$zip.GetEntry("$($spec.build)/bin/$name")
        if(!$entry){throw "Missing $name"}
        $path=Join-Path $Destination $name
        if(!(Test-Path -LiteralPath $path)){[IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$path,$false)}
        if((Get-FileHash -LiteralPath $path).Hash -ne $spec.files[$name]){throw "Changed $name"}
    }
} finally {$zip.Dispose()}

