# Build and test IR Studio on Windows

[简体中文](BUILD.md) · [User guide](USER-GUIDE.en.md)

Use Windows x64, PowerShell 7.2 or newer, the .NET 10 SDK, Node.js 24 and pnpm 11. The desktop viewer needs WebView2 Runtime. Work in a fresh writable checkout. A complete build also needs the files in [eng/inputs.json](../eng/inputs.json).

## Provision the inputs

Point `IRReleaseInputs` at a directory outside the repository, preserving the relative paths in the manifest. The fallback is `.local/inputs`. The build checks pinned SHA-256 digests and stops on a missing or mismatched file. Obtain the exact inputs from the maintainer.

| Item | Purpose |
| --- | --- |
| IR-Sync.apk | Android companion for phone import. Use the verified, production-signed 1.2.1 APK (version code 4). |
| Microsoft.ML.OnnxRuntime.dll and System.Numerics.Tensors.dll | Managed cutout components. |
| onnxruntime.dll and onnxruntime_providers_shared.dll | Native x64 inference runtime. |
| u2netp.onnx | Cutout model embedded in the desktop executable. Converted independently from the original authors’ checkpoint. See [sources and changes](../tools/cutout/SOURCES.txt). |

The six inputs are provisioned separately. A source checkout by itself cannot reproduce the desktop binary. The manifest supplies integrity checks. Keep signing credentials and user profiles outside the tree.

## Build

Run from the checkout root.

```powershell
$env:IRReleaseInputs = "D:\IR-Inputs"
.\build.cmd
pwsh -NoProfile -File .\scripts\Build-Local.ps1 -Task Test
.\publish.cmd
.\run.cmd
```

- Web dependencies use the frozen pnpm lockfile with installation scripts disabled. NuGet and pnpm restore packages by default.
- For offline builds, set `IRNugetFeed` to a local NuGet source and `IRPnpmStore` to an already populated pnpm store. Append `-Offline` to the first three build and test commands. Online NuGet auditing is disabled in that mode.
- Tests cover web types and unit tests, bundling, the desktop build, preview isolation, lyrics, audio metadata, phone import, cache settings, diagnostics and update handling. Some fixtures require loopback network access.
- A local preview publish creates a new `release/local-<id>` and updates `release/current.txt`. For that preview, keep the marker, empty database, notices and native runtime directories with `IR.exe`. The `.tmp-test` directory contains local build and diagnostic material.
- Release notices are assembled from [the notice manifest](../scripts/ReleaseNotices.psd1).

## Media components

Use a trusted local FFmpeg and FFprobe pair in the same directory, version 5 or newer, with libx264 and AAC. If unavailable, setup or Preferences can offer a verified Windows x64 download. See [the media manifest](../eng/media.json). The optional installation stores the two executables under local application data without adding a global PATH entry. Android Debug Bridge import requires Android Platform Tools. Pair IR Sync only on a trusted network.

For the production core, use `./scripts/Build-Local.ps1 -Task Publish -Official` with the required inputs. Setup checks the protected production channel. The official portable archive contains `IR.Portable.ini` and no database. See [Windows distribution](WINDOWS-DISTRIBUTION.md).

## Window entry points

The build emits self-contained documents for the workspace and the viewer. The viewer entry imports the shared viewer, theme and font modules without booting the full workspace. Both documents pass the same single-file checks. The host falls back to the default document in a development build that supplies only that file.

## Comparing two builds

The script maps the checkout and random working directory to stable compiler paths. A pre-existing PathMap or a checkout path containing a comma or an equals sign keeps its original environment. With the same machine, toolchain and dependencies, publish two clean copies and compare IR.exe using Get-FileHash. Signing or changing the toolchain requires a separate check.

## Local checks before sharing

```powershell
node scripts/Check-Source.mjs
git diff --check
git status --short
```

Run these commands from a Git checkout. The first command inspects tracked and non-ignored untracked files on disk. `--json` includes file hashes and locations. Keep detailed reports outside the repository. Nothing is staged or sent. Review repository history, binary assets, signing, dependencies and distribution permissions separately. Never upload the profile or a populated preview directory. See [third-party components](../THIRD-PARTY-NOTICES.md).


## Viewer checks

With trusted FFmpeg and FFprobe available, run the built RI.SmokeTests.exe with --viewer-reuse in an isolated Windows desktop session. The test creates a new profile and synthetic files. It exercises prewarming, switching, full-resolution loading, resizing, fullscreen transitions and exclusive access to retired media. IR_TEST_VIEWER_SCALE can emulate WebView zoom at 1.25 or 1.5. Check real multi-monitor setups separately.


## Rebuilding U²-NetP

Use [the pinned conversion manifest](../tools/cutout/rebuild/provenance.json) and [the offline exporter](../tools/cutout/rebuild/export_u2netp.py) in a separate Python environment with [these versions](../tools/cutout/rebuild/requirements.txt). Obtain the original author checkpoint outside the repository. Run the script with the checkpoint and a new output path, then repeat with --check. The result must match eng/inputs.json. The desktop runtime does not require these tools.
