# Object references in Chat — verification in progress

Version: 1.25.0. Integrated release verification is recorded in FEATURE_ROUND_2026_12_22_AFTERNOON_ACCEPTANCE.md.

- Boxed references render ten graphemes, with full title on hover and stable object identity.
- Packaged checks pass for atomic arrow movement, Delete/Backspace, selection, Cut/Copy/Paste, native Undo/Redo, same-document reference paste and foreign-document plain-text fallback.
- Queue/Stop restoration and in-window Chat remount preserve references. Reference-only sends carry object IDs; missing/deleted IDs return an error and restore the chip.
- Edit menu insertion and native Command+Control+Shift+C both pass. Playwright's browser-only modifier injection did not reach the native shortcut; the regression uses Electron's native input API as existing shortcut tests do.
- Nine existing chat behavior checks pass, including Enter/Shift+Enter, IME composition, queue order, failure recovery, multiline layout and narrow-pane wrapping. Thirteen distinct chat scenarios pass.
- All 21 shared text-editor regression scenarios pass across inline formatting, Markdown/editor clipboard, and text finishing, including intentional trailing newlines, native Undo/Redo, and empty-label deletion. Total: 34 distinct packaged scenarios passed.
- The missing-object test now verifies absence by data-box-id and exits any rapid double-click text editing before deleting; text-match absence alone had mistaken a one-character edit for object deletion.
- Screenshot reviewed against the supplied reference: inline dark rectangle with subtle border, small object icon and truncated label.
- Typecheck and whitespace checks pass. Worker unit suites passed (81 backend, 46 integration, 71 composer; counts may overlap and are not summed).

User choices implemented: one reference per selected object; closed Chat uses pane placement before insertion, and Escape cancels the captured references. Final packaged checks pass for this policy, cancellation, mixed boxes/arrows and multiple documents.

Review corrections implemented: backend edit authorization uses authored prose separately from reference labels; queued failures retain their notice; same-document clipboard decoding retains all references for explicit insertion-limit validation; workspace capture retains metadata for every stored placeholder. Focused backend/model suites pass 55 tests. Packaged regressions for queued missing references and over-limit paste pass.
