param(
    [Parameter(Mandatory = $true)][string]$ProjectRoot,
    [Parameter(Mandatory = $true)][string]$Target
)

$ErrorActionPreference = 'Stop'
$scratch = [IO.Path]::GetFullPath((Join-Path $ProjectRoot '.tmp-test'))
$targetPath = [IO.Path]::GetFullPath($Target)
$run = Split-Path -Parent $targetPath
if (-not [IO.Path]::IsPathRooted($Target) -or
    (Split-Path -Leaf $targetPath) -cne 'release-target' -or
    (Split-Path -Leaf $run) -cnotmatch '^publish-safety-[0-9a-f]{32}$' -or
    -not [string]::Equals((Split-Path -Parent $run), $scratch, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Test publish requires .tmp-test\publish-safety-<id>\release-target.'
}
$marker = Join-Path $targetPath '.ir-studio-publish-test-target'
foreach ($path in @($scratch, $run, $targetPath, $marker)) {
    $item = Get-Item -LiteralPath $path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Reparse points are not allowed in a test publish target: $path"
    }
}
if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { throw 'Test target marker is missing.' }
