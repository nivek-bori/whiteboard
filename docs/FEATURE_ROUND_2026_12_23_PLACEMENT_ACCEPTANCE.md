# Whiteboard 1.30 verification

## Behavior

- AI creation instructions explicitly avoid overlap with existing objects and other new objects in each target board, including nested boards. This is provider guidance, not a new collision-enforcement pass.
- Board, version, Chat, Local Graph and subwindow placement use one shared policy for clicks and drag/drop. Top and bottom quarters create half-height panes first. The middle band has five equal zones: left quarter, left half, replace, right half, right quarter. Shift does not change placement geometry.
- Existing source-pane, unsaved-content, minimum-size and split-count safeguards remain. A disallowed center replacement is shown as unavailable; it does not silently split elsewhere.
- Replacement previews account for source-slot collapse, dependent subwindow closure, application header changes and scroll clamping.
- Navigator capture transfer while a mouse button is held no longer cancels a drag. Window capture-phase listeners preserve final release coordinates. Genuine cancellation and Escape still cancel.
- The save dot has a 4px white fill with its existing dark outline, bottom-aligned beside the zoom chip in both themes. Save and untitled-unsaved semantics are unchanged.

## Verification

- Packaged 1.29 baseline: rapid native drops with zero and one intermediate moves passed. Forced pointer-capture transfer before release reproduced a canceled drop. The patched app passes that same regression, plus cancellation.
- A separate replacement-preview regression showed an 809×720 preview at (0,40) followed by a 1080×760 committed pane at (0,0), because the destination’s subwindow also closed. The shared preview calculation now includes that closure, and the packaged regression passes.
- Narrow-window verification caught a 549px preview height followed by a 560px final pane when a horizontal scrollbar disappeared. Preview now calculates the future scrollbar gutters, including coupled horizontal/vertical overflow. Three-to-two and four-to-three pane replacements pass after two animation frames, covering both removal and retention of overflow.
- 99 focused unit tests passed across pane-layout, documents-replace and codex-chat. Final typecheck and whitespace checks passed.
- 38 distinct packaged Electron scenarios passed across air-panes, pane-placement, quarter-panes, pane-zones, subwindow, navigator-fast-drop and canvas-save-status. Repeated checks are not added to that total. The geometry pass reran all seven relevant preview/scroll cases after the scrollbar correction. Final checks also cover collapsing the last split in a 160px-high window; a sole pane uses the full available stage rather than the split-pane minimum height.
- Reviewed save-dot screenshots in light and dark. Both preserve zoom-chip geometry, use a white 4px fill with a dark outline, and align the dot’s bottom edge with the chip.
- Two obsolete test assumptions were corrected: a disconnected singleton no longer becomes a tree; and opening Chat clears the prior board selection, so Local Graph must be requested after reselecting a node. Both corrected scenarios pass.

## Limitations

- Physical user input timing and live-model compliance with the overlap instruction remain unmeasured. The specific reproduced drag failure is capture-transfer cancellation, not proof that every possible quick-release failure shares that cause.
- The user confirmed the symmetric five-zone middle band and position-only placement on December 23, 2026 at 1:43 PM PST, matching the released behavior. Existing source/unsaved-content safeguards remain. Chat conversation duplication is still deferred.
- Installed application and real boards are unchanged. No commit was made.

## Release

Version 1.30.0. Original and extracted app signatures, ZIP integrity and isolated extracted-app launch passed. Archive size: 121,876,035 bytes. SHA-256: `67bd18ee7fcaf2ad1a356ec85d23f0ade8e17831b678dc538e1f201275b816cc`.

The existing download item now contains the verified archive as artifact version 15.
