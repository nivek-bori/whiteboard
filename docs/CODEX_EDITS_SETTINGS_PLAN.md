# Whiteboard 1.3 — Codex edits, Settings and zoom

## Edit the open board from chat

- A question receives an ordinary answer. An explicit edit request applies directly to the current board. A successful multi-object request becomes one canvas history entry and follows the existing autosave flow. Untitled boards remain unsaved until their first Save.
- Give the CLI the committed graph and recent conversation. Have it return a typed answer and a bounded list of board operations. Support adding, updating, moving and deleting text boxes, plus adding, redirecting and removing arrows. Treat embedded board text as data. Validate the entire operation batch before committing anything. On deleting a box, remove its incident arrows. Preserve unrelated entities, IDs, layout, and optional properties.
- Use the document token, generation and disk revision from the request. Recheck them on both sides of IPC before committing. An active edit/gesture, conflicting disk version, canceled turn, document switch, or invalid reply must not clobber local work. Return success only after the editor applies the change. No additional click is needed to apply a requested edit. Codex has no need for direct filesystem writes.
- Test a real reply against a disposable connected graph. Check persistence, one-step undo/redo, normal questions, malformed operations and stale results.

## Settings

- Add an in-window Settings screen reachable through the Whiteboard application menu, ⌘, and a small gear in the workspace header. Preserve canvas, camera, current file and conversation while it is open. Escape or Done returns to the workspace.
- **Shortcuts** — show the current keys for New, board switcher, Codex sidebar, Zoom In and Zoom Out. Reuse the existing persisted chat shortcut; support editing the five workspace bindings with collision checks, cancellation, updated menu labels, and persistence. List fixed editing/navigation keys separately. Avoid adding a reset-to-default action.
- **Codex connection** — place status, connection check/retry, and the executable chooser here. Use the same connection state in the sidebar and Settings. The sidebar contains the conversation, composer, Send/Stop and actionable errors. Remove the caption in the supplied screenshot and its accessibility reference.
- Support light and dark mode, keyboard focus, and meaningful control labels. Keep preferences out of board files.

## Canvas zoom

- Start Zoom In on ⌘+ (also ⌘=) and Zoom Out on ⌘−. Include both in View and in Settings. Apply reciprocal 1.25× steps centered on the visible canvas. Respect existing 10%–400% bounds. The board geometry, selection, caret and history survive zoom.
- At rest and on hover the percentage has no border, fill, shadow or pill. Keep its hit area and keyboard focus indicator. Its menu offers Zoom In, Zoom Out and Fit.

## Delivery

1. Implement the Codex adapter and settings/shortcut components on separate branches of work with clear file ownership.
2. Integrate editor transactions, settings navigation, and viewport zoom. Run typecheck, unit/filesystem coverage and the packaged Electron suite.
3. Verify live editing with synthetic data, visually inspect both themes, package the Apple Silicon application, and update the existing download with source and acceptance evidence.
