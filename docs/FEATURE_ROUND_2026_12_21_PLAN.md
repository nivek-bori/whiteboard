# Whiteboard: typewriter mode, navigation, width menu and titles

## Confirmed scope

- Start from 1.20.0 without discarding or committing existing changes. Deliver one updated ZIP containing one Whiteboard.app through the existing download item.
- Typewriter mode protects text only while editing a board label (including subwindows). Other board edits, object deletion, global history outside text editing, AI edits, chat, filenames and settings remain available.
- Titles prefer at least 20 displayed characters when 20% is narrower, unless available physical width is insufficient. Preserve full titles in tooltips and accessible names.
- Interpret Mouse 3 as the middle mouse button. A physical mouse wheel zooms; precise two-finger trackpad scrolling pans, with existing pinch zoom retained.
- Parent alone packages and runs Electron E2E, always with isolated profiles and `WHITEBOARD_E2E_BACKGROUND=1`. Helpers run only relevant unit tests and leave changes uncommitted.

## A. Typewriter mode

### UI and persistence

- Add a View → Typewriter Mode checkbox, default off, persisted per app profile in the same manner as Zen. Do not invent a new shortcut.
- Toggle applies to current and future live board/subwindow editors without remounting an editor or losing its selection. Read-only views remain read-only.
- A blocked edit gives a concise explanation; the existing menu checkbox identifies the active mode. Avoid new persistent toolbars or reset buttons.

### Text safety

- Permit insertion at a collapsed caret, navigation/selection, copy, inline formatting and width changes. Block Backspace/Delete (including word/line variants), Cut, overwrite/replacement of selected existing text, drag replacement, and native text Undo/Redo while the mode is active. Board-level history outside an active text edit remains available.
- Intercept cancellable `beforeinput`, explicit paste/cut handlers, list commands and native menu/keyboard undo routes. Check both editor selection and replacement target ranges, including autocorrection/replacement input types.
- Keep a final insertion-only text check before publishing DOM changes, covering input paths that cannot be cancelled. Rejected changes restore the prior text, formats and caret without publishing destructive autosave updates.
- IME composition can revise its new uncommitted buffer. Compare completed composition with the snapshot at composition start, preserving all preexisting text and marks; never block ordinary candidate selection or save partial invalid composition. Reject composing over existing selected text if it would remove it.
- Smart dash substitution and list-prefix transformations must not rewrite already typed characters while protected. Purely additive list continuation/indentation remains usable; destructive outdent/marker changes are blocked. Pasted formatting can be interpreted before insertion because it does not remove existing content.
- Turning mode off restores ordinary editing. Switching files/owners, finishing an editor and autosave history boundaries retain existing behavior.

### Ownership and tests

- Parent owns Canvas typing guards, App state/routing and Canvas props. A pure helper owns input-policy decisions and insertion-only comparison.
- Test keyboard and native-menu deletion/cut/paste/undo, selected replacement, formatting, lists, smart punctuation, IME, subwindows, persistence across relaunch, and unchanged board deletion outside the editor.

## B. Canvas navigation

- Middle-button down starts pan from any canvas location, including over objects, without selecting/moving/editing them. Use the matching middle-button up to finish. Handle cancellation, lost capture, blur and movement outside the viewport; suppress browser autoscroll/auxclick only in the canvas.
- Retain primary-button selection, Shift selection, Space-drag pan, right-click menus and Command-click subwindows.
- Distinguish native precise scrolling from physical wheel detents using Electron's official event metadata when available. Reference `before-mouse-event` and `MouseWheelInputEvent.hasPreciseScrollingDeltas`; verify actual delivered metadata before relying on it.
- Normalize line/page/pixel deltas; zoom around the pointer, clamp to existing 5–400% limits, and keep pinch Ctrl-wheel behavior. Two-finger non-click movement pans in both axes without changing scale.
- Ordinary DOM WheelEvent does not reliably identify its device. If native metadata is unavailable, use a bounded, documented fallback with meaningful device tests; do not claim perfect detection from deltaMode alone. Keep native event/DOM pairing ordered and scoped to the originating window, without affecting wheel navigation in chat, settings or the file selector.
- Apply consistent behavior to editable boards, subwindows and read-only version views. Local graph should retain precise scrolling and support equivalent wheel zoom/middle-pan where its existing scroll surface permits.
- Worker owns pointer/wheel sections of Canvas, gesture button tracking, navigation helpers/native bridge if needed, VersionPreview/LocalGraph input and focused specs. Parent does not edit these sections concurrently.

## C. Width menu

- Add Edit-menu **Flexible Width** and **Fixed Width** options with mutually exclusive checked states for a uniform selection, neither checked for a mixed selection, disabled when no live text target exists.
- Reuse existing `setTextWidths` and measured fixed-width behavior; do not estimate or add a font-size/height change. Fixed width captures each selected label's current measured width, flexible width removes the width field.
- Works on selected labels and the active label editor, including subwindows. Preserve editor focus, range, native undo, live autosave and one board-history step for a multi-object width operation.
- Context-menu labels should use the same names. Arrow-only and version selections do not enable these commands.
- Worker owns shared/main workspace-shell menu channels, preload bridge, pure width-state helpers and unit tests. Parent connects App and Canvas state/action callbacks once the contract is ready. Do not add width commands to configurable shortcuts without a requested shortcut.

## D. Titles

- Split panes keep titles in their individual pane captions, with no document title promoted into the global application header. A truly single leaf—board, chat, graph, subwindow or version—uses its title at the very top of the window.
- Existing 1.20 code already follows the split/single distinction; verify it and correct regressions rather than replacing its layout or persistence model.
- Allocate `max(20% of pane width, measured first 20 characters plus ellipsis)` subject to actual free space. Use real proportional-font text measurements rather than `20ch`, which does not guarantee 20 characters. Count user-visible graphemes where practical, preserving Unicode and full text in the tooltip.
- For short titles show all available text. Reserve physical space for macOS traffic lights, global action buttons and any pane status indicator. Rename inputs retain their existing usable editing width; Zen keeps titles hidden.
- Retain the black bar, shared hover/fade color, 200ms Shift-drop grace and draggable pane titles.
- Worker owns BoardTitle/WorkspaceHeader component and title CSS, plus title-related tests. App routing remains parent-owned unless a narrowly coordinated change is required.

## Integration and release

1. Preserve a separate-index round-start source snapshot.
2. Parallelize navigation, menus and title refinement while parent implements typewriter text safety.
3. Review and integrate helpers, run changed-area unit/file tests and typecheck, then package and exercise targeted background Electron workflows.
4. Verify physical-input classification using controlled native events and document any remaining hardware limits honestly. Inspect narrow and wide title renders.
5. Bump to 1.21.0, verify ZIP contents/signature/extracted launch, and update the existing single download item from a checkout inside the session Space folder.
