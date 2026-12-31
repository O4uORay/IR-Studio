[CmdletBinding()]
param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot '../src/RI.DesktopHost/Assets/Starlight.ico'
if((Get-FileHash -LiteralPath $source).Hash -ne '7C2739A9A57AE5CC7BC7DA9D7F6D4E592EF47A737FBFC92EF5F6B13727FB854A'){
    throw 'Unverified Starlight icon'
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
$sizes=16,20,24,32,40,48,64,96,128,256
foreach($size in $sizes){
    if((Read-IRIconPixels $Executable $size) -ne (Read-IRIconPixels $source $size)){
        throw "Application icon mismatch at $size px: $Executable"
    }
}
Write-Output "PASS $([IO.Path]::GetFileName($source)) icon: $($sizes -join '/')"
