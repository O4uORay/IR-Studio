# IR Studio User Guide

[简体中文](USER-GUIDE.zh-CN.md) · **English** · [繁體中文](USER-GUIDE.zh-Hant.md) · [日本語](USER-GUIDE.ja.md)

> **IR Studio 1.2.2** · Windows x64 · 简体中文 / English / 繁體中文 / 日本語

[What’s new](#new-12)

<a id="guide-index"></a>

## Contents

- [First steps in IR Studio](#start)
  - [Install, unpack and launch](#setup)
  - [Open files with this copy of IR](#integration)
- [Organize and find assets](#library)
  - [Favorites, albums and duplicates](#albums)
  - [Moving, deleting and hiding files](#safety)
- [View images and video](#viewer)
  - [Annotate and reorder layers](#edit)
  - [Crop, add margins and resize](#canvas)
  - [Playback, episodes, audio and subtitles](#video)
  - [Keep a frame or a short clip](#video-tools)
- [IR Prism · Open and save](#prism)
  - [Basic color and comparison](#basic)
  - [Isolate one color with HSL](#hsl)
  - [Layers and local edits](#prism-layers)
  - [Cut out a subject and refine edges](#cutout)
- [IR Cut · Make your first edit](#cut)
  - [Split, move and trim](#cut-edit)
  - [Cut shortcuts · Timeline and projects](#cut-keys)
  - [Cut shortcuts · Tools and properties](#cut-tools)
  - [Effects, transitions and masks](#effect)
  - [Exercise · Fade in a title](#cut-keys-motion)
  - [Audio, waveforms and subtitles](#cut-audio)
  - [Export video, audio and transparency](#export)
  - [Projects, offline media and recovery](#cut-recovery)
- [Local drafts and saving](#drafts)
  - [Format conversion and batch work](#forge)
- [Music, queues and lyrics](#audio)
- [Capture, annotate and pin](#snap)
- [Quick notes, books and reading](#notes)
  - [Write, illustrate and annotate a book](#book-edit)
- [Journal, events and reminders](#journal)
  - [Island and desktop widgets](#island)
- [Sketchbooks, brushes and layers](#draw)
- [Import from a phone](#phone)
- [Generation details and ComfyUI](#comfy)
- [AI assistant and external connections](#ai)
- [Appearance and keyboard preferences](#look)
- [Backups, migration and cache](#storage)
  - [Update or change locations](#updates)
- [Troubleshooting and feedback](#help)
- [Editor appearance in 1.2.2](#new-12)

<a id="start"></a>

## First steps in IR Studio

For a first try, make a folder with copies of a few photos and a short video with sound. You can use these copies to practice organizing, adjusting color and editing a sequence.

In the app, expand Notebook in the sidebar and open Bookshelf to find this guide. Select a chapter in Contents. On a narrow window, open Contents first. Click an illustration to enlarge it and press Esc to close it. Use Bookshelf at the top left to return.

Press Ctrl+F to find text. Enter moves to the next match and Shift+Enter to the previous one. Try “ripple delete”, “drafts” or “no sound”. Use the language button at the top of the reader to choose a reading language.

<a id="setup"></a>

### Install, unpack and launch

Use the installer for a regular installation. Review the destination and shortcuts. Check data and cache locations in the advanced options if needed. If a runtime is missing, review its name and source and follow the installer prompts. Check your connection if a download fails. Avoid replacing system files manually.

For a portable copy, extract the entire archive to a folder you can write to and run IR.exe there. Keep IR.Portable.ini, Models and Licenses together. On first launch, the app creates its Data folder here after you accept the component terms. Moving only the executable can leave required resources behind. A blank library after switching copies may mean you opened a different data folder.

Press Ctrl+, to open Preferences after launch. In About, check the version and media tools. Prepare FFmpeg and FFprobe before trying video editing. If you have them already, use Scan or Choose trusted folder first.

<a id="integration"></a>

### Open files with this copy of IR

Select file registration during setup or go to Preferences → About → Media tools & Windows integration. After registering, choose Default apps and assign individual file types in Windows. To try one file, use Open with in File Explorer.

If an older copy owns the entries, make sure you intend to keep the current folder. Choose Switch to this copy to update the IR open and edit commands. Windows manages other app defaults. If a conflict appears, rescan and verify the old program path.

Opening a file from Explorer normally just displays it. To keep a library reference, use the ellipsis menu and choose Add to IR by reference. Hold Shift when opening to use a separate window. The palette button controls light and dark modes, the background and fixed or overlay toolbars.

<a id="library"></a>

## Organize and find assets

1. Use Asset folders or Add to select your practice folder. Review the preview, filters and destination before confirming. After the progress indicator finishes, check names and counts in All assets.

2. Select a photo and press `]` to open the inspector. Add a memorable tag, a note or a character. Press Ctrl+K and search for the tag. To locate the original, open its folder from the context menu.

3. Choose images, video or audio, then narrow the results by sorting and filtering. Adjust the card size with the zoom slider or switch to list view for filenames and details. If something is missing, clear the search and filters and check the source folder and drive.

<a id="albums"></a>

### Favorites, albums and duplicates

Add frequently used pictures to Favorites. To group items from different folders, create an album, Ctrl-click the items and use the context menu to add them. Removing a reference from an album leaves other album memberships intact.

Right-click a picture to find similar images, or open Smart deduplication from the sidebar menu. Adjust similarity and compare fine detail, dimensions and paths at high resolution. Similar pictures can be different revisions. Review the list before deciding which to keep.

Lists may include paths and generation information. Review them before sharing. Generating a list alone leaves the files in place.

<a id="safety"></a>

### Moving, deleting and hiding files

Right-click an item to remove it from the gallery, or move a batch to the IR trash. The source files stay on disk. Select an item in Trash to restore it to the gallery. Check counts and folders before a batch operation.

A command that sends a file to the Windows Recycle Bin acts on the disk file. Check which projects use it first. Restore it from Windows, then verify its original location and the library. Permanent deletion bypasses the Windows Recycle Bin. IR and a database backup cannot recover the original.

For a move, copy the sources first and check their references in the affected projects. Handle the old files only after checking the new copies. Avoid moving media during editing or saving.

A private album hides items from ordinary library views. It does not encrypt files. Protect originals, exports, backups and copies inserted in other projects separately. Before sharing your screen, check Explorer, recent items and other open windows.

<a id="viewer"></a>

## View images and video

Double-click the body of a card to open the viewer. A single click on the center play control plays a video in its card. To stay in the workspace, change the image and video opening preference under Preferences → Appearance.

Drag a blank part of the title bar to move a separate window. Double-click it to maximize or restore. Drag an edge to set the size IR will remember. Windowed full screen hides controls inside the window. F11 fills the display. Esc steps back through these modes.

When viewing an image, use ← or → to browse and B to cycle backgrounds. The caption shows original file information. The footer shows the edited canvas size. Choose Annotate or Color to open the same canvas with Layers, Style, Color and Layouts on the right.

<a id="edit"></a>

### Annotate and reorder layers

Pick an ellipse or arrow and drag on the picture. Hold Shift to constrain proportions or angles, or Alt to draw from the center. Select Text, click on the image and type a title. Use Style to adjust the font, outline and color.

Use Image to add a second picture, or drop or paste it onto the canvas. The top row in Layers appears in front. Drag a row or press `Ctrl+[` to lower it and `Ctrl+]` to raise it. You can also reorder the original. If an overlay disappears, temporarily hide the opaque layer above it.

Click to select and double-click to open properties. Ctrl-click adds to the selection, Shift-click selects a range and Ctrl+A selects editable objects. Locks and original-layer protection restrict deletion. Ctrl+D duplicates. Ctrl+X cuts, Ctrl+C copies selected layers and Ctrl+V pastes. To copy the merged result, use Copy in the toolbar.

Delete or Backspace removes selected objects. In a text box, these keys edit text. Nudge with the arrow keys or hold Shift for ten pixels at a time. Ctrl+Z undoes. Ctrl+Y or Ctrl+Shift+Z redoes.

<a id="canvas"></a>

### Crop, add margins and resize

Use the wheel to zoom. Hold Space and drag with the left button, or drag with the middle button, to pan. Ctrl+0 fits the canvas and Ctrl+1 shows actual pixels. Tab hides or restores editing tools. Zoom changes the view only.

To trim an edge, choose Crop on the left. Select a ratio and drag the frame or handles. Enter or Finish crop applies the crop. Esc or Cancel restores the previous state. Reset expands the frame to the whole canvas.

To add space below a picture, press Ctrl+Alt+C and increase the height while keeping the width. Choose the top-center anchor to hold the picture at the top. Choose transparency or a fill color and apply.

To reduce the finished file, press Ctrl+Alt+I to set output dimensions. Keep the aspect ratio locked and enter a width to calculate the height. Use PNG for transparency. JPEG fills transparent areas with white. Export under a new name and open the result to check detail.

<a id="video"></a>

### Playback, episodes, audio and subtitles

Space plays or pauses. ← and → seek five seconds. D and F step back and forward by a frame. X slows down, C speeds up and Z restores normal speed. PageUp and PageDown or `[` and `]` move between episodes. Use the list button on the bottom bar to open or close the queue.

To play this video on speakers while other apps stay on headphones, use the arrow beside volume and select an output. Another file follows the system default again. For a different spoken language, select an audio track in Playback tools. Allow time to prepare an alternate track.

If captions are missing, open subtitle settings from the bottom bar and load a local file. Playback tools also let you choose embedded text captions, a second track or a timing offset. Image-based subtitles require additional decoding. Intro and outro rules apply to the folder, so check one episode first.

<a id="video-tools"></a>

### Keep a frame or a short clip

Press S to capture the current frame. Right-click the video or use the bottom ellipsis to open playback tools. For a GIF, set points A and B, preview the loop and export. GIF has no audio.

In Playback tools → Clip, send a single frame to Prism. To continue editing, set a start and end and send that range to Cut. To share just the clip, save an MP4. This re-encodes the chosen audio and video without external captions.

<a id="prism"></a>

## IR Prism · Open and save

Right-click a picture in the gallery and choose IR Prism, or press E while viewing an image. Crops, color changes and layers can carry over. Check Layers on the left and the target above the effect chain before applying adjustments.

Prism starts in dark mode unless you chose a light or dark theme in an earlier version. Open IR Prism → Appearance in the upper left and choose Follow IR Studio, Light or Dark. The sun and moon buttons in the upper right switch to a fixed light or dark theme.

Ctrl+S saves editable settings in a local project. Open the same source to continue. To move the project, open the IR Prism menu at the upper left and export a complete project with the original. An .irprism package can include the source image, hidden layers and LUTs. Review it before sharing.

For a finished image, choose Export and give the PNG a new name. Open the result to check size, transparent edges and text. A flattened image cannot restore the original layers.

![IR Prism · Open and save](../src/RI.DesktopHost/Assets/Guide/en-prism-1.jpg)

<a id="basic"></a>

### Basic color and comparison

Select Original and add Basic from Effects. For a backlit photo, raise exposure a little to reveal shadows, then lower highlights to preserve detail in the sky. Nudge temperature and check whether white objects look neutral.

Hold Y to see the original and release to return. Backslash toggles comparison. Press 0 to fit or 1 for actual size. Hold Space to pan and use Tab to hide or show panels. These are plain number keys in Prism and Ctrl+0 or Ctrl+1 on the viewer canvas.

![Basic color and comparison](../src/RI.DesktopHost/Assets/Guide/en-prism-2.jpg)

<a id="hsl"></a>

### Isolate one color with HSL

Use the plus in the effect chain to add HSL. Start with blue and adjust saturation and lightness. A color adjustment can change both sky and water, so check the whole picture. Use a mask to limit the area.

Use the eye on a node to compare its effect. Select Basic again to revise exposure. Ctrl+Z undoes and Ctrl+Shift+Z redoes. To remove one effect, make sure the effect node has focus before deleting.

![Isolate one color with HSL](../src/RI.DesktopHost/Assets/Guide/en-prism-3.jpg)

<a id="prism-layers"></a>

### Layers and local edits

Open Layers and select an object. Drag a row to change stacking order. An opaque original at the front may cover lower layers. Change the upper layer’s opacity or blend mode to let lower layers show through. Ctrl+J makes a duplicate before major edits.

With a movable picture, text or shape layer selected, press Ctrl+T for Free transform. C starts a crop. Enter applies it and Esc cancels. P opens the pen and B the brush. In a text field, copy, paste and delete act on the text.

<a id="cutout"></a>

### Cut out a subject and refine edges

Choose a still image with a clearly defined subject. Start Cutout and let the mask finish. Zoom in on hair, fingers and clothing. Restore missing foreground and erase leftover background. Check the result against both light and dark colors.

Export PNG for transparency and avoid adding an opaque background. Keep the project for later refinements. If cutout is unavailable, check the installation and model components, then try a smaller still image.

<a id="cut"></a>

## IR Cut · Make your first edit

Start with a copy of a video that has sound and lasts at least ten seconds. Right-click the gallery card and select Cut, or click Cut in the player caption. In Cut, press Ctrl+I or use the library in Project. Skip insertion if the timeline already has your clip.

Cut starts in dark mode. To keep a dark timeline while browsing a light gallery, choose IR Cut → Appearance → Dark in the upper left. Click the sun in the upper right to switch to Light or the moon to switch to Dark. Choose Follow IR Studio in the menu to match the main window again. The media picker opened from Cut uses the same theme as Cut.

1. Project lists available media. The timeline below controls playback order. Drag the video onto an empty track, or place the playhead at the start and click a project item to insert it. Click the time ruler to seek and press Space to preview.

2. Open Sequence settings above the timeline. Name the project and sequence, then choose dimensions and frame rate. For this exercise, try 1920 × 1080 at 30 fps. Apply and press Ctrl+S to save an .ircut project.

3. Select the video, place the playhead at two seconds and press Ctrl+K. Move to eight seconds, select the clip containing that point and press Ctrl+K again. You should now see three clips.

4. Select the middle clip and press Ctrl+Alt+B. The work area should run from two to eight seconds. Press Ctrl+E and choose Work area for a roughly six-second export. You can review that section while keeping the other clips intact.

![IR Cut · Make your first edit](../src/RI.DesktopHost/Assets/Guide/en-cut-1.jpg)

<a id="cut-edit"></a>

### Split, move and trim

The playhead marks the current time. A clip begins at its in point and ends at its out point. Drag the middle to move the whole clip or an edge to trim its source range. Hold Alt temporarily to bypass snapping.

Ctrl+K splits at the playhead. Leave at least one frame on each side. If nothing is selected, several unlocked clips crossing the playhead can split. For a single edit, select the target first and check any linked audio.

A regular deletion leaves a gap. Ripple delete shifts later clips on affected tracks. Check subtitles, voice and other tracks for sync before and after the cut. Press Ctrl+Z if the result is wrong.

If a move fails, check track locks, overlaps, links and the available source duration. Before replacing media, save a project copy. Afterward, check the source offset, duration, transforms and audio.

<a id="cut-keys"></a>

### Cut shortcuts · Timeline and projects

These are the defaults. Click the timeline or select a clip first. Leave text and numeric fields, font lists and dialogs. For customized keys, see Preferences → Shortcuts → Editors.

Ctrl+O opens a project. Ctrl+I imports media. Ctrl+S saves. Ctrl+Shift+S saves a project copy. Ctrl+E opens Export sequence.

Space plays or pauses. Hold Space and drag to pan. J plays backward, K stops and Shift+L plays forward. L on its own is an audio control.

← or PageUp steps back one frame. → or PageDown advances one. Shift+PageUp and Shift+PageDown move ten frames. I and O jump to the start and end of a selected clip or subtitle.

`[` and `]` move a clip so its start or end lands at the playhead. `Alt+[` and `Alt+]` trim the corresponding edge instead. Ctrl+K splits.

B sets the work-area start, N sets the end and Ctrl+Alt+B fits the area to the selection. Drag the bar to move both ends together or double-click to reset. Numpad * adds a marker.

Ctrl+X cuts, Ctrl+C copies, Ctrl+V pastes at the playhead and Ctrl+D duplicates. Delete or Backspace removes the selection. Shift+Delete or Shift+Backspace performs a ripple delete. Ctrl+Shift+X ripple-deletes selected clips.

Ctrl+Z undoes. Ctrl+Shift+Z redoes. In Cut, Ctrl+Y creates a solid layer. Delete and Copy can act on selected keyframes first. Press Esc to clear the key selection and click the intended clip.

<a id="cut-tools"></a>

### Cut shortcuts · Tools and properties

V selects, H pans, Z zooms, Y adjusts the anchor point, W rotates and C chooses the razor. Q selects a shape tool. Press Q again to cycle shapes. G chooses the pen and Ctrl+T selects text. Ctrl+Y adds a solid and Ctrl+Alt+Y adds an adjustment layer. Ctrl+Shift+H toggles the control box.

Select a clip. P shows position, S scale, R rotation, A anchor point and T opacity. E reveals effects. U shows animated properties. Tap U twice quickly for modified properties. With properties open, hold Shift and press another property key to add or remove it from view.

M shows the mask. Tap M twice quickly for all mask properties. F shows feathering. Create a mask first. For a clip with sound, L shows audio level. Tap L twice quickly to toggle its waveform.

With keyframes selected, use F9 for ease in and out, Shift+F9 for ease in and Ctrl+Shift+F9 for ease out. Shift+F3 toggles the graph editor.

<a id="effect"></a>

### Effects, transitions and masks

Select a clip, open Effect controls on the left and add an effect or preset. Scrub through the start, middle and end. To affect just a few seconds, split out that section first.

For a dissolve, put two visual clips end to end on the same track. Select the second clip. Open Transition in Properties, choose the dissolve and set its duration. If the option is disabled, zoom in and check for a gap.

Shape mode adds a graphic. To reveal only part of a picture, select a visual clip, switch to mask mode and draw the region. Use Edit mask to refine its bounds, then check feathering and inversion.

![Effects, transitions and masks](../src/RI.DesktopHost/Assets/Guide/en-cut-2.jpg)

<a id="cut-keys-motion"></a>

### Exercise · Fade in a title

1. Place the playhead over visible footage. Press Ctrl+T and add a title in the preview. Set the font, size and position. Make the title clip at least two seconds long.

2. Select the title clip and press I to go to its start. Set opacity to 0% and use the stopwatch beside the property to enable keyframes. Move ahead one second and set opacity to 100%. Press T and check for a diamond at each time.

3. Play from the start of the clip. For a gentler change, select adjacent keys on the same property, choose an easing curve in Curves and apply it.

The diamond adds or removes a key at the current time. Clicking an active stopwatch removes animation for that property and keeps its current value. Press Ctrl+Z to undo a mistake.

<a id="cut-audio"></a>

### Audio, waveforms and subtitles

Select a video with sound or an audio clip. Adjust level, pan and fades in Properties. Reduce the clip level if it is too loud. To edit sound separately, choose Separate audio on the timeline. Check the original audio, links and sync afterward.

If there is no sound, confirm the source has audio, the clip is audible and track M is off. Check whether another track is soloed with S. Check the monitor level too. Export a short test to distinguish a muted preview from a silent output.

Choose Subtitles to add a caption or use Import SRT at the bottom of Project. Imported cues join the existing track, so importing twice can create overlaps. Select a cue to check its text, timing, font, outline and background.

Use Export SRT to deliver a separate subtitle file. SRT mainly keeps words and timing. Keep the project for fonts, styling and layout. After moving to another computer, check font substitutions and line breaks.

<a id="export"></a>

### Export video, audio and transparency

Press Ctrl+E for Export sequence. For everyday sharing, try Video & images, MP4, H.264 / AVC, Sequence size and Match sequence. Choose a quality setting, enable Include audio and choose a destination.

Entire sequence includes the full edit. Work area uses the interval set with B and N. The selected time span combines all active tracks in that interval, including other visuals, captions and sound. To isolate selected audio, switch to Audio only and choose only the selected clips’ sound.

For transparency, try QuickTime MOV with ProRes 4444 or a PNG sequence. Keep opaque backgrounds out of the composition. A PNG sequence creates a folder ending in -frames. GIF and PNG sequences have no audio.

Export a few seconds first. Check the first and last frames, subtitles, framing, transitions and sync. Open the result in a separate player for a final check. Save an .ircut project to retain the editable version.

![Export video, audio and transparency](../src/RI.DesktopHost/Assets/Guide/en-cut-3.jpg)

<a id="cut-recovery"></a>

### Projects, offline media and recovery

A Cut project references its media. When moving an .ircut file, also take the original media, external LUTs and linked resources. If an item is offline, click it in Project to relink it. Verify the replacement’s length and content before saving a project copy.

When you close or switch away from unsaved edits, IR tries to keep a local draft. Open Cut and click the archive icon at the top. Find the matching name and time in Local drafts and choose Restore. Check the timeline and linked media before using Ctrl+Shift+S to save a copy.

If a recovery copy appears after an interruption, restore it and check the most recent cuts and keyframes. If an edit could not be backed up, choose Keep editing. Check free space and the draft limit or save the project directly. A rendered video cannot replace a project backup.

<a id="drafts"></a>

## Local drafts and saving

Zoom and pan need no save. The image viewer tries to keep edits locally as you work, change pictures and close the window. Reopen the same source revision to continue. To start over, choose the ellipsis → Restore original. This clears the current viewer draft, so export any result you want first.

Open Local drafts from the viewer ellipsis, the IR Prism menu or the archive button at the top of Cut. Each view lists drafts for that tool. Check the name and time before restoring. Deleting an older draft requires confirmation.

Drafts in the same profile share a limit of 128 MB by default. Change it in the draft list. The limit counts edit records, excluding source media, linked pictures and the Cut recovery file. Reaching it does not erase other drafts.

If writing fails or another window has changed the file, keep editing and save a copy or project. Avoid overwriting from several windows. Drafts depend on the local profile. Save your work and sources separately before uninstalling, clearing user data, changing computers or switching versions.

<a id="forge"></a>

### Format conversion and batch work

Right-click a picture and open Forge. Choose media conversion or batch compression. Test the format, dimensions, quality and destination on one or two items first. Check transparency before processing a large batch.

Review skipped items and failures. Image conversion may remove camera and generation metadata. If you need the prompt later, keep the source with its original metadata. Video and audio formats depend on the available media tools.

<a id="audio"></a>

## Music, queues and lyrics

Play from an audio card or use Play next and Add to queue on its context menu. Select a playback mode and inspect the current track and queue in the music player. Ctrl+Shift+M toggles the music player in the gallery.

To organize albums, add tracks to Music. Open Artists and albums to check artist names, album titles and covers. Playing a full album can replace your queue.

Local, embedded and cached lyrics can work offline. If a match is missing, check the title and artist before choosing an online lookup. It sends your query to a provider. For timing issues, check for a live version, a cover or a different recording length.

In Preferences → General → When closing IR, choose whether to quit, minimize to the system tray or stay in the tray only while music is playing. You can also reach this setting from Music & tray → Go to General. To quit just this once, right-click the IR icon in the Windows notification area and select Quit IR.

<a id="snap"></a>

## Capture, annotate and pin

Choose Preferences → Capture & pin → Capture now. Select a window or drag out a rectangle. Add arrows, text or numbers before saving, copying or pinning the result. Esc leaves the current capture action.

IR Snap picks up the main window’s current theme when it starts with IR Studio or reconnects. When running on its own, Snap follows the system theme.

Use the clipboard pin command for an image you have already copied. In the gallery, right-click a picture to pin it to the desktop. Send a capture to IR Prism to continue with layers. Some blur and mosaic edits become part of the background, so check them first.

If a shortcut fails, try Capture now to distinguish a capture problem from a key conflict. Check your assigned keys and other capture utilities. Before sharing, cover sensitive areas with opaque shapes, export a flattened image and reopen it for inspection.

<a id="notes"></a>

## Quick notes, books and reading

Open a quick note and double-click a blank area to add text. Insert pictures from your computer or library. Drag corners to scale and hold a corner to rotate. Select an object and press Delete to remove it. Add follow-up tasks to the checklist.

To move notes, select shareable notes and export an .irnote file. Private notes and certain references are excluded. After importing, check the notes, pictures and tasks.

Create a book on the Bookshelf or import local TXT and Markdown text. Reading settings offer spreads, single pages and continuous scrolling. In paged mode, Ctrl+G goes to a page and the arrows or PageUp and PageDown turn pages. Use the bookmark button to save your place.

<a id="book-edit"></a>

### Write, illustrate and annotate a book

Enter Edit. Type `#` and a space at the beginning of a line, then the heading. For deeper levels, start with `##` or `###` followed by a space. Use Contents to check navigation. Ctrl+F searches the book and Enter advances to the next match.

Place the caret in the text and paste a screenshot or insert a picture from disk or the library. Free stickers can move, scale and rotate. Inline illustrations flow with the text. Test a single picture before changing the layout.

Annotate with a pen and press Esc to leave drawing mode. Try pressure settings in Preferences → Pen & ink. Transfer the book as an .irbook file, then import it into another profile and check the text, pictures and handwriting.

<a id="journal"></a>

## Journal, events and reminders

Choose a date in Journal. Write a log for that day or create an event with a time and reminder. Save and return to the day to check the calendar and list. When searching, check both the date and text.

For quick capture, enter a short event with a date and time. Check the suggested date and time before organizing the list. Review each row, deselect anything you do not want and confirm to save. Use manual entry if the parser misses a detail.

If a reminder is missing, verify the saved event, time and reminder setting, then check that IR is still running. Do not rely on a reminder after quitting the app or shutting down the computer.

<a id="island"></a>

### Island and desktop widgets

Open Desktop widgets to add the Island, calendar, events, tasks, notes, anniversaries or a countdown. Move a widget before locking it. Unlock it in the manager or tray menu if dragging is disabled.

Hover over the Island to expand it. The × at the right hides the Island alone, even when locked. Finish any pending edit first. Reopen it from Desktop widgets.

Events, notes and track information may appear on the desktop. Hide unnecessary widgets before presenting or sharing your screen.

If you keep desktop widgets open when closing the main window, IR stays in the tray while any widget is visible, even without music playing. To close the widgets with IR, select Quit IR Studio completely in Preferences → General. If it was already selected before upgrading, select it again to confirm. IR keeps your widget layout and preferences.

<a id="draw"></a>

## Sketchbooks, brushes and layers

Open Sketchbooks, create a sketchbook and choose the page size. Try a few strokes and check pressure, size, color and opacity. If pressure does not respond, check Windows Ink, the tablet driver and the test area under Pen & ink.

Use separate layers for line art, color and shadows. Before painting, check that the active layer is visible and unlocked. Lower its opacity and try different blend modes. Use Ctrl+J to duplicate a layer for experiments and Ctrl+T for Free transform.

The default keys are B for the previous brush, E for the eraser, H for pan, I for the eyedropper and G for fill. Press 0 to fit. Check the editor shortcuts for your current bindings.

Export PNG saves a rendered image of the current page. Choose Export project and check the page range to retain layers, strokes, masks and pictures in an .irart file. Inspect hidden layers before sharing a project.

<a id="phone"></a>

## Import from a phone

Open phone import and check the destination and free space. Start with a small album. Check the number of local files, their dates and their contents. Keep the phone unlocked and connected during the transfer.

For a wired transfer, use a data-capable USB cable. Unlock the phone and select File transfer or MTP as its USB mode. Refresh the device list, choose the phone and scan albums. If the phone is missing, check the USB mode, cable and port.

For IR Sync, connect both devices to the same trusted local network. Use the mobile app download command to get the Android installer. Once installed, return to the connection QR code and scan it with IR Sync, then choose albums. The download and pairing codes serve different purposes.

IR Sync uses unencrypted HTTP on the local network. Keep QR codes private and avoid transferring personal photos on public networks. Stop receiving when finished. For ADB, authorize only a trusted computer. Wireless pairing and connection can use different ports.

After a disconnection, inspect completed files, scan again and review pending items. Keep the originals on the phone until you have verified an independent backup.

<a id="comfy"></a>

## Generation details and ComfyUI

Select an image, video or audio file in your library. IR reads ComfyUI generation data locally, such as nodes in an original PNG or a workflow stored in media tags. The inspector on the right shows the fields it can identify.

Copy either prompt or copy both together. Compare the model, LoRAs, seed, steps, CFG, sampler and scheduler when present. Click Find beside a LoRA name to see other images in your library that use it.

If the section is missing, check the original file. Screenshots, compression, conversion and export options may strip metadata. Ordinary titles, artists and album art do not count as generation data. Some formats and custom nodes are unsupported.

Use the ComfyUI workspace to organize prompts, workflow JSON, LoRAs and base models. Inspect nodes, paths and text before saving a workflow. Remove private information before sharing. The destination environment still needs the corresponding models and nodes.

<a id="ai"></a>

## AI assistant and external connections

Open Preferences → AI & MCP and check the client and connection. For a first trial, select one non-sensitive image and set the scope to Selection only. Review the material and text before continuing.

Image analysis requires model access to library tools and permission to read thumbnails. Clients may send previews to cloud services. Disable unnecessary connections for local organization. Check the account, access scope and possible charges before using an external provider.

Review proposed organization changes in IR. Check all affected items before confirming. Enable the MCP server only when an external client needs it, then disable the server and any unnecessary permissions when done.

<a id="look"></a>

## Appearance and keyboard preferences

Press Ctrl+, for Preferences. Change the theme, background, fonts and motion in Appearance. The viewer has its own appearance options. Check whether it follows IR if the tones differ.

In the gallery, Ctrl+K searches, Space opens the selection and Tab toggles immersive mode. `[` and `]` toggle the left and right drawers. Backslash toggles both. Ctrl+Shift+N toggles Notebook.

Search Shortcuts by action and choose the relevant editor or page. Use the recording control, press the new combination and resolve conflicts before testing. Export the existing scheme where available. If a key does nothing, leave text fields and dialogs and check the active tool and focus.

<a id="storage"></a>

## Backups, migration and cache

Source media means your pictures, audio and video files on disk. The database holds the index and organization records. Preview cache speeds up browsing. Projects retain edits or references to media. A finished export usually contains only the rendered picture or sound.

1. Open Preferences → Backup → Create backup and note its location. A database backup excludes original media. Copy source folders separately and keep their structure.

2. Review local drafts and save projects you want to keep. Check your .irbook, .irnote, .irart, .irprism and .ircut files, along with source videos, fonts and LUTs used by Cut.

3. Quit IR fully before copying its data directory. Test a copy in the destination and verify that projects open and linked resources resolve. Do not overwrite a live database with an older file.

Library preferences show the current cache path. The first browse after clearing cache may be slower. Use the in-app cache controls when space runs low. Keep data, drafts, project assets and database folders intact.

<a id="updates"></a>

### Update or change locations

Check the installed version in Preferences → About. Check for updates queries public releases on GitHub. A daily check is optional. When opening Releases, verify the version, back up your data and exit IR before installing.

If offline or rate limited, retry later and continue with local features. If an upgrade opens an empty library, verify which IR copy and data folder are active, then check drives and media paths. Keep the old copy until verification is complete.

<a id="help"></a>

## Troubleshooting and feedback

An image won’t open or export? Check the source, destination permissions and free space. Try a new filename. For a large image, test smaller output dimensions. For transparency, check both the format and bottom layer.

Audio plays with no picture, or editing fails? Verify FFmpeg and FFprobe in About. Try a compatible copy in Playback tools. Long videos take additional time and storage. Relink offline project items before continuing.

Missing or outdated guide? Use the restore guide command in Preferences → About. The current book is kept as a copy and a fresh guide is placed first on the Bookshelf.

If a problem persists, note your version, steps, expected result and what happened. Create a local diagnostic report in About, then inspect it before deciding whether to send it. Contact the author or report an issue. Remove private paths, accounts, QR codes, tokens and personal media before posting publicly.

<a id="preview-12"></a>
<a id="new-12"></a>

## Editor appearance in 1.2.2

> New features and upgrade guide

Keep the gallery light and the timeline dark. IR Cut and IR Prism now remember their themes separately. Both default to dark mode. If you already chose a theme in Prism, it carries over when you upgrade.

Click the editor name in the upper left and open Appearance. Choose Follow IR Studio, Light or Dark. The sun or moon in the upper right switches to a fixed light or dark theme.

The media picker opened from Cut follows Cut’s theme. IR Snap now picks up the main window’s theme when it first connects or reconnects.

**Highlights from 1.2.1**

A white cat with a violet tail now marks the Windows app. The inspector and gallery move together. Scroll through notes and lyrics without moving the gallery.

Open the IR Studio User Guide on the bookshelf. Choose a language or jump to the ComfyUI chapter. Unedited copies of the guide display the revised text. Books with your own edits or annotations are preserved.

Select an image, video or audio file with embedded ComfyUI data. The inspector shows available prompts, models and sampling settings. IR reads the file locally without connecting to ComfyUI.

### Import files and folders together

In Add assets, choose files or folders. Click anywhere on a row to select it, or double-click a folder to open it. Choose whether to include subfolders. Preview the selection to exclude individual files. If the selection stays the same, going back and adding directly keeps those exclusions.

Add directly to close the picker and follow the scan and import at the top of the window. Cancelling stops further work and keeps batches already imported.

### Use the radial menu and photo wall

Tap the middle mouse button on an asset, then click a command. Or hold the button, move toward a command and release. An empty area has a different set of actions. Click the center or press Esc to cancel. Choose a gesture or key in Preferences → Shortcuts.

On the 3D photo wall, click an image for a quick view. Zoom with the wheel, drag to pan and press 0 to reset. Double-click the image card for the full viewer. Click an audio or video card to play it in place. Expand the controls at the top right to adjust the view.

### Review duplicates before removing them

Start with identical files, then review visually similar images. Choose the two versions to compare, zoom together and check resolution, folder and generation metadata. You can override the suggested keeper or ignore a group.

Review and confirm the list even after a bulk selection. Moving an item to IR Trash hides it from the library. The original stays on disk and still occupies the same space.

### Read in a narrow window or change languages

Choose Simplified Chinese, English, Traditional Chinese or Japanese in Preferences → General. This is also where you choose what happens when you close the main window. In a narrow reader, use the contents button to choose a chapter. Press Esc to dismiss the panel.

### Choose the tools you use

Enable the AI assistant and MCP or desktop widgets and the Island separately. Check the provider and access permissions before sharing media with an external model. Prism and Cut load on first use.

### Upgrade and uninstall

To upgrade from 1.0.0, 1.2.0 or 1.2.1, back up your data and originals, exit IR completely, then run Setup at the existing install location. No uninstall is needed. For Portable, keep the old folder and extract the entire new archive into another writable folder.

Download updates from GitHub for this release. Uninstall keeps data by default. Full removal permanently deletes the entire installation folder. Move personal files out first. External data and cache folders are removed only if explicitly selected.

[Back to contents](#guide-index) · [IR Studio](../README.en.md)
