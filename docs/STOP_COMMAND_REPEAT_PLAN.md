# Stop command repeat on release

## Causes

- `workspace-shell.ts` cancels only the released key's timer. Releasing Command first leaves KeyZ repeating. Blur and destruction have no cleanup.
- History requests are untagged and serialized on `actionQueue`, so stopping the timer cannot cancel requests already in transit or queued.
- Packaged Electron checks show that preventing native Command-Z keydown suppresses subsequent keyup notifications. Suppress menu acceleration in main and browser defaults in the renderer so releases remain observable. Initial presses route through the renderer; repeated events use main's tagged dispatch.

## Implementation

1. Assign a unique ID to each held shortcut sequence. Tag only repeated Undo/Redo deliveries; keep the first keydown and menu actions untagged so quick taps work.
2. Expose an active-ID predicate from the workspace shell. Cancel timeout and ID on action-key release, any modifier change/release, blur, navigation, renderer loss/destruction, shortcut recording, and mouse focus change. Clear old timers when replacing state. Stray repeats must not revive a cancelled sequence without a new keydown.
3. Preserve the accelerated interval. Every timer tick checks the sequence identity and current recording state before dispatch.
4. Carry optional repeat ID through NativeEdit, preload onEdit, App routing, Canvas editHistory/onHistoryStep, PaneWorkspace, HistoryBridge.step, and nativeEdit. Native text packets also need cancellation when they return to main.
5. Main validates optional IDs and ignores inactive repeated requests. Check both before enqueueing and when the queued operation starts. Untagged actions keep current behavior.
6. Pass a validity predicate into applyHistory and check after awaiting editor finish and source.observe, before preparing/applying history. A step already committed may finish; do not roll it back. Do not reset the shared queue or cancel unrelated file/save/restore operations.

## Verification and delivery

- Fake-clock lifecycle checks: Z-first release, Command-first release, modifier changes, blur, recording, destruction, new press after release, and stale IDs.
- Slow-history acceptance: hold Undo with delayed editor completion, release keys while requests remain queued, drain work, and verify no new step starts after release. Cover redo and native text/Typewriter routing.
- Preserve Control-Z selection fit and untagged quick taps/menu clicks.
- Run focused tests and typecheck; package/signature-check app and ZIP for fix/stop-command-repeat. No PR or merge.
- Report synthetic cancellation evidence without claiming physical held-key timing was measured.
