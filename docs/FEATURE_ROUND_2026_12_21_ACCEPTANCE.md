# Whiteboard 1.21.0 acceptance

## Typewriter mode

- View → Typewriter Mode defaults off and persists across a real application quit/relaunch. It applies to active board and subwindow label editors, without remounting the editor.
- Insertion, navigation, selection, copy, formatting and text-width changes remain available. Delete/Backspace variants, Cut, replacement of selected text and native text Undo/Redo are blocked while editing. Other board operations and board history outside the editor remain available.
- Cancellable native input, paste/cut, list commands and Undo routing are guarded. A final insertion-only check rejects uncancellable destructive input before it reaches autosave. IME candidates can revise their newly composed buffer; composing over existing text cannot remove that text.
- Automatic character rewrites pause while protected. Additive list changes remain usable. Turning the mode off restores ordinary editing and clears its blocked-edit notice.

## Navigation

- Middle-button drag pans boards, subwindows, historical previews and Local Graph. It does not select or move objects; an active text editor keeps its focus. Matching release, cancellation, lost capture and blur end the gesture.
- Detented wheel events zoom at the pointer, precise two-finger scrolling pans, and Ctrl-wheel pinch retains existing behavior. Canvas zoom stays within 5–400%. Local Graph retains native scrolling for precise input.
- Electron 45.6.1 native probes found that `before-mouse-event` emits button events but not wheel events. Generic `input-event` omits wheel precision/delta information and also emits scroll gestures for detents. No native addon or IPC bridge was added.
- Detection therefore uses legacy ticks, momentum and a short per-viewport gesture history. Smooth mice can pan; isolated trackpad events resembling detents can zoom. Controlled native event profiles passed, but physical hardware has not been verified.
- References: [Electron mouse wheel event](https://www.electronjs.org/docs/latest/api/structures/mouse-wheel-input-event/), [removed scroll-touch events](https://github.com/electron/electron/blob/v45.6.1/docs/breaking-changes.md#removed-browserwindow-scroll-touch--events), [Chromium macOS wheel conversion](https://github.com/chromium/chromium/blob/main/components/input/web_input_event_builders_mac.mm).

## Menus and titles

- Edit → Flexible Width / Fixed Width uses current measured label widths, supports multi-selection and the active editor, preserves focus/range and autosave, and records a multi-object change as one board-history step. Mixed selections show neither visible radio checked; no text target disables both.
- Split titles remain in their own captions. Only a truly single pane uses the application header. Existing placement routing was correct and was retained.
- Title allocation is the larger of 20% of its pane/window or the actual rendered width of its first 20 graphemes plus ellipsis, capped by available space around controls. Full titles stay in tooltips and accessible names; rename fields remain wider and Zen still hides captions.

## Verification and release

- Typecheck, `git diff --check`, and 98 targeted unit tests across seven files pass.
- 74 distinct packaged-app checks have passing latest results on the release source build. Coverage includes Typewriter input/IME/native Undo/persistence/subwindows, width menus/history, title geometry/rename, native wheel profiles, middle pan and cancellation, historical and local graph views, lists, rich clipboard, live autosave and workspace restoration.
- A native startup failure from a hidden unlabeled radio item was reproduced and fixed. Follow-up checks corrected test-only assumptions: a concurrent second process does not test localStorage relaunch persistence, Canvas text metrics differ from DOM emoji metrics, and a newly opened subwindow must finish layout before recording its initial camera.
- The long-title render was visually inspected; wide and minimum-width title geometry passed measured app assertions.
- Package source is 1.21.0. The 121,494,024-byte archive contains exactly one top-level Whiteboard.app; ZIP integrity and original/extracted code-signature checks pass. Installed applications and existing board files are not replaced. Source edits remain uncommitted.

Plan: [December 21 feature round](FEATURE_ROUND_2026_12_21_PLAN.md).
