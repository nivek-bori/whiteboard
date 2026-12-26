# Whiteboard: adaptive bottom spacing, accepted-object deletion and faster navigator

## Scope

- Build on 1.21.0; preserve all uncommitted work, avoid unrelated changes and do not install or commit automatically.
- Deliver one 1.22.0 ZIP containing one app through the existing download item.
- Confirmed: the reported AI-object deletion failure occurs **after Accept**, not in pending draft previews. Do not make unaccepted proposal content editable as a workaround.
- Interpret “charbar” as the chat composer. Use application-window height, not pane height, to calculate both bottom gaps.
- Parent alone runs packaging and Playwright, with `WHITEBOARD_E2E_BACKGROUND=1` and isolated profiles. Helpers run relevant unit tests and leave their patches uncommitted.

## A. Adaptive bottom spacing

- Define one shared CSS token `--wb-bottom-space: clamp(10px, 2vh, 28px)`.
- Use it for the tool tray bottom and chat pane bottom padding, replacing fixed 11px/20px values. At 760px tall the common gap is 15.2px; minimum and maximum prevent edge crowding and excessive empty space.
- Preserve the zoom indicator's current optical offset from the toolbar using the shared baseline plus its existing difference. Fix narrow-pane overrides so they do not reintroduce a fixed gap.
- All splits use the same window-relative value. Chat content must still scroll vertically, composer controls remain reachable, and short panes must not force the toolbar outside the pane.
- Preserve existing horizontal padding, composer one/multiline behavior, title fades and overall pane geometry.
- Worker owns shared base CSS and relevant toolbar/chat/narrow override CSS plus a focused layout test. Parent visually reviews short/tall and split windows.

## B. Accepted AI object deletion

- Reproduce with the real fixture AI → draft → Accept flow, then select and delete created labels/arrows. Include accepted tree members, offset-bearing trees, a multi-selection and AI-protected objects (user deletion remains allowed).
- Compare ordinary created objects and accepted objects through input focus, selection IDs, active tool, draft masking, entity removal, validation, tree materialization and history/autosave.
- Fix the root cause in the shared removal/input path; do not special-case AI provenance or silently accept pending proposals. Preserve incident-arrow cleanup, tree membership/offset pruning, subtree-owned boards and one-step undo/redo.
- Deletion must remain available outside text editing even when Typewriter is enabled. Inside the text editor Typewriter protection remains as specified.
- If an operation is rejected, report the error through the existing canvas error surface rather than silently failing or raising an unhandled event exception.
- Worker owns deletion-related Canvas hunks/shared commands or tree helpers only where necessary, focused unit tests and new accepted-deletion E2E. Send the reproduction spec early for the parent's before/after run. Do not edit pointerUp's empty-marquee branch; parent owns that small change.
- Do not invent a reproduction or claim a fix without evidence. Report any remaining unreproduced case with the checked scenarios.

## C. Empty Shift-click

- Primary click on empty canvas clears selection whether Shift is held or not. Use the click-vs-drag threshold: do not clear on pointerdown, so Shift-drag can continue adding a marquee to the original selection.
- Preserve Shift-click membership toggling on objects, Shift-drag group movement, ordinary empty clicks, gesture cancellation, middle pan and context menus.
- Parent owns pointerUp's empty-marquee branch and regression checks covering empty Shift-click, additive Shift-marquee and cancellation.

## D. Navigator speed

- Reduce opening fade from 140ms to approximately 60ms. Keep drag-hide/reveal behavior correct and reduced-motion overrides intact.
- Inspect opening work before changing data loading. Do not add stale catalog caches that can misidentify the current file or activate the wrong pane. Preserve refresh coalescing, search/IME, current-file/version identity and loading/error states.
- Give key-driven selection a separate faster timing from wheel snapping: target roughly 120–160ms for one row and a bounded short duration for larger jumps. Preserve bounded monotonic arrival, accurate selected/active row and no bounce.
- Rapid repeated arrows must retarget from the current displayed position, advance from the intended selection, and settle promptly after release. Home/End/Page movement and reduced motion must remain correct.
- Wheel gesture collection, swipe-strength destination and snap motion should stay unchanged. No extra per-frame catalog scans or layout reads.
- Worker owns AirNavigator/air-motion/air-frame and navigator CSS/tests. Parent checks native arrow repeat, opening visibility, drag placement and catalog refresh regressions.

## Verification and delivery

1. Snapshot this round with a separate temporary Git index; preserve the user's actual index.
2. Implement independent areas with explicit file/hunk ownership, review helper reports and reproduce the deletion issue on the previous packaged app where possible.
3. Run changed-area unit tests and typecheck; package once and run focused app checks. Fix proven integration failures and rerun their affected checks.
4. Inspect representative spacing and navigator renders; record timings and tests without overstating hardware or performance evidence.
5. Bump 1.22.0, verify ZIP roots/signature/extracted launch, then update the existing Space download from a fresh checkout inside the session Space folder.
