# Scroll Smoothing and Input Classification — December 23

## Goal

Make whiteboard navigation feel direct and consistent across trackpads and wheels by preserving fractional input distance, using elapsed-time smoothing, respecting direction reversals, and avoiding a second layer of artificial inertia over OS-generated momentum.

## Existing implementation found

- `src/renderer/editor/navigation.ts` already normalizes line/page deltas, keeps fractional pixel input, applies an elapsed-time zoom curve, and uses the available `WheelEvent.momentum` signal to avoid classifying momentum as detented zoom.
- `src/renderer/components/air-motion.ts` already follows the file-wheel target with elapsed-time exponential smoothing, an active speed limit, an inferred release phase, and direct target reversal.
- `docs/FEATURE_ROUND_2026_12_23_MOTION_PLAN.md` and its acceptance note describe an earlier comprehensive wheel and camera change. Do not reapply those settings or widen scope into pane appearance, selection-fit animation, or release packaging.

## Required work

1. Trace all wheel callers and identify which paths receive native momentum metadata and which only see normalized navigation deltas.
2. Check for double-smoothing / double-inertia: the OS may already deliver a momentum tail, while the file wheel adds its own follow lag and an inferred release adjustment.
3. Verify that direct reverse input retargets from the displayed position and is not masked by stale target travel.
4. Preserve fractional deltas and normalize `deltaMode` consistently; do not round or discard sub-pixel values.
5. Use elapsed-time formulas and prove equivalent outcomes for different frame partitions around input and quiet boundaries.
6. Keep touch pinch continuous and pointer anchored; wheel zoom retains its current nonlinear scale policy, inverse behavior, and clamps.
7. Use `WheelEvent.momentum` only where its runtime signal is actually present. Retain a bounded quiet-time fallback where the signal is absent; do not claim the DOM quiet period exactly identifies finger lift.

## Files and boundaries

- Inspect and, only if needed, update `src/renderer/editor/navigation.ts` and its direct callers in `Canvas.tsx`, `LocalGraph.tsx`, and `VersionPreview.tsx`.
- Inspect and, only if needed, update `src/renderer/components/air-motion.ts` and `AirNavigator.tsx`.
- Add or update focused tests in `tests/unit/navigation.test.ts`, `tests/unit/air-motion.test.ts`, and `tests/e2e/canvas-navigation.spec.ts` or existing navigator scenarios.
- Avoid dependency changes, broad UI redesign, unrelated camera animation changes, and release/package actions.

## Acceptance criteria

- A small fractional input yields proportional movement without a threshold or snap.
- Equivalent input streams settle at equivalent destinations independent of frame rate or event partitioning.
- Reversal responds from the currently displayed position without continuing old target travel.
- OS momentum events do not get interpreted as fresh detented wheel input or cause an excessive second inertial tail.
- `deltaMode` pixel, line, and page input is handled with the existing viewport scale conventions.
- Zoom stays pointer anchored, inverse-consistent away from clamps, and within existing scale bounds.
- Reduced-motion behavior remains immediate.
- Focused relevant tests and typecheck pass; physical-device feel is reported as unverified unless actually measured.

## Known limits

- Browser wheel events do not reliably report physical finger release on every device. Quiet-time detection is an approximation.
- Browser automation can verify synthesized wheel/pinch behavior, but not physical trackpad feel.

## Implementation result

- Removed the 50 ms release-time reduction that discarded 75% of the remaining target distance. Exponential following now keeps the complete accumulated input distance; timing changes the path, not the settled destination.
- Focused tests cover fractional travel, partitioned event timing, frame-partition stability, and immediate reversal.
- `tests/unit/air-motion.test.ts` (39 tests) and `npm run typecheck` passed. Physical trackpad feel remains unmeasured.
