# Third-party components

See [desktop notices](docs/THIRD-PARTY-NOTICES.txt), [Android dependencies](android/IR-Sync/THIRD-PARTY.md) and [authors](docs/AUTHORS.txt). The build collects additional license files listed in scripts/ReleaseNotices.psd1.

## FFmpeg and FFprobe

The Windows installer and desktop app can optionally download two standalone executables from [Gyan](https://www.gyan.dev/ffmpeg/builds/), under the [included GPL v3 terms](docs/FFmpeg-LICENSE.txt). The ZIP and executable hashes are pinned in eng/media.json. The source repository does not include those binaries. Review the [upstream licensing guidance](https://ffmpeg.org/legal.html) and obtain the exact corresponding source, configuration and third-party build materials before distributing binaries.

## Release checklist

The U²-NetP ONNX graph is independently converted from the authors’ released weights. See [the source and modification notice](tools/cutout/SOURCES.txt). Training data is not included. Confirm applicable rights, Android signing and Windows distribution obligations before release. [Windows component terms](docs/WINDOWS-COMPONENTS.txt) apply to the two Windows SDK redistributables. No new license is assigned to Ray's artwork or application code by these notices.



[Windows distribution checklist / Windows 分发核对](docs/WINDOWS-DISTRIBUTION.md)
