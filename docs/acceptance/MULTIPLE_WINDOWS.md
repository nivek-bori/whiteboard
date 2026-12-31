# Multiple Whiteboard Windows

- **Date:** 2026-12-30, macOS arm64.
- **Branch:** `feature/multiple-windows`, based on `4643e94`; initial multiwindow implementation `4bbfb35`, followed by shared switcher editing.
- **Build:** `/Users/kevinboriboonsomsin/tmp/blob/whiteboard/e66e6c6b-a7f2-46ae-8e5b-f673ba58fbe7/artifacts/whiteboard_multiple-windows.app`.

## Behavior

- File → New Window (`⌘⇧N`) creates an empty independent workspace.
- File → Open (`⌘O`) and Finder document opens create a window, or focus an existing view of that file.
- The in-app switcher opens the selected file in the current window, including files another window already shows. Both windows edit one live document with one save stream and undo history.
- Panes, cameras, selections, chat and menus remain independent. Closing one window leaves the shared document usable in the others.
- Quit saves all open workspaces. Cancellation keeps them editable. Kept untitled workspaces retain their undo history after closing before other windows quit.
- A stale simultaneous edit is preserved in an untitled copy. Synchronous acknowledgements, temporary token routing and authoritative original snapshots preserve rapid follow-up edits and unaffected original panes.
- Old single-window snapshots still load; restoration shares documents across restored windows.

## Checks

| Check | Result |
| --- | --- |
| TypeScript and diff checks | Passed |
| Unit/file suite | 826 tests across 50 files passed |
| Multiple-window desktop suite | 9 passed, including shared switcher editing, cross-window undo, lifetime, restoration and conflict copies |
| Workspace restoration suite | 7 passed |
| Board history suite | 3 passed |
| Live autosave suite | 6 passed |
| Finder/LaunchServices | Native cold/warm opens passed using a temporary bundle identifier |
| File conflict UI checks | 4 passed; external changes follow the preceding autosave, with the editor still active; cancellation and copy/disk recovery remain asserted |
| Independent review | Reply ordering, copy handoff, authoritative recovery, activity cleanup and shared-document lifetime findings resolved and rechecked |
| Visual inspection | Inspected the actual shared-board split view in the second window |

Evidence is retained under `/Users/kevinboriboonsomsin/tmp/blob/whiteboard/e66e6c6b-a7f2-46ae-8e5b-f673ba58fbe7/`: `shared-unit-final.log`, `shared-verified.log`, `file-conflict-final.log`, and `shared-verified-evidence/`. The file conflict checks were rerun after synchronizing their autosave setup; the earlier full desktop log retains that failed attempt.

## Limits

- The entire desktop suite was not run; the affected window, file, Finder, autosave, history and restoration suites were checked.
- The branch is not merged. The running `/Applications/whiteboard.app` was not replaced or stopped.
