# Splitter, zoom and navigator tuning — December 23

## Goal and constraints

Fix the vertical splitter highlight shown in the screenshot: the divider's header continuation must turn blue together with its body, all the way to the application top edge. Tune wheel zoom, pinch responsiveness, file-wheel motion and Control-Z selection fitting. Preserve exact drag behavior, data/history, pan/zoom anchor semantics, reduced motion, app min/max camera scale and current pane layout.

No user board edits, installed-app replacement, unrelated cleanup or commits. Shared working directory: preserve all existing work. Only parent packages and runs background isolated Electron tests. Version 1.28.0 after validation.

## Clarifications pending

- Modifier-scroll: user says it is still zoom. Determine keep versus disable and exact modifier; preserve actual trackpad pinch separately.
- 1.3x exponentiality: determine stronger scale-dependent attenuation at low zoom versus nonlinear input magnitude.
- Release velocity/max-speed/deceleration: determine sidebar file wheel versus canvas zoom versus both.

## A. Full-height splitter feedback (worker)

Own PaneWorkspace.tsx and pane-workspace.css, plus focused e2e divider-highlight.spec.ts. The header extension currently renders separately from the interactive divider and never receives its hover/focus color. Share active divider identity/state or minimal equivalent so matching header continuation and body show the same highlight on hover, keyboard focus and captured dragging. Clear hover when leaving, focus when blurred, drag when released/cancelled/lost capture. Preserve keyboard resizing and cancellation.

Highlight only the actual divider and its existing continuation; do not draw a line through unrelated nested panes. Header extensions exist only for x-axis dividers touching the stage top and must respect scroll offset. Keep header controls hitboxes, drag strip and scroll behavior intact. Test first root split, a top-touching nested vertical split, leave/focus/blur, pointer drag outside the hitbox, and ensure a lower nested divider has no false header extension. Verify rendered color and line coordinates reaching y=0. No package/Playwright by worker.

## B. Control-Z fit presentation (worker)

Own Canvas.tsx only fitSelection and camera-animation support, plus tests/e2e/selection-fit.spec.ts. Parent owns wheel-navigation shared helper separately and will avoid Canvas while worker active.

Keep selection bounds for boxes and routed arrows. Fit selection 15% less tightly by scaling the current computed fit target by 0.85 around the viewport center, respecting camera min/max. Preserve center and empty-selection no-op, Command-Z undo and editor guards. Animate only Control-Z selection fit with a short ~200 ms smooth-in/smooth-out curve (quintic smoothstep is acceptable); interpolate scale in log space and viewport-centered world position so the selected region ends correctly centered. Reduced motion is immediate.

Any new camera input (wheel/pinch/pan/zoom button/load/restore), object gesture or document change must stop/supersede the fit animation; do not replay stale frames. Retargeting Control-Z must start from the displayed frame. Clean up rAF on unmount. Reuse existing camera mutation path, avoid animation state frameworks or per-frame layout recomputation. Test target padding/scale, intermediate motion endpoints, interruption by wheel and reduced motion. No package/Playwright by worker.

## C. Navigator/zoom tuning (parent)

Inspect shared navigation.ts wheel device classification and all callers (Canvas, LocalGraph, VersionPreview); use one policy across views. Keep small pinch changes unquantized, pointer-anchored and immediate, with no new dead zone. Characterize any loss caused by event batching, DOM rounding or native detection before claiming physical hardware response.

File-wheel keyboard duration should be existing duration /1.2, with a smoother start and a shorter slow tail. Preserve repeated-key intended-target semantics and reduced motion. Wheel release changes need a defined quiet-input detection, no speculative future path or snap. Implement after clarified scope and measure baseline versus new release displacement, velocity and settle time. Choose an explicit conservative max speed and preserve input reversal responsiveness and frame-rate independence. No forced trajectories beyond current input.

## Verification and release

Focused unit tests: navigator timing, speed bounds, release behavior, refresh stability, zoom device classification, tiny pinch inputs, scale-dependent sensitivity/inverse behavior. Packaged scenarios: native/synthetic precision wheel, pinch, modifiers, min/max scale, pointer anchor, Control-Z padding/animation/interruption/reduced motion, actual splitter/header hover colors in split layouts, navigator keyboard/wheel reversal. Run only relevant checks. Typecheck and whitespace check required. Review screenshots, build/sign/extract/launch, then update existing download item.

## Confirmed tuning contract

User clarified: modifiers must not prevent scrolling (including Shift); wheel zoom sensitivity should increase with current zoom; release speed/cap/deceleration changes concern the sidebar file wheel.

Wheel zoom uses half the former logarithmic base gain, k=log(1.1)/2 per signed inward detent. Use scale power 1.3 via the exact incremental flow `next = (scale^-0.3 - 0.3*k*detents)^(-1/0.3)`, clamped to existing limits. This preserves inverse and event-partition behavior away from clamps and provides stronger sensitivity at high scales. Pinch/Control-wheel uses its separate continuous response, with a modest 1.15 gain (`exp(-dy*1.15/100)`), no threshold or quantization. Modifier keys do not suppress navigation; keep ordinary precise scroll panning, detent zoom and Chromium Ctrl-pinch interpretation.

Navigator keyboard duration = prior /1.2 (single row 2/3 second), with quintic smooth-in/smooth-out instead of abrupt-start cubic ease-out. File wheel input remains fractional with no snap or predicted destination. Track actual input time; after 50 ms quiet, reduce the current residual target distance to one quarter and halve the exponential time constant (65→32.5 ms): initial release velocity becomes half and decay rate doubles. Apply the release adjustment once per burst, retaining the displayed position. Cap wheel following at 12 rows/second while input is active; clear accumulated excess at list edges and preserve reversal. Compare old/new controlled release fixtures and test frame partition stability; no claim of physical finger-release detection (DOM wheel timing supplies the quiet boundary).

C worker ownership: navigation.ts, LocalGraph.tsx navigation factor application, navigation.test.ts, canvas-navigation.spec.ts/navigation-helpers.ts and affected local-graph/preview zoom checks. Keep Canvas worker B independent. Export a small shared scale resolver if needed so all callers apply identical nonlinear wheel policy. Parent owns sidebar motion and its tests.
