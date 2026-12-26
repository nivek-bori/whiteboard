# Version restore label plan — 2026-12-23

## Scope

Add the viewed version’s title in gray immediately beside its existing Restore Version button. This task does not change navigator animation, history restoration, saved versions, or button labels. Preserve the existing dirty worktree and add no code comments.

## Findings

- `PaneWorkspace.tsx` renders a historical binding through `VersionPreview`, but currently passes only `snapshot.board` and action callbacks.
- `snapshot.name` is already the exact displayed version title. `App.tsx` copies it from the history entry; workspace restoration also restores it. Automatic entries use the same name field, including `Automatic version`.
- `VersionPreview.tsx` renders its buttons in `.version-actions`. That row is outside the zoomed canvas and already wraps within the pane.
- Zen hides pane captions, so this new action-row label must remain independent of caption/title classes.

## Implementation

1. Add an optional `versionTitle?: string` prop to `VersionPreview`; pass `snapshot.name` from the historical-pane caller in `PaneWorkspace`.
2. Group the Restore Version button and a plain-text title span together inside the existing action row, keeping the title immediately to the button’s right. Render the span only when a nonempty title is supplied.
3. Use a dedicated class such as `.version-restore-title`, the existing muted gray `#9b9ba6`, and the action row’s 13px system font. Keep the full title as DOM text and a `title` tooltip.
4. Preserve the button’s accessible name, busy/disabled state, callback, and Return to current board behavior. A title is not interactive and adds no focus stop.
5. Keep the button/label group within the pane with flex sizing, `min-width:0`, a small gap, and wrapping of long title text. Do not let a long unbroken name cause horizontal overflow. The existing outer action row may wrap its action groups at narrow widths.
6. Do not use `.wb-board-title-text` or any Zen-hidden selector for the new span. It remains visible in normal and Zen modes.

## Ownership and focused checks

The implementation worker owns `VersionPreview.tsx`, its historical caller in `PaneWorkspace.tsx`, relevant `.version-actions` styles in `pane-workspace.css`, and the focused test additions in `tests/e2e/board-history.spec.ts` or a dedicated version-label spec. No animation files may be edited.

Run typecheck and the directly affected packaged history tests. Assert exact title text, gray styling, adjacency to Restore Version, visibility in Zen, containment with a long title at narrow pane width, and the existing restore/undo flow. Capture a real screenshot showing the title beside the button. The parent handles packaging, screenshot inspection, and refreshing the existing single-app ZIP.
