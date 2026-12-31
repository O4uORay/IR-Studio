[CmdletBinding()]
param([Parameter(Mandatory)][string]$Executable,[Alias('PreviewIcon')][switch]$CrystalIcon)
$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot '../src/RI.DesktopHost/Assets/Ray.ico'
if((Get-FileHash -LiteralPath $source).Hash -ne '35703CF63083A1D081C4BCEF2D5D3730D4B1E359280B13854E5A2CBBB25EDE41'){
    throw 'Unverified original Ray icon'
}
if($CrystalIcon){
    $source=Join-Path $PSScriptRoot '../src/RI.DesktopHost/Assets/C-Crystal.ico'
    if((Get-FileHash -LiteralPath $source).Hash -ne 'EC35EB2ECDC17FD8089D5A5973F126172F774FBF17A5A77AE7FE486C41046236'){
        throw 'Unverified Crystal icon'
    }
}
Add-Type -AssemblyName System.Drawing
if(!('IRReleaseIcon' -as [type])){
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class IRReleaseIcon {
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    public static extern uint PrivateExtractIcons(string name,int index,int w,int h,IntPtr[] images,
        uint[] ids,uint count,uint flags);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr handle);
}
"@
}
function Read-IRIconPixels([string]$File,[int]$Size){
    $images=[IntPtr[]]::new(1)
    $found=[IRReleaseIcon]::PrivateExtractIcons($File,0,$Size,$Size,$images,[uint32[]]::new(1),1,0)
    if($found -ne 1 -or !$images[0]){throw "Missing $Size px icon: $File"}
    try{
        $icon=[System.Drawing.Icon]::FromHandle($images[0])
        $bitmap=$icon.ToBitmap()
        $buffer=[IO.MemoryStream]::new()
        try{
            $bitmap.Save($buffer,[System.Drawing.Imaging.ImageFormat]::Png)
            [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($buffer.ToArray()))
        }finally{$buffer.Dispose();$bitmap.Dispose()}
    }finally{[void][IRReleaseIcon]::DestroyIcon($images[0])}
}
$sizes=if($CrystalIcon){16,20,24,32,40,48,64,96,128,256}else{16,24,32,48,64,128,256}
foreach($size in $sizes){
    if((Read-IRIconPixels $Executable $size) -ne (Read-IRIconPixels $source $size)){
        throw "Application icon mismatch at $size px: $Executable"
    }
}
Write-Output "PASS $([IO.Path]::GetFileName($source)) icon: $($sizes -join '/')"
