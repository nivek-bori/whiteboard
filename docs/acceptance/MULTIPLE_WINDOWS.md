# Multiple Whiteboard Windows

- **Date:** 2026-12-30, macOS arm64.
- **Branch:** `feature/multiple-windows`, based on `4643e94`.
- **Build:** `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_multiple-windows.app`.

## Behavior

- File → New Window (`⌘⇧N`) creates an empty independent workspace.
- File → Open (`⌘O`) and Finder document opens create a new window. Reopening the same file, including a symlink, focuses the existing window.
- Files, pane layouts, cameras, selections, renderer messages, chat and menu state belong to their window. New Whiteboard and the file navigator retain their pane-replacement behavior.
- Quit saves every open workspace. Cancelling a prompt keeps all windows editable. Explicitly kept untitled workspaces survive closing before the remaining windows quit, including undo history.
- Old single-window snapshots still load. Early quit preserves persisted document identities and recovery journals; startup and file transitions are serialized.

## Checks

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm test` | 820 tests across 48 files passed |
| `multiple-windows.spec.ts` | 6 passed: independent windows, duplicate-file focus, cross-window token isolation, layout restoration, cancelled quit, kept closed windows, early quit, Open with no windows |
| `workspace-relaunch.spec.ts` | 7 passed, including restored pane focus, chat, versions, split geometry, cameras and recovery history |
| `files.spec.ts` | 4 passed: external changes, invalid/missing files and conflict recovery |
| `finder.spec.ts` | Native LaunchServices cold/warm file opens passed using a separate temporary bundle identifier |
| `npm run package` | Passed; ad hoc signature verified |
| Independent review | Persistence/concurrency findings resolved; close→quit fix rechecked |
| Visual inspection | Inspected actual separate-window and split-pane screenshots from the desktop tests |

Full command logs are retained in `/Users/kevinboriboonsomsin/tmp/blob/whiteboard/e66e6c6b-a7f2-46ae-8e5b-f673ba58fbe7/`.

## Limits

- The entire desktop suite was not run; the affected window, file, Finder and restoration suites were checked.
- The branch is not merged. The running `/Applications/whiteboard.app` was not replaced or stopped.
