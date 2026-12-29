# Optional orthogonal detours and gentle terminal turns

> Superseded by [Unified arrow routing rules](ARROW_ROUTING_RULES_PLAN.md). This file records the earlier implementation.

## Confirmed scope

- “Rapid acceleration” means the abrupt curve near the arrowhead, not animation timing.
- Keep unobstructed direct diagonals.
- Prefer orthogonal detours only when their actual rounded length is at most about 120% of the existing safe route.
- Prefer side-interior attachments and adequate terminal straight runs. Preserve a safe original route in constrained openings rather than hiding an arrow for appearance.
- Keep existing attachment spread, allowed arrow overlap, preview/selection consistency, and AI-protection behavior.

## Reproduction and root cause

Approximate rectangles: source `(128,67,96,34)`, siblings `(64,168,96,34)` and `(201,168,96,34)`, target `(238,266,120,34)`. Current route starts almost vertically, then follows a diagonal; final bend control is `(222.74,283)`, its trim is `6.867`, and the final straight run is `8.393`. The approximate target landing is its left midpoint; it reproduces tight curvature but not the screenshot's exact corner contact. Parent captured the same structure with measured height `32.3984` in `corner-before.json` and `corner-before.png`.

- Current visibility search permits arbitrary-angle edges and minimizes Euclidean length.
- Endpoint guard corners and center-ray clipping permit corner contacts.
- Midpoint taper restores the original position at exact corners.
- `roundRoute` limits trim to 45% of the shortest adjacent leg, then repeatedly halves it for clearance. The short terminal leg forces a tight curve.
- `retain` updates attachments while preserving old trim points, which can introduce a tangent kink.

## Minimal implementation

### Preserve the baseline

Keep the current router as the safe baseline and fallback. Return existing clear direct connections immediately, including diagonals. For a detour, compute baseline geometry and actual shaft length once with `shaftSegments`, then run one optional rectilinear candidate stage. Choose a validated candidate only when its rounded shaft length is no more than `baselineLength * 1.2`; otherwise return the baseline. Do not compare costs containing bend penalties as though they were geometric length.

### Ports and approach room

Preferred candidates use side-interior attachments and outward-normal gateway points. Derive distributed coordinates from the current midpoint bias, without the corner-restoring taper for these preferred ports. Include midpoint alternatives when useful; do not include endpoint corners as preferred attachments.

The gateway reserves a turn plus a straight terminal stem. Start with preferred corner trim 12 and final straight run `max(10.5, minimumArm)`; make the gateway distance large enough that the existing 45% trim cap still permits at least 8 units on each arm of the last rounded turn. A normal gateway distance of at least 24 units satisfies those normal-scale minimums. Validate every candidate with actual bounds and current zoom-adjusted head/stroke widths.

Preserve the direct short-arrow path. These gateway requirements apply to the optional detour, not all arrows. If preferred ports are blocked, retain the safe ordinary fallback.

### Bounded orthogonal candidate search

Try simple L/Z centerlines between normal gateways first. For additional obstacles, reuse the existing local obstacle discovery and bounded waypoint sets; do not build an X-by-Y grid or eager pairwise elbow vertices.

For each pair of existing waypoint nodes `a,b`, lazily consider:

- One straight segment when aligned.
- An L connection through `(a.x,b.y)`.
- An L connection through `(b.x,a.y)`.

Each connection has at most one implicit elbow. Check its one/two legs against the full rectangle index and store the elbow only in the winning predecessor record. Keep the explicit node count comparable to the current visibility graph. Search remains O(n²) edge considerations, like the existing dense algorithm, rather than an O(n²)-node grid.

Use incoming axis in the search state when adding a bend penalty. Prefer fewer turns among comparably short routes; tie-break deterministically. Keep the existing local limits `[8,24,64,128]`, cache repeated segment checks within the candidate stage, and use the baseline-derived length budget to prune obviously excessive detours. The final acceptance comparison uses actual rounded length.

Reconstruct, remove duplicate/collinear points, reject reversals, and round the orthogonal centerline once. First/last segments must follow the selected side normals. All other legs avoid both endpoint guards and all unrelated objects. The ordinary full-scene index remains the final authority even when only a local obstacle subset supplies waypoints.

### No microscopic terminal curve

