#Requires -Version 7.2
# Release gate for IR Studio on Windows. Inspect the file layout, the .NET
# single-file manifest and the project's managed resource tables without
# loading executable code from the artifact or invoking installed AI clients.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Directory,
    [switch]$RequireCutout,
    [switch]$RequireOfficial,
    [switch]$AllowTestMarker
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$cutout = @('onnxruntime.dll','onnxruntime_providers_shared.dll')
$hashes = @{
    'onnxruntime.dll' = '348C3D29D6995EEE37E3451825EADDB7EA7400BE3AFDA6CA2286B12BC775F042'
    'onnxruntime_providers_shared.dll' = '6CAF57AC07C9CF72FB4E73C5BB0FE156F02DD60BBBD7385530C9A5654F10F950'
}
$notices=Import-PowerShellDataFile -LiteralPath "$PSScriptRoot/ReleaseNotices.psd1"
function Assert-IRFolder([IO.DirectoryInfo]$Folder,[string]$Prefix) {
    if (!$Folder.Exists -or ($Folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Not a physical release directory: $Folder"
    }
    foreach ($item in $Folder.EnumerateFileSystemInfos()) {
        $relative = $Prefix + $item.Name
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Link not permitted: $relative" }
        if ($item -is [IO.DirectoryInfo]) {
            if ($relative -notin @('Models','Models/Cutout','Licenses','Help')) { throw "Unexpected release directory: $relative" }
            Assert-IRFolder $item ($relative + '/')
            continue
        }
        if ($relative -eq 'IR.exe') { continue }
        if ($AllowTestMarker -and $relative -eq '.ir-studio-publish-test-target' -and $item.Length -lt 4096) { continue }
        $isModel = $Prefix -eq 'Models/Cutout/' -and $item.Name -in $cutout
        $isNotice = $Prefix -eq 'Licenses/' -and $notices.ContainsKey($item.Name)
        $isHelp = $Prefix -eq 'Help/' -and $item.Name -in @('USER-GUIDE.zh-CN.md','USER-GUIDE.en.md','USER-GUIDE.zh-Hant.md','USER-GUIDE.ja.md')
        if (!$isModel -and !$isNotice -and !$isHelp) { throw "Unexpected release file: $relative" }
        if ($hashes.ContainsKey($item.Name)) {
            if ((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash -ne $hashes[$item.Name]) {
                throw "Incorrect cutout payload: $relative"
            }
        } else {
            if (!$item.Length -or $item.Length -gt 4MB) { throw "Invalid notice size: $relative" }
            $content = [IO.File]::ReadAllText($item.FullName,[Text.UTF8Encoding]::new($false,$true))
            if ($content.Contains([char]0) -or $content.StartsWith('MZ') -or $content.StartsWith("PK$([char]3)")) {
                throw "Binary payload instead of notice: $relative"
            }
        }
    }
}
$release = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Directory))
Assert-IRFolder $release ''
foreach($lang in 'zh-CN','en','zh-Hant','ja'){
    $guideName="USER-GUIDE.$lang.md"
    if((Get-FileHash -LiteralPath "$($release.FullName)/Help/$guideName").Hash -ne
        (Get-FileHash -LiteralPath "$PSScriptRoot/../docs/$guideName").Hash){
        throw "Mismatched user manual: $guideName"
    }
}
foreach ($entry in $notices.GetEnumerator()) {
    $name=$entry.Key
    $file=Join-Path $release.FullName "Licenses/$name"
    if (!(Test-Path -LiteralPath $file -PathType Leaf) -or
        (Get-FileHash -LiteralPath $file).Hash -ne (Get-FileHash -LiteralPath "$PSScriptRoot/../$($entry.Value)").Hash) {
        throw "Missing or changed release notice: $name"
    }
}
if ($RequireCutout -or [IO.Directory]::Exists((Join-Path $release.FullName 'Models'))) {
    foreach ($name in $cutout) {
        if (![IO.File]::Exists((Join-Path $release.FullName "Models\Cutout\$name"))) {
            throw "Missing cutout payload: $name"
        }
    }
}

