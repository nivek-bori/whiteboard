# Whiteboard interaction, restoration and list-editing round

## Scope and delivery

- Continue from 1.19.0, retaining all existing uncommitted work. No install, commit, reset or unrelated file/process changes.
- Deliver one updated ZIP with one Whiteboard.app in the existing download item after focused unit/file tests and packaged-app checks.
- Use isolated profiles and `WHITEBOARD_E2E_BACKGROUND=1` for Electron checks. Only the parent builds/packages/runs E2E because the build output is shared.
- Refine existing UI (Operate mode); keep established typography, colors and controls except where explicitly changed below.
- Confirmed: keep Command-click opening subwindows; the immediate-edit request is cancelled. Make red brighter and choose a different salmon shade. “Spanning lines” means snapping/alignment guides, which become red.

## A. Shift release grace for pane placement

### Behavior

- While dragging a pane caption or a file/version from the navigator, Shift enables split immediately. After releasing Shift, keep split enabled for 200ms, then revert to replacement.
- A release must start one deadline; pointer events reporting Shift=false must not extend it. Re-press cancels expiration. Blur/cancel/unmount clears timers and stale state.
- Preview and final drop must use the same effective modifier, including no intervening pointermove and stationary-pointer expiration.
- Preserve keyboard placement, source-pane constraints, unsaved-board protection, replacement rollback and existing Shift+Tab semantics.

### Implementation and checks

- Own `PanePlacement.tsx` plus a small testable grace-state helper and focused tests. Coordinate the App watcher contract with parent/restoration worker instead of overwriting App.
- Test release at 0/199/201ms, held modifier, repeated false samples, re-press, blur and disposal. Packaged checks cover caption and navigator release-before-drop.

## B. Canvas gestures and inspector reveal

### Duplication and movement

- Reproduce immediate first-drag snapback after duplicate before fixing it. Inspect committed/rendered board identity, measured layout readiness, pointer capture, snapping and selection gesture baselines.
- Fix the root shared path; preserve fresh IDs, tree anchors/offsets, clipboard, one-step history and autosave. Cover ordinary objects, selections, full/partial trees and rapid duplicate→drag.
- Shift-click toggles membership on release. Shift-drag of an already selected object retains the whole selection and moves it. Shift-drag of an unselected object adds it without removing existing members; click toggles exactly once.
- Retain fast click/double-click slop, arrows, marquee, cancellation and shift-free resizing behavior.

### Command-click and hover

- Keep current Command-click subwindow behavior and Command-drag snapping bypass unchanged; immediate Command-click editing was cancelled.
- When a selected object exists and the style inspector is hidden, dwell for 200ms in its normal top-right footprint reveals it until leaving the footprint. This temporarily reveals even in Zen; normal Zen state remains unchanged.
- Cancel dwell on leaving, selection loss, unmount or changing pane. Moving from trigger into inspector must not flicker/hide it; permit controls/keyboard focus while using it. Do not intercept canvas interactions over the invisible trigger.
- Own Canvas/gesture/layout implementation and focused specs. Coordinate CSS with visual worker. Parent later integrates list editing into Canvas after this worker finishes.

## C. Visual refinement

- Every app/pane title bar gets solid global black `#0F0F11` behind title and controls, with legible off-white content in both themes.
- Add a short bottom fade into transparent content. Use the same animated color source for bar and gradient so hover changes are continuous with no seam. Gradient must not block clicks or change pane measurements/drop hitboxes.
- Keep rename, focus, drag and Zen hiding intact, including chat/local-graph/subwindow/version captions and single-pane application header.
- Raise tool tray by 3px, including narrow-pane override. Slightly increase zoom chip radius (9→11px) and padding (5/9→6/11px), keeping no overflow at minimum pane width.
- Narrow color/font inspector by 2% from its current width, keeping all controls reachable.
- Make serif slightly lighter using a real supported IBM Plex Serif face, preserving existing bold/italic semantics. Verify source/license, fonts ready before measuring, and estimates still appropriate. No unrelated font changes.
- Use a visibly brighter red and different salmon shade, compatible with both themes. Snapping/alignment guides become red; connectors retain their own colors. Own relevant CSS/assets/board-style values, not Canvas/App gesture logic.
- Inspect actual packaged app screenshots and computed styles at full and narrow sizes, both themes, hover transition, Zen and split panes.

