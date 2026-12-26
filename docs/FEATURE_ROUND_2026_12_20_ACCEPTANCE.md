# Whiteboard 1.20.0 acceptance

## Delivered behavior

- Shift release retains pane splitting for 200ms. Caption drags, navigator drags and placement use the same effective modifier for previews and drops; releasing twice or moving the pointer does not extend the deadline.
- Title bars are solid `#0F0F11` in both themes, with an 8px transparent bottom fade. Bar and fade share their animated hover color. Controls remain legible and the fade does not intercept pointer input.
- The tool tray is 3px higher, the zoom chip has an 11px radius and 6px/11px padding, and the style inspector is 2% narrower. IBM Plex Serif Regular/Italic replaces Medium/MediumItalic, retaining existing bold faces.
- Red is brighter (`#ec0c17` light, `#ff4d4d` dark); salmon is `#d76a53` light and `#ff9a80` dark. Alignment guides use red. Connector colors remain object-specific.
- The navigator circle is exactly 8% smaller at each window size. Motion timing, snapping, optimized frame work, left alignment and fade length remain; row height is retained, with positive clearance.
- The first drag after duplication resolves against the committed board if painting is behind. A deterministic overlapping pre-paint press reproduced the original-target bug on 1.19 and passes with the fix.
- Shift-click toggles selection on release. Shift-drag keeps selected objects together and adds an unselected starting object without deselecting existing members. Cancel restores the prior selection and committed board.
- A continuous 200ms pointer dwell in the hidden inspector footprint reveals it, including in Zen; leaving hides it. Command-click still opens subwindows, as clarified by the user.

## Lists

- Bullet, numbered and to-do lists support typed prefixes, nested subtrees, Enter continuation and empty-item exit, Tab/Shift+Tab indentation, Backspace, Shift+Enter continuations, scoped numbering and checkbox toggles.
- Checkboxes work with pointer and keyboard outside editing and with the pointer inside the editor. Native undo/redo retains text, formatting and the intended caret/selection for list operations. Continued typing keeps its inline marks.
- Standalone pasted Markdown normalizes list markers while preserving supported inline formatting; escaped markers and fenced code remain literal. Structured rich clipboard data remains authoritative. IME composition remains native.
- Canonical markers and indentation are stored as ordinary text; no board schema change is required. Live autosave, file reopen and existing subwindow persistence continue working.
- Official references and explicit edge-case choices are in [List editing](LIST_EDITING_GUIDE.md): Apple Notes, Notion and Microsoft Word. The referenced official pages were retrieved successfully during implementation.

## Workspace restoration

- Graceful window close saves topology, pane order/ratios, active pane, camera/selection, tool source and subwindow owner, valid version previews and window bounds. Current disk contents remain authoritative for named files; missing files are reported while remaining panes reopen.
- Untitled changes can be retained with **Keep in Workspace**. Cancel preserves the preceding snapshot; Discard does not recover discarded changes. Recovery data is validated, bounded and atomically written in the application profile.
- Completed chat branches, selected branch, settled draft summaries and unsent text restore. Queued prompts return as editable text without being sent. Running responses and unreviewed AI proposals do not resume. Oversized conversations are bounded, with an omission notice when necessary.
- Startup measures the restored split layout before mounting its views; restoring selection does not retarget other panes. Tests verify identical camera transforms and pane rectangles after relaunch, and explicit file-open arguments remain honored.
- This is graceful-close recovery; board contents retain their existing live autosave behavior. Workspace metadata stays outside `.whiteboard` files.

## Verification

- Typecheck, `git diff --check`, and 192 targeted unit/file tests across 15 suites pass.
- 98 distinct packaged-app checks have a passing latest result on the final source build. They cover lists, native undo, IME, Markdown/rich clipboard, live autosave, subwindows, chat queues, restoration, pane placement, gestures, inspector, snapping, navigator and appearance.
- Parent integration fixed native Redo caret placement, trailing-empty-line DOM range mapping, restored subwindow retargeting and a startup camera offset. Stale autosave assertions and a test that sampled divider geometry before layout settled were corrected against the observed behavior.
- Screenshots of narrow panes in light/dark/Zen were inspected. Title gradients, control spacing and font loading were also checked in the packaged app.
- The archive contains one top-level `Whiteboard.app`; ZIP integrity and original/extracted signature checks pass. The extracted app launches as 1.20.0 with a canvas and no renderer errors.
- Release archive: 121,491,581 bytes. The installed app is unchanged; source changes remain uncommitted.

Plan: [December 20 feature round](FEATURE_ROUND_2026_12_20_PLAN.md).