$native = @(
    'runtimes/win-x64/native/WebView2Loader.dll','WebView2Loader.dll','D3DCompiler_47_cor3.dll',
    'PenImc_cor3.dll','PresentationNative_cor3.dll','vcruntime140_cor3.dll','wpfgfx_cor3.dll',
    'aspnetcorev2_inprocess.dll','libSkiaSharp.dll','e_sqlite3.dll'
)
$inputs = Get-Content -LiteralPath "$PSScriptRoot/../eng/inputs.json" -Raw | ConvertFrom-Json -AsHashtable
$embeddedHashes = @{
    'IR.DesktopHost.IR-Sync.apk' = $inputs['src/RI.DesktopHost/Assets/IR-Sync.apk']
    'IR.DesktopHost.Models.u2netp.onnx' = $inputs['tools/cutout/package/Models/Cutout/u2netp.onnx']
}
$embeddedHashes['IR.WindowsComponents'] = (Get-FileHash -Algorithm SHA256 -LiteralPath "$PSScriptRoot/../docs/WINDOWS-COMPONENTS.txt").Hash
$embeddedHashes['IR.Media.OutputProcessor.js'] = (Get-FileHash -Algorithm SHA256 -LiteralPath "$PSScriptRoot/../src/RI.DesktopHost/Media/OutputProcessor.js").Hash
$resourceLists = @{
    'IR.dll' = @('IR.WindowsComponents','IR.g.resources','IR.Media.OutputProcessor.js','IR.Media.json','IR.Fonts.OFL.txt','IR.DesktopHost.Web.index.html','IR.DesktopHost.Web.viewer.html','IR.DesktopHost.Web.prism.html','IR.DesktopHost.Web.cut.html',
                  'IR.DesktopHost.IR-Sync.apk','IR.DesktopHost.Models.u2netp.onnx')
    'RI.Snap.dll' = @('Ray.ico')
    'RI.OptionalTypography.dll' = @('IR.Fonts.SourceHanSerif-VF.otf')
    'RI.Infrastructure.dll' = @('ThirdParty.SkiaSharp.LICENSE.txt','ThirdParty.SkiaSharp.NativeAssets.NOTICES.txt')
    'RI.Core.dll' = @()
}
$guide = Get-Content -LiteralPath "$PSScriptRoot/../eng/guide.json" -Raw | ConvertFrom-Json -AsHashtable
if ($guide.Count -ne 12) { throw 'Expected twelve bilingual manual screenshots.' }
foreach ($entry in $guide.GetEnumerator()) {
    if ($entry.Key -cnotmatch '^(zh|en)-(prism|cut)-[1-3]\.jpg$' -or $entry.Value -notmatch '^[A-F0-9]{64}$') {
        throw 'Invalid guide manifest'
    }
    $resourceName = 'IR.Guide.' + $entry.Key
    $resourceLists['IR.dll'] += $resourceName
    $embeddedHashes[$resourceName] = $entry.Value
}
$script:previewIcon = $false
$agreementCard = 'distribution/startupagreementwindow.baml'
$wpfResources = @($agreementCard,'assets/ray.ico','assets/fonts/sourcehansans-vf.ttf','mainwindow.baml','widgets/widgetwindow.baml','widgets/widgetpanel.baml','widgets/island/islandwindow.baml',
    'mediaviewerwindow.baml','prismeditorwindow.baml','splashwindow.baml')