Normal gateway spacing is the primary fix, not a different Bezier easing formula. Preferred candidates must retain at least 8 units on both arms of their rounded elbows and at least 10.5 units of final straight run at normal zoom, matching the parent's focused regression. At overview zoom, allow the effective arrowhead size to increase the terminal requirement.

If rounding would shrink below the preferred minimum, reject that optional candidate and try another side/rail. Do not make it pass by repeatedly halving the final turn. Keep existing robust clearance behavior only in the safe ordinary fallback. All preferred curves and both arrowhead arms still pass existing sampled-chord clearance checks.

### Retention without kinks

Whole-scene translation remains exact and does not reapply midpoint bias. For moved/resized endpoints, recover the raw centerline from quadratic controls, which are the actual elbow vertices, rather than treating the previous trimmed endpoints as fixed bends. Update side attachments and the tangential coordinates of first/last elbows to preserve normal approaches and orthogonal neighboring segments. Re-simplify, re-round, and revalidate the whole candidate.

If topology cannot be safely adapted, return `null` and allow fresh routing. Do not preserve stale trim points or a tight terminal curve merely because it remains collision-free. Do not add persisted board fields; use transient route metadata only if reconstructing centerlines proves insufficient.

Check the viewport's route-memory adoption threshold: a valid retained ordinary route must not prevent the new preferred geometry from ever appearing. Prefer keeping style eligibility in router retention rather than duplicating routing policy in the viewport.

## Files and integration

- Primary implementation: `src/shared/arrow-routing.ts`.
- Narrow related adjustment: `src/renderer/editor/viewport.ts` only if transient retention metadata/adoption requires it.
- Tests: `tests/unit/arrow-routing.test.ts` and the parent's new `tests/e2e/arrow-routing.spec.ts` case containing `near-equal detour`.
- Do not change node positions, physics, animation timing, board serialization, AI protection, or unrelated UI. Add no comments, dependencies, or settings.

## Required verification

1. Parent's packaged regression: interior left-side target landing, axis-aligned straight legs, orthogonal quadratic controls, both quadratic arms at least 8 world units, final straight run at least 10.5; preserve after source X +6, target X +20 and Y -4.
2. Direct diagonals and short aligned arrows remain unchanged.
3. Comparable orthogonal detour wins; a deliberately over-budget orthogonal detour loses to the safe ordinary route. Compare actual rounded lengths.
4. Four sides, corner-directed rays, differing rectangle sizes, fan-in/fan-out spread, allowed coincident arrows.
5. Multi-obstacle paths, narrow openings, sealed endpoints, head-only collisions, normal and overview zoom.
6. Repeated retention and resize preserve tangency/axis alignment and avoid cumulative drift; whole-scene translations remain exact.
7. Free and bound previews match committed routing; hit tests and marquee use the visible path.
8. Measure representative ordinary and dense scenes; no grid explosion or unbounded retry sequence.

Run routing/geometry unit tests and typecheck, package, run the focused desktop case, and inspect before/after screenshots at matching viewport/zoom. Deliver the branch-specific app and ZIP, commit, and open a reviewable PR without merging.

## Final implementation and verification

- Preferred searches share a deterministic cap of 8,192 edge considerations across local graph stages and fall back safely at that limit.
- Fresh candidate geometry carries its ordinary-route length budget in a router-local WeakMap. Periodic viewport adoption uses that budget, preventing a retained preferred route from accumulating a second 20% allowance.
- Retention clones recovered bend controls before adaptation, so successful and rejected moves both leave previous geometry unchanged.
- Routing, geometry, and AI protection: 60 tests passed; TypeScript checking passed.
- Packaged desktop: all three routing tests passed, including the screenshot fixture, endpoint movement, previews, obstacle clearance, selection, and overview zoom.
- Screenshot fixture: approximately 208.76 units before versus 233.82 units after, a 12% increase; final approach approximately 43.54 units. Direct diagonal sibling arrows remain straight.
- Representative warm timings before → after: four items 0.23 → 0.45 ms; 94 items 0.42 → 0.62 ms (20 runs each). A contrived 98-item diagonal obstruction scene measured 0.41 → 8.35 ms (3 runs), retaining the identical ordinary fallback; the work cap removed an 81 ms optional-search cliff found during validation.
- Fresh desktop screenshot: `docs/acceptance/gentle-arrow-detours.png`.
- Independent final audit approved commit `8e5b6c0` with no remaining must-fix findings.
