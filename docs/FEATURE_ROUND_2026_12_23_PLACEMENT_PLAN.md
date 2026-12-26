# Pane placement and fast navigator release

## Requested behavior

- AI creation instructions must avoid overlapping existing objects and other new objects in the same board, including nested boards. Preserve the existing draft/Accept and protection rules.
- Every pane kind uses one ordered spatial placement policy. Top and bottom quarters take priority and create half-height panes. The middle band uses outer fifths for quarter-width panes and inner left/right zones for half-width panes, with the central fifth replacing the destination.
- The user confirmed the symmetric five-zone middle band and position-only placement on December 23, 2026 at 1:43 PM PST. Retain safe close, source attachment, minimum size and split limits. Chat conversation duplication remains deferred.
- Diagnose fast navigator drag/release against the current packaged build, add a regression, and fix the event lifecycle at its source. Final release coordinates must be authoritative; true cancellation must remain cancellation.
- Make the save dot smaller, white in both themes, and align its bottom with the zoom indicator bottom. Keep pending-save and untitled-unsaved semantics.

## Work boundaries

### Worker A: prompt and save indicator

Own `src/main/codex-chat-provider.ts`, relevant prompt assertions in `tests/unit/codex-chat.test.ts`, `.wb-save-dot` in `src/renderer/components/canvas.css`, and `tests/e2e/canvas-save-status.spec.ts`. Inspect existing code first. Add concise creation-placement instructions without promising automatic overlap enforcement. Reduce the dot from its current size by about 1–2px and bottom-align it without changing zoom geometry. Run only relevant unit tests and typecheck; parent runs packaged tests. Preserve all other edits.

### Parent: navigator and placement integration

Inspect AirNavigator down/move/up/capture teardown, reproduce a very fast release with isolated Electron inputs before changing production. Preserve selected row identity, pointer identity, cancellation, pending async operations, and final coordinates. Cover ordinary clicks as well as fast dragging.

Use the confirmed mapping: x < .2 is left quarter; .2 <= x < .4 is left half; .4 <= x < .6 replaces; .6 <= x < .8 is right half; x >= .8 is right quarter. y < .25 is top half and y >= .75 is bottom half, evaluated before x. Position alone controls geometry; Shift no longer switches placement modes. Replacement that cannot safely close the destination is visibly unavailable rather than silently losing content or substituting another geometry.

Replace the shared geometry policy and route file/history drops, tool placement and caption moves through it. Preview and commit must use identical calculated layouts. Update stale instructions and tests; no per-kind geometry branches.

### Worker B: packaged placement specifications

Own `tests/e2e/pane-placement.spec.ts`, `tests/e2e/air-panes.spec.ts`, `tests/e2e/quarter-panes.spec.ts`, `tests/e2e/tool-helpers.ts`, `tests/e2e/pane-drop-helpers.ts`, and a new focused `pane-zones.spec.ts` if useful. Update obsolete edge replacement/Shift assertions to the new positional rules, verify central unsafe replacement is unavailable, keep cancellation coverage. Cover Chat/Local Graph/subwindow/version placement and moves with the same zones. Parent owns production policy and unit geometry tests. Do not package or run Playwright; parent runs specs after integration.

## Validation and delivery

- Focused unit checks: placement geometry boundaries/priority, out-of-bounds coordinates, movement/replacement invariants, and provider wording.
- Packaged checks: all zone geometries, representative board/Chat/Local Graph/subwindow/version inputs, moved pane preview/commit, quick release, cancellation, and save-dot geometry in both themes.
- Use isolated temporary profiles and fixture boards; never modify the installed app or real boards.
- Run typecheck and whitespace checks. Update acceptance notes with actual observations and limits, then package the next release and verify archive/signature/extracted launch before updating the existing download item.