function Test-IRAssemblyResources([IO.BinaryReader]$Bundle, $Entry) {
    # Single-file compression emits raw deflate streams. Read only the selected
    # assembly. Never use Assembly.Load or deserialize values from WPF resources.
    if ($Entry.Size -gt 128MB) { throw "Unexpected assembly size: $($Entry.Name)" }
    $Bundle.BaseStream.Position = $Entry.Offset
    $mem = [IO.MemoryStream]::new([byte[]]::new([int]$Entry.Size),0,[int]$Entry.Size,$true,$true)
    try {
        if ($Entry.Compressed) {
            $inflater = [IO.Compression.DeflateStream]::new($Bundle.BaseStream,[IO.Compression.CompressionMode]::Decompress,$true)
            try { $inflater.CopyTo($mem) } finally { $inflater.Dispose() }
        } else {
            $mem.Write($Bundle.ReadBytes([int]$Entry.Size),0,[int]$Entry.Size)
        }
        if ($mem.Position -ne $Entry.Size) { throw "Invalid assembly length: $($Entry.Name)" }
        $mem.Position = 0
        $pe = [Reflection.PortableExecutable.PEReader]::new($mem)
        try {
            $md = [Reflection.Metadata.PEReaderExtensions]::GetMetadataReader($pe)
            $actual = $md.GetString($md.GetAssemblyDefinition().Name) + '.dll'
            if ($actual -ne $Entry.Name) { throw "Unexpected assembly identity: $actual" }
            if ($actual -eq 'IR.dll') {
                $channel = @{}
                foreach ($handle in $md.MethodDefinitions) {
                    $method = $md.GetMethodDefinition($handle)
                    $name = $md.GetString($method.Name)
                    if ($name -notin 'get_IsPreviewChannelBuild','get_RequiresBinding') { continue }
                    $owner = $md.GetTypeDefinition($method.GetDeclaringType())
                    if ($md.GetString($owner.Name) -ne 'PreviewChannelGuard') { continue }
                    $body = [Reflection.Metadata.PEReaderExtensions]::GetMethodBody($pe,$method.RelativeVirtualAddress)
                    $channel[$name] = [Convert]::ToHexString($body.GetILBytes())
                }
                # Release IL must return false for preview and true for mandatory binding.
                $script:previewIcon = $channel['get_IsPreviewChannelBuild'] -eq '172A'
                if ($RequireOfficial -and ($channel['get_IsPreviewChannelBuild'] -ne '162A' -or $channel['get_RequiresBinding'] -ne '172A')) {
                    throw 'Official package requires the production channel and mandatory storage binding.'
                }
            }
            $webFound = $false
            $viewerFound = $false
            $editorDocs = @{}
            $verified = @{}
            foreach ($handle in $md.ManifestResources) {
                $entryResource = $md.GetManifestResource($handle)
                $resource = $md.GetString($entryResource.Name)
                if ($resource -notin $resourceLists[$Entry.Name] -or !$entryResource.Implementation.IsNil) {
                    throw "Unexpected managed resource in $actual / $resource"
                }
                if ($resource -eq 'IR.DesktopHost.Web.index.html') { $webFound = $true }
                if ($resource -eq 'IR.DesktopHost.Web.viewer.html') { $viewerFound = $true }
                if ($resource -in 'IR.DesktopHost.Web.prism.html','IR.DesktopHost.Web.cut.html') { $editorDocs[$resource]=$true }
                if ($embeddedHashes.ContainsKey($resource)) {
                    if ($verified.ContainsKey($resource)) { throw "Duplicate embedded input: $resource" }
                    $rva = $pe.PEHeaders.CorHeader.ResourcesDirectory.RelativeVirtualAddress
                    $section = $pe.PEHeaders.SectionHeaders | Where-Object {
                        $_.VirtualAddress -le $rva -and $_.VirtualAddress + $_.VirtualSize -gt $rva
                    }
                    $bytes = $mem.GetBuffer()
                    $pos = [int]($section.PointerToRawData + $rva - $section.VirtualAddress + $entryResource.Offset)
                    $length = [BitConverter]::ToInt32($bytes,$pos)
                    if ($length -le 0 -or $pos + 4L + $length -gt $mem.Length) { throw "Invalid resource length: $resource" }
                    $hasher = [Security.Cryptography.SHA256]::Create()
                    try { $digest = [Convert]::ToHexString($hasher.ComputeHash($bytes, $pos + 4, $length)) }
                    finally { $hasher.Dispose() }
                    if ($digest -ne $embeddedHashes[$resource]) { throw "Unexpected embedded input: $resource" }
                    $verified[$resource] = $true
                }
                if ($resource -ne 'IR.g.resources') { continue }
                $rva = $pe.PEHeaders.CorHeader.ResourcesDirectory.RelativeVirtualAddress
                $section = $pe.PEHeaders.SectionHeaders | Where-Object {
                    $_.VirtualAddress -le $rva -and $_.VirtualAddress + $_.VirtualSize -gt $rva
                }
                $start = $section.PointerToRawData + $rva - $section.VirtualAddress + $entryResource.Offset
                $size = [BitConverter]::ToInt32($mem.GetBuffer(),$start)
                $wpf = [IO.MemoryStream]::new($mem.GetBuffer(),$start+4,$size,$false)
                try {
                    $resources = [Resources.ResourceReader]::new($wpf)
                    try {
                        $cardFound = $false
                        $keys = $resources.GetEnumerator()
                        while ($keys.MoveNext()) {
                            if ($keys.Key -ceq $agreementCard) { $cardFound = $true }
                            if ($script:previewIcon -and $keys.Key -ceq 'assets/preview.ico') { continue }
                            if ($keys.Key -notin $wpfResources) { throw "Unexpected WPF resource: $($keys.Key)" }
                        }
                        if (!$cardFound) { throw 'Missing startup agreement card' }
                    } finally { $resources.Dispose() }
                } finally { $wpf.Dispose() }
            }
            if ($actual -eq 'IR.dll') {
                if (!$webFound -or !$viewerFound -or $editorDocs.Count -ne 2) { throw 'IR web resource missing.' }
                foreach ($name in $embeddedHashes.Keys) {
                    if (!$verified.ContainsKey($name)) { throw "Missing embedded input: $name" }
                }
            }
            return $md.ManifestResources.Count
        } finally { $pe.Dispose() }
    } finally { $mem.Dispose() }
}

