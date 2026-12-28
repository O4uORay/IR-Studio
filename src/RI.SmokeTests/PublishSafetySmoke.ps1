param(
    [string]$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($ProjectRoot)
$publishScript = Join-Path $root 'publish.cmd'
if (-not (Test-Path -LiteralPath $publishScript -PathType Leaf)) {
    throw "publish.cmd not found: $publishScript"
}

$scratch = [IO.Path]::GetFullPath((Join-Path $root '.tmp-test'))
if ((Test-Path -LiteralPath $scratch) -and ((Get-Item -LiteralPath $scratch -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'The test scratch directory cannot be a reparse point.'
}
$testRoot = Join-Path $scratch ('publish-safety-' + [Guid]::NewGuid().ToString('N'))
$ownsTestRoot = $false
$target = Join-Path $testRoot 'release-target'
$oldMode = $env:IR_STUDIO_PUBLISH_TEST_MODE
$oldOutput = $env:IR_STUDIO_PUBLISH_TEST_OUTPUT
$oldDataDirectory = $env:RI_DATA_DIR

function Get-TreeHashes([string]$directory) {
    $hashes = @{}
    Get-ChildItem -LiteralPath $directory -File -Recurse | ForEach-Object {
        $relative = $_.FullName.Substring($directory.Length)
        $hashes[$relative] = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash
    }
    return $hashes
}

try {
    New-Item -ItemType Directory -Path $testRoot | Out-Null
    $ownsTestRoot = $true
    Write-Output "TEST_RUN_CREATED=$testRoot"
    New-Item -ItemType Directory -Path (Join-Path $target 'data\backups') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $target 'data\ThumbCache\256') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $target '.ir-studio-publish-test-target') -Value 'test-only' -NoNewline
    Set-Content -LiteralPath (Join-Path $target 'data\ri.db') -Value 'DO-NOT-TOUCH-DATABASE' -NoNewline
    Set-Content -LiteralPath (Join-Path $target 'data\backups\old.db') -Value 'DO-NOT-TOUCH-BACKUP' -NoNewline
    Set-Content -LiteralPath (Join-Path $target 'data\ThumbCache\256\old.jpg') -Value 'DO-NOT-TOUCH-CACHE' -NoNewline
    Set-Content -LiteralPath (Join-Path $target 'data\webview2-startup.log') -Value 'DO-NOT-TOUCH-LOG' -NoNewline
    New-Item -ItemType Directory -Path (Join-Path $target 'custom-user-data') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $target 'custom-user-data\custom.db') -Value 'DO-NOT-TOUCH-CUSTOM-DATA' -NoNewline
    Set-Content -LiteralPath (Join-Path $target 'obsolete.bin') -Value 'REMOVE-STALE-BINARY' -NoNewline

    $protectedData = Join-Path $target 'data'
    $customData = Join-Path $target 'custom-user-data'
    $before = Get-TreeHashes $protectedData
    $customBefore = Get-TreeHashes $customData
    $env:IR_STUDIO_PUBLISH_TEST_MODE = '1'
    $env:IR_STUDIO_PUBLISH_TEST_OUTPUT = $target
    $env:RI_DATA_DIR = $customData

    # Only files recorded in the preceding package may be retired.
    @{ 'obsolete.bin' = (Get-FileHash -LiteralPath "$target/obsolete.bin").Hash } |
        ConvertTo-Json | Set-Content -LiteralPath "$testRoot/test-owned.json"
    [IO.File]::WriteAllText("$target/user.bin",'keep')
    $publishExits = @()
    Push-Location $root
    try {
        foreach ($iteration in 1..2) {
            & $env:ComSpec /d /c publish.cmd
            $publishExits += $LASTEXITCODE
            if ($LASTEXITCODE -ne 0) { break }

            $iterationData = Get-TreeHashes $protectedData
            $iterationCustom = Get-TreeHashes $customData
            $iterationDataMatches = $before.Count -eq $iterationData.Count -and
                ($before.Keys | Where-Object { -not $iterationData.ContainsKey($_) -or $iterationData[$_] -ne $before[$_] }).Count -eq 0
            $iterationCustomMatches = $customBefore.Count -eq $iterationCustom.Count -and
                ($customBefore.Keys | Where-Object { -not $iterationCustom.ContainsKey($_) -or $iterationCustom[$_] -ne $customBefore[$_] }).Count -eq 0
            if ([IO.File]::ReadAllText("$target/user.bin") -ne 'keep') { throw 'Unowned file changed' }
            if (-not $iterationDataMatches -or -not $iterationCustomMatches) {
                throw "Publish iteration $iteration changed protected user data."
            }
        }
    }
    finally {
        Pop-Location
    }

    $publishExit = if ($publishExits.Count -eq 2 -and ($publishExits | Where-Object { $_ -ne 0 }).Count -eq 0) { 0 } else { 1 }

    $after = Get-TreeHashes $protectedData
    $customAfter = Get-TreeHashes $customData
    $dataHashesMatch = $before.Count -eq $after.Count -and
        ($before.Keys | Where-Object { -not $after.ContainsKey($_) -or $after[$_] -ne $before[$_] }).Count -eq 0
    $customDataHashesMatch = $customBefore.Count -eq $customAfter.Count -and
        ($customBefore.Keys | Where-Object { -not $customAfter.ContainsKey($_) -or $customAfter[$_] -ne $customBefore[$_] }).Count -eq 0
    $markerPreserved = Test-Path -LiteralPath (Join-Path $target '.ir-studio-publish-test-target')
    $staleBinaryRemoved = -not (Test-Path -LiteralPath (Join-Path $target 'obsolete.bin'))
    $publishedExecutableExists = Test-Path -LiteralPath (Join-Path $target 'IR.exe')

    $result = [ordered]@{
        passed = $publishExit -eq 0 -and $dataHashesMatch -and $customDataHashesMatch -and $markerPreserved -and $staleBinaryRemoved -and $publishedExecutableExists
        isolatedTarget = $target
        publishExit = $publishExit
        repeatPublishCount = $publishExits.Count
        publishExits = $publishExits
        protectedDataFileCount = $after.Count
        protectedDataHashesMatch = $dataHashesMatch
        customDataHashesMatch = $customDataHashesMatch
        markerPreserved = $markerPreserved
        staleBinaryRemoved = $staleBinaryRemoved
        publishedExecutableExists = $publishedExecutableExists
    }
    $result | ConvertTo-Json
    if (-not $result.passed) { throw 'Publish safety smoke failed.' }
}
finally {
    if ($null -eq $oldMode) { Remove-Item Env:IR_STUDIO_PUBLISH_TEST_MODE -ErrorAction SilentlyContinue }
    else { $env:IR_STUDIO_PUBLISH_TEST_MODE = $oldMode }
    if ($null -eq $oldOutput) { Remove-Item Env:IR_STUDIO_PUBLISH_TEST_OUTPUT -ErrorAction SilentlyContinue }
    else { $env:IR_STUDIO_PUBLISH_TEST_OUTPUT = $oldOutput }
    if ($null -eq $oldDataDirectory) { Remove-Item Env:RI_DATA_DIR -ErrorAction SilentlyContinue }
    else { $env:RI_DATA_DIR = $oldDataDirectory }

    if ($ownsTestRoot) {
        $cleanupTarget = [IO.Path]::GetFullPath($testRoot)
        $owned = Get-Item -LiteralPath $cleanupTarget -Force
        if (-not $owned.PSIsContainer -or
            -not [string]::Equals($owned.Parent.FullName, $scratch, [StringComparison]::OrdinalIgnoreCase) -or
            ($owned.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            ((Get-Item -LiteralPath $scratch -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Refusing cleanup outside the owned test run: $testRoot"
        }
        Remove-Item -LiteralPath $cleanupTarget -Recurse -Force
        Write-Output "TEST_RUN_CLEANED=$cleanupTarget"
    }
}
