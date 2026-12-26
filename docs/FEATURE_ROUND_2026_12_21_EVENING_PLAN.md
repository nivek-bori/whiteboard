# Whiteboard: reliable pane reopening, zoom and default serif weight

## Scope and decisions

- Continue from 1.22.0, retaining existing uncommitted work. Deliver one 1.23.0 ZIP containing one app through the existing download item; do not install or commit automatically.
- Reopen the pane arrangement and its view state. Chat panes may reopen empty; chat history restoration is no longer required. Preserve conversations normally while the app remains open.
- Default serif moves one real face weight, Regular → Medium, with the corresponding italic face and unchanged bold. Existing local Medium assets are available; no font-family or unrelated font change.
- Shift+scroll should produce no navigation. Preserve ordinary two-finger panning, middle-button pan and explicit pinch zoom.
- Closing method clarification is pending. Existing graceful quit/close restoration already exists, so investigate its actual lifecycle and reproduce failures instead of rebuilding the system speculatively.
- Only parent builds/packages/runs Playwright, with background windows and isolated profiles; helpers run only relevant unit tests and leave source uncommitted.

## A. Pane restoration

### Investigation and behavior

- Verify Command-Q/native Quit, window close followed by activation/relaunch, last-pane close, and explicit opening of a saved file. Preserve the topology, split ratios, pane kinds/source attachments, active pane, camera/selection and window bounds.
- Check close-cancel, async active-edit finishing, writes in progress, loaded workspace readiness, and the distinction between closing an individual pane and closing the app. Do not resurrect intentionally closed panes.
- Reopen named boards from current disk contents; never restore an old cached board over newer external data. Missing paths and invalid owners/previews degrade safely. Retain the existing explicit Keep in Workspace choice for untitled content and do not resurrect Discarded changes.
- Do not restore prior chat histories. Ignore old chat payloads when hydrating a reopened workspace and omit them from new close snapshots. Keep chat panes and their document associations. Do not purge unrelated files or the real user's profile during development.
- If the confirmed close path needs a fix, make it at the narrowest lifecycle point, with a before/after reproduction. A periodic or on-change layout checkpoint is appropriate only if evidence shows close-only capture misses a requested lifecycle; protect startup and cancelled close snapshots, and do not introduce per-frame synchronous writes.

### Ownership and checks

- Worker owns main/shared workspace persistence and renderer Documents/App lifecycle integration, plus targeted unit/file/relaunch specs. Coordinate any hooks needed in Canvas/PaneWorkspace; parent owns integration outside the worker's files.
- Tests must use a real close before launching the same localStorage/profile. A concurrent second app is not a relaunch test.

## B. Zoom, pinch and Shift-scroll

### Reference and implementation

- Read current official tldraw camera docs and actual implementation of wheel normalization and camera updates, with a pinned commit/version in a short repository reference note. Distinguish tldraw's formula from Whiteboard's implementation; do not claim an exact match unless it is one.
- Preserve pointer anchoring and existing scale limits. Use relative/multiplicative scaling so the same input produces a smaller absolute zoom change at lower scales; document the formula and examples.
- Current mouse wheel factor `exp(-clamp(deltaY,120)/200)` is coarse (40px gives about 18% zoom out). Normalize detents and choose a gentler gain informed by tldraw, targeting about 10% per ordinary notch unless the source/evidence suggests otherwise. Avoid jumps at low zoom and preserve symmetric inverse motion where practical.
- Trackpad pinch must be independent of device inference: Chromium's Ctrl-wheel pinch uses its logarithmic scale delta directly, preserving natural finger ratios. Exercise actual synthesized pinch input in addition to controlled native wheel events where supported.
- Handle Shift first as a no-op and prevent browser default zoom/scroll for that navigation surface. Do not let a suppressed event contaminate the next wheel/trackpad gesture classification. Apply this to live boards, subwindows, historical views, Local Graph and the file-selector wheel. Ordinary scrolling in chat/settings remains normal unless a shared canvas interception would otherwise move it.
- Retain normal two-finger pan, wheel-vs-trackpad fallback limitations and middle pan. Do not introduce a native addon, dependency or unrelated input preference.

### Ownership and checks

- Worker owns navigation.ts, Canvas wheel/pinch-specific hunks, VersionPreview/LocalGraph input handlers and shared navigation tests. Parent owns the small AirNavigator Shift-wheel guard to avoid overlapping work.
- Verify absolute changes at 100%, 20% and 5%, inverse wheel motion, clamping, pointer anchors, Shift including Ctrl/Shift, normal trackpad panning, native/synthesized pinch, source/subwindow independence and no document edits from navigation.

## C. Default font

- Reuse bundled IBM Plex Serif Medium and MediumItalic in the default serif faces. Keep the CSS normal/inline-bold semantics compatible with the existing rich-text parser and preserve 700-weight bold faces.
- Apply to omitted/default font and the `times`/`serif` aliases. Sans, Mono and Draw stay at their current weights.
- Verify font loading before text measurement, selected/editor appearance and layout consistency. Update font assertions/documentation and inspect the actual app.
- Parent owns this small change while helpers work on restoration and zoom.

## Integration and release

1. Save a separate-index source snapshot and run lifecycle reproductions on 1.22.0 where possible.
2. Integrate bounded helper changes, remove obsolete chat restoration wiring only as required by the new behavior, and preserve native undo/autosave/protection.
3. Run changed-area unit/file tests, typecheck, and a focused packaged app batch. Inspect font/zoom and restored pane behavior; test any fix against the original failing path.
4. Record measured evidence and known hardware limits, verify one-app ZIP/signatures/extracted launch, and update the existing Space item from a fresh checkout in the session Space folder.
