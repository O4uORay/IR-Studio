# IR Studio — A Personal Media Workspace

[简体中文](README.md) · [User guide](docs/USER-GUIDE.en.md) · [Changelog](CHANGELOG.md) · [Build instructions](docs/BUILD.en.md)

**Windows x64　/　v1.0.0　/　English and Simplified Chinese**

Organize photos, videos and local music. Add tags and notes, or take a frame from a video and keep working on it. External files stay outside the library by default. Collect a file to find it later by tag or favorite.

![A night train in the standalone viewer](docs/images/viewer-en.jpg)

## Start with a copy

[Download v1.0.0 for Windows](https://github.com/O4uORay/IR-Studio/releases/tag/v1.0.0) · [Windows components](docs/WINDOWS-DISTRIBUTION.md)

Choose the Setup or Portable release asset. GitHub’s automatic source archives are for development.

1. Use Windows 10 version 2004 or newer on x64. Run Setup and review the application, data and cache folders. For the portable edition, extract the entire ZIP into a writable folder and open `IR.exe`. Keep `IR.Portable.ini` and all companion files. After you accept the component terms on first launch, IR Studio creates the library in `Data` beside the executable. The guide’s older reference to a hidden portable marker does not apply to this release.
2. Press `Ctrl+,` to open Preferences → About. Check WebView2 and Visual C++ runtime availability. For video editing or conversion, locate or install FFmpeg and FFprobe. They are optional downloads.
3. Drop a few copies from File Explorer, review the import and add a tag. Press `Ctrl+K` to search. To open files in IR by default, register Windows integration in About and choose the formats in Windows Default apps.
4. Open Notebook → Bookshelf for the illustrated guide. Try the [six-second edit](docs/USER-GUIDE.en.md#cut).

Review the Windows component terms before setup or repair, or at the first portable launch. A change of account, location or terms requires a new decision. Find the terms in Preferences → About → Privacy, licensing & credits. You can decline and exit. Uninstall is always available.

## View, annotate and adjust

Zoom, pan, crop and edit layers on one canvas. Send a capture from IR Snap to IR Prism for text, masks, color adjustments and background removal. Export a copy to share. Save a `.irprism` project to keep editing. A full project can contain the original image and hidden layers.

![Color controls in Prism](src/RI.DesktopHost/Assets/Guide/en-prism-2.jpg)

## Watch and edit

Choose episodes, audio tracks and subtitles. Send a frame to Prism or a range to IR Cut. Split and move clips, adjust audio and add subtitles. A `.ircut` project references source files. Back up both before moving them.

![Episode list and centered playback controls](docs/images/series-en.jpg)

![Timeline and clip controls in Cut](src/RI.DesktopHost/Assets/Guide/en-cut-2.jpg)

## Music, notes and phone import

Play local music, edit the queue and switch between the mini player and turntable. The workspace includes books, sketchbooks, notes and a calendar. [IR Sync](android/IR-Sync/README.md) transfers selected albums over unencrypted HTTP on a trusted LAN. Keep pairing codes private. **IR Sync 1.2.1 uses the release certificate. Back up before migrating from a test build.**

![Turntable and local lyrics](docs/images/music-en.jpg)

## Privacy and terms

Uninstall keeps user data. Check backups before moving files, permanently deleting items or clearing data. Private albums hide items without encrypting them. Keep profiles, raw projects and unreviewed reports out of public issues.

First-party code is [source-available](LICENSE) under Apache 2.0 with Commons Clause 1.0. [Creative use](COMMERCIAL.md) and [visual assets](ASSETS.md) are described separately. Third-party licenses apply separately. The desktop build needs [six external inputs](eng/inputs.json). APKs, model weights and inference binaries are excluded.

[Privacy](docs/PRIVACY.txt) · [Third-party notices](THIRD-PARTY-NOTICES.md) · [Feedback](CONTRIBUTING.md) · [Private security reports](SECURITY.md)

Designed & Developed by Ray

[Official project](https://github.com/O4uORay/IR-Studio) · [Contact and commercial licensing](mailto:O4uO127@gmail.com)

Copyright © 2026 Ray
