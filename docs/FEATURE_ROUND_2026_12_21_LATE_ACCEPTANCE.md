# Whiteboard 1.22.0 acceptance

## Delivered

- Toolbar and chat composer use one application-height gap: `clamp(10px, 2vh, 28px)`. The normal 760px window gets 15.2px. The zoom control retains its 4px optical offset; narrow and stacked panes use the same window-relative baseline.
- Empty Shift-click clears selection on release. Shift-marquee remains additive, object Shift-click still toggles membership, and cancelling a gesture restores its prior selection.
- Navigator opening fade is 60ms instead of 140ms. Key selection uses a 140ms one-row duration, capped at 240ms, with immediate ease-out motion and monotonic arrival. Repeated keys advance from the intended target and retarget from the displayed position; repeated keys at a list boundary no longer restart the same motion.
- Wheel gesture collection and snapping retain their previous timings/easing. Catalog listings remain fresh and refresh requests remain coalesced; no stale current-file cache was introduced.

## Accepted AI deletion fix

- Ordinary deletion already worked in Select mode, including accepted labels/arrows, offset-bearing trees, AI-protected objects, Typewriter-enabled board editing and a reopened 20-node tree.
- The ordinary Backspace failure was reproduced when Text or Arrow was active before accepting a draft: Accept left that creation tool active, so clicking the new object did not select it and Backspace did nothing. Successful AI application now switches to Select and resets stale click state.
- AI edits apply through the chat's source canvas. This also fixes the handoff when one file has two views and Chat belongs to the second view. History still follows its existing active-view routing.
- A separate reproduced failure ignored Delete/Backspace while Shift was held. Those object-deletion keys now work with Shift; text-editing Typewriter protection remains unchanged.
- Deletion exceptions and rejected commits surface through the existing canvas error alert. Shared entity removal, incident-arrow cleanup, tree membership/offset pruning and one-step undo remain intact; there is no AI-provenance special case and pending previews remain noneditable.

## Verification

- Typecheck, whitespace checks and 93 targeted unit tests across seven files pass.
- 68 distinct packaged-app checks have passing latest results. These cover before/after AI acceptance from Text/Arrow, the two-view source handoff, accepted trees and recovered files, Shift-held deletion, empty Shift-click/marquee cancellation, spacing at 440/760/1440px and stacked splits, short-pane chat scrolling, faster navigator opening/repeats/activation/reduced motion, drag placement, drafts, Typewriter protection, settings and workspace restoration.
- The Text/Arrow deletion cases failed before the handoff fix and passed afterward. The held-Shift case likewise failed on 1.21.0 and passed with the modifier fix.
- Native navigator checks confirm one-step and repeated-key settling under 300ms on the test workload. The CSS opening duration is checked directly. This is not a claim about large-library filesystem scan latency.
- Narrow dark-mode spacing was visually inspected. All testing used isolated profiles and background Electron windows.
- The 121,494,168-byte ZIP has exactly one top-level Whiteboard.app. ZIP integrity and original/extracted code-signature checks pass. Installed applications and user boards are not replaced; source edits remain uncommitted.

Plan: [Late December 21 round](FEATURE_ROUND_2026_12_21_LATE_PLAN.md).