$path = Join-Path $release.FullName 'IR.exe'
$fs = [IO.File]::OpenRead($path)
try {
    $reader = [IO.BinaryReader]::new($fs,[Text.UTF8Encoding]::new($false,$true),$true)
    try {
        if ($reader.ReadUInt16() -ne 0x5a4d) { throw 'Expected IR.exe Windows PE.' }
        $fs.Position = 0
        # .NET 10 apphost marker. Latin1 preserves byte offsets; only search
        # the native host prefix, not payloads and arbitrary embedded strings.
        $hostBytes = [Text.Encoding]::Latin1.GetString($reader.ReadBytes(16MB))
        $signature = [Text.Encoding]::Latin1.GetString([Convert]::FromHexString(
            '8B1202B96A612038727B930214D7A03213F5B9E6EFAE3318EE3B2DCE24B36AAE'))
        $marker = $hostBytes.IndexOf($signature,[StringComparison]::Ordinal)
        if ($marker -lt 8) { throw 'Missing single-file apphost marker.' }
        $fs.Position = $marker - 8
        $header = $reader.ReadInt64()
        if ($header -le $marker -or $header -ge $fs.Length) { throw 'Bad bundle header offset.' }
        $fs.Position = $header
        $major = $reader.ReadUInt32()
        $minor = $reader.ReadUInt32()
        $count = $reader.ReadInt32()
        if ($major -ne 6 -or $minor -ne 0 -or $count -lt 5 -or $count -gt 4096) {
            throw "Unsupported .NET bundle version or count: $major.$minor, $count"
        }
        $null = $reader.ReadString()
        $fs.Position += 40 # deps.json and runtimeconfig.json offsets + lengths, flags
        $records = @{}
        $lastEnd = [int64]($marker + 32)
        for ($i=0; $i -lt $count; $i++) {
            $offset = $reader.ReadInt64()
            $size = $reader.ReadInt64()
            $compressed = $reader.ReadInt64()
            $kind = $reader.ReadByte()
            $name = $reader.ReadString().Replace('\','/')
            $stored = if ($compressed) { $compressed } else { $size }
            if ($offset -lt $lastEnd -or $size -le 0 -or $compressed -lt 0 -or $offset -gt $header - $stored) {
                throw "Bad range in .NET bundle: $name"
            }
            $lastEnd = $offset + $stored
            if ($records.ContainsKey($name) -or $name -match 'codex|antigravity|claude|(^|[./_-])agy([./_-]|$)|^clients/') {
                throw "Duplicate or external client in bundle: $name"
            }
            $permitted = switch ($kind) {
                1 { $name -eq 'System.dll' -or $resourceLists.ContainsKey($name) -or
                    $name -match '^(?:[a-z]{2,3}(?:-[a-zA-Z]{2,8})?/)?(?:Microsoft\.|System\.|Presentation|UIAutomation|SQLitePCLRaw\.|ModelContextProtocol|Accessibility|WindowsBase|mscorlib|netstandard|DirectWriteForwarder|ReachFramework|WindowsFormsIntegration|WinRT\.Runtime|SkiaSharp)[\w.-]*\.dll$' }
                2 { $name -in $native }
                3 { $name -eq 'IR.deps.json' }
                4 { $name -eq 'IR.runtimeconfig.json' }
                default { $false }
            }
            if (!$permitted) { throw "Unexpected .NET bundle file: $name (type $kind)" }
            $records[$name] = [pscustomobject]@{Name=$name;Offset=$offset;Size=$size;Compressed=$compressed}
        }
        if ($fs.Position -ne $fs.Length) { throw 'Unaccounted data after bundle manifest.' }
        foreach ($name in @('IR.dll','RI.Core.dll','RI.Infrastructure.dll','RI.Snap.dll','IR.deps.json','IR.runtimeconfig.json')) {
            if (!$records.ContainsKey($name)) { throw "Bundle missing expected file: $name" }
        }
        $managedResources = 0
        foreach ($name in $resourceLists.Keys) {
            if ($records.ContainsKey($name)) {
                $managedResources += Test-IRAssemblyResources $reader $records[$name]
            }
        }
        Write-Output "PASS release layout, $count .NET bundle files, $managedResources IR resources, no bundled AI clients. $path"
    } finally { $reader.Dispose() }
} finally { $fs.Dispose() }

& "$PSScriptRoot/Assert-RayIcon.ps1" -Executable (Join-Path $Directory "IR.exe") -PreviewIcon:$script:previewIcon