## D. Restore last workspace on close/relaunch

### State

- Save/recover open documents and pane topology, split ratios/order, pane kinds (board/chat/local graph/subwindow/history preview where valid), active pane, per-pane camera/selection, selected subwindow owner and window bounds.
- Preserve named files by canonical path and reopen current on-disk contents; never silently overwrite a newer external file with a cached copy. Retain duplicate views of one file and tool→source associations.
- Restore untitled boards through recovery state if needed; do not discard unfinished typing or bypass existing save/conflict/close-cancel behavior. Finish active edits through the existing lifecycle before close snapshot.
- Persist only user workspace state, never pending editor requests, busy flags, credentials or running AI requests. Existing persisted chat behavior remains authoritative.
- Missing/unreadable files, changed/deleted history IDs or owners, malformed state and out-of-range values must degrade safely with no all-or-nothing startup failure; keep recoverable panes and accessible error notices. Clamp window position to available displays.
- Explicit file-open on launch must still open that requested file. A successful close saves layout before releasing bindings; cancelled close keeps current state. Ordinary pane close removes it from the next restored layout.

### Implementation and checks

- Reuse preference-write and document open/close infrastructure; validate a versioned snapshot at IPC/disk boundary, cap counts/size, and save atomically. Prevent empty startup state overwriting a saved session before restoration completes.
- Own main/shared/preload persistence and renderer Documents/App integration. Do not edit PanePlacement or Canvas; coordinate any required callbacks with parent.
- Unit/file checks cover snapshot validation, path sharing, topology validation, missing-file pruning, cancellation and write lifecycle. E2E closes/relaunches isolated app and verifies pane kinds/order/ratios/focus/cameras, untitled recovery, live text and stale external contents.

## E. Lists with nested editing

### Research and interaction contract

- Read public official user guides (Apple Notes, Notion and/or Microsoft Word), cite exact URLs and extract Enter/Shift+Enter, Tab/Shift+Tab, empty-item exit, Backspace, numbering and checkbox behavior.
- Prefer the existing text + inline format model. Canonical visible markers and indentation can round-trip through plain text, rich clipboard, autosave/history and old readers without adding an incompatible document schema.
- Support unordered, numbered and to-do items; create them from familiar typed prefixes (`- ` / `* `, `1. `, `[] ` or `[ ] `). Use readable bullet/check symbols in stored text, not hidden HTML state.
- Enter continues list/numbering; empty Enter exits or outdents one level; Tab/Shift+Tab indent/outdent current item or selection with nested descendants; Backspace at item start outdents/removes marker; Shift+Enter adds an indented continuation line.
- Keep numbered siblings coherent through insertion/outdent, while preserving nested numbered groups. Todo Enter creates an unchecked next item; clicking a checkbox toggles only that item with undo/autosave.
- Scope changes to affected lines; retain format-run ranges, caret/backward selection, CRLF normalization, Unicode and input method composition. Do not hijack ordinary Tab/navigation outside editable lists or alter unrelated pasted code/text.

### Ownership and verification

- Worker owns research document, pure list-edit helper and meaningful unit tests, with an explicit renderer integration contract; no edits to Canvas or rich-text DOM until coordinated.
- Parent integrates native editing transactions and rendering after gesture changes. Reuse native undo-capable operations; avoid full DOM replacement for every key.
- Test nested mix of all types, multi-line indentation, continuation/empty exit, numbering, toggles, formatted labels, IME, undo/redo, copy/paste, save/reopen and subwindows in packaged app.

## F. Navigator arc

- Shrink the circular radius by 8% relative to current geometry, preserving true circular positions, left anchoring, minimum row usability and ≤15% radius variation across width changes.
- Preserve exact easing/motion timing, destinations, optimized frame updates, fade length and input behavior.
- Own air-motion geometry and focused geometry tests; parent inspects actual narrow/full app views.

## Integration sequence

1. Preserve a round-start snapshot using a separate temporary Git index.
2. Launch independent workers with disjoint ownership; resolve clarifications and record them here.
3. Review correctness and interdependencies, integrate lists and restore callbacks, and fix any reproducible regressions.
4. Run affected tests plus typecheck; package once and run only relevant app checks. Review real screenshots and action flows.
5. Document verified results and limits, bump release version, verify extracted ZIP launch/signature, update the existing download item.
