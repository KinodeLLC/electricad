# ElectriCAD 0.9.16 feature guide

These 56 controls and workflows were added in 0.9.16. Open the command palette
with **Ctrl+Shift+P**. The Git panel's **⋯ More** button contains its advanced
tools. The device button at the top opens the device manager and serial tools.

## Editor and tabs (17)

1. Trim trailing spaces and tabs from a document.
2. Add a missing final newline.
3. Collapse runs of extra blank lines while keeping the file's line ending.
4. Convert leading tabs to spaces.
5. Convert leading spaces to tabs.
6. Convert a document to LF line endings.
7. Convert a document to CRLF line endings.
8. Reverse selected lines.
9. Remove duplicate selected lines.
10. Insert the current timestamp at the cursor.
11. Copy a file path relative to the project.
12. Copy the active file, line, and column as one location.
13. Copy selected code as a fenced Markdown block.
14. Close tabs to the left of the active tab.
15. Close tabs to the right of the active tab.
16. Move the active tab left.
17. Move the active tab right.

Editor commands preserve undo history. Closing several tabs asks before
discarding unsaved work and stops if you cancel. The palette also exposes
Monaco's format selection, matching words, selection expansion, folding, and
block comment actions.

## Git (18)

1. List repository tags.
2. Create an annotated tag.
3. List stashes.
4. Save working changes in a stash.
5. Apply a stash while keeping it.
6. Pop a stash after confirmation.
7. Browse the active file's commit history.
8. Browse tracked files.
9. Search tracked file contents.
10. Search commit messages.
11. View working and staged diff statistics.
12. Compare two branches.
13. List linked worktrees.
14. Add a named remote.
15. Remove a remote after confirmation.
16. List remote branches.
17. Find branches containing a commit.
18. Ask Git which ignore rule matches a file.

The Git panel can point at the current project or another local repository.
Its hosting picker accepts GitHub, GitLab, Bitbucket, or a custom remote URL.
These commands use Git for Windows and the credentials already configured on
the computer.

## Devices and serial (18)

1. Give a device a nickname.
2. Mark a device as a favorite.
3. Hide a device from the picker without forgetting it.
4. Set a device's preferred baud rate.
5. Set a device's preferred line ending.
6. Auto-open that device's serial port when it connects.
7. View first-seen, last-seen, and connection history.
8. View USB VID/PID, manufacturer, serial number, and board target.
9. Rescan devices on demand.
10. Forget a device and its saved preferences.
11. View received and sent byte and line counters.
12. See live receive and send rates in the status bar.
13. Reset the serial counters.
14. Record a live serial session as text.
15. Record a live serial session as CSV.
16. Record a live serial session as JSONL.
17. Read serial control line signals.
18. Flush pending serial input.

Open the device button, then **Manage devices…** to set preferences. Choose
**Serial port tools…** to inspect counters, record, stop recording, read
signals, or flush input. The app remembers profiles by USB identity where a
device provides one; otherwise it uses the port and device ID.

## Inspection (3)

1. Inspect a firmware image's format, size, SHA-256, and format-specific data.
   Intel HEX inspection checks record checksums and shows address gaps; UF2
   reports blocks and payload range; ELF reports word size and machine code.
2. Compare two firmware images by size, SHA-256, changed byte count, and first
   different offset.
3. Run a project health report for the manifest, selected board, file types,
   file count, and missing source files.

Inspection is read-only. The 64 MiB image limit keeps the app responsive.
Board uploads still require a matching board, core, image, and connection.
