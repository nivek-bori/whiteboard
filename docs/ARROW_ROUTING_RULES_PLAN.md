> Endpoint selection and corner preferences are superseded by [Continuous arrow attachments](CONTINUOUS_ARROW_ATTACHMENTS.md), December 30, 2026. The angle and obstacle-safety constraints below remain applicable.

# Unified arrow routing rules

## Authoritative behavior

This plan replaces the fixed 35% midpoint bias, corner taper, orthogonal-first 20% policy, and soft-only routing tiers. Reuse useful helpers; remove obsolete policy and duplicate candidate stages.

- Use a single straight segment whenever possible.
- Otherwise use straight middle segments with as few bends as practical, without substantially lengthening the route.
- At both endpoints, the actual shaft tangent must make an angle strictly greater than 40 degrees with the attached side's tangent. Normal 90-degree incidence is allowed.
- Prefer a good route/side before shifting its attachment. Shift only toward the side midpoint relative to the natural attachment in the CURRENT layout, never historical position and never past the midpoint.
- Corner avoidance is a preference; the angle and obstacle/head safety rules are hard constraints.
- If no validated candidate satisfies those hard constraints, omit its geometry but preserve its board record. Do not return a shallow-angle legacy fallback.

## Precise endpoint predicates

Let side outward unit normal be `n`, side tangent be `t`, midpoint be `m`, attachment be `p`. At the source, `v` is the first nonzero drawing tangent; at the target it is the negative final drawing tangent, so both point outward from their endpoint.

Require finite nonzero `v`, `dot(n,v)>0`, and:

`dot(n,v) > tan(40 degrees) * abs(dot(t,v))`.

Exactly 40 degrees fails. Construct with a small safety margin, such as 40.1 degrees, then validate the strict predicate with numerical tolerance. For a quadratic, use `control-start` at its start and `end-control` at its end. Zero-length tangents do not count as valid. Check the final rounded geometry, not only its raw centerline. Arrowhead-arm clearance remains separate.

## Natural current-layout attachment

Use the parent's suggested deterministic supporting-line reference. It avoids history dependence and avoids circularly deriving the reference from a gateway created from an already shifted attachment.

For current endpoint center `c`, opposite endpoint center `a`, chosen side midpoint `m`, and outward normal `n`, set `d=a-c` and intersect the center-to-center LINE with the side's supporting line:

`q = c + d * (dot(n,m-c) / dot(n,d))`.

Clamp only q's tangential coordinate to that side's finite extent to obtain natural attachment `p0`. The normal coordinate stays exactly on the side. If `dot(n,d)` is numerically zero, use that side's midpoint. A rear-side candidate uses the line's backward extension; the final shaft must still point outward and pass the hard angle test. This is an explicit alternative-side reference, not a claim that the direct center ray naturally exits there.

For free previews, the opposite center is the exact cursor. Concentric endpoint bounds retain the existing no-direct-arrow handling; detours still require valid geometry.

Every final attachment must be expressible as:

`p = p0 + lambda * (m-p0)`, where `0 <= lambda <= 1`.

This allows only the closed segment from natural attachment to midpoint: no outward movement and no crossing the midpoint. Recompute `p0` from current rectangles/cursor on every layout change. Alternate sides are permitted; their references are computed by the same rule, never invented from an adjusted gateway. No reference metadata needs to be persisted or reconstructed from yesterday's path.

## Corner preference

Initial visual inset: `min(sideLength/4, 6/scale)` world units, i.e. six screen pixels except on tiny sides. Supply world-space inset from `canvasArrowRouter`; default to six world units for standalone router callers. Do not infer zoom from stroke width.

When p0 lies in this corner region, prefer an inward landing nearer the midpoint, including the full midpoint when safe and within the reasonable-length allowance. The visual region includes stroke clearance. A short inset route wins over a substantially longer midpoint route. If blocked, try another route/side before sacrificing the corner preference. A narrow opening may use less corner clearance, but never a shallow endpoint tangent. Remove the current taper restoring exact-corner attachments.

## Candidate pipeline

### Straight lines first

Enumerate the small set of source/target side pairs. For each, compute their natural references and permitted inward intervals, then seek a straight segment satisfying both angle predicates.

For fixed sides, endpoint positions are affine in two inward lambda values. Clip their angle-feasible polygon for cheap candidates. When obstacles block boundary candidates, use slope/intercept line coordinates: inward endpoint intervals and angle limits form linear halfplanes, and passing above or below each clipped expanded obstacle splits feasible cells. Testing the bounded cells also finds corridors requiring both endpoints to lie strictly inside their permitted intervals. Every resulting segment and head still receives full scene-clearance checks; angle feasibility does not imply obstacle feasibility.

Prefer a safe straight result, selecting the smallest endpoint adjustments consistent with good side/incidence/corner geometry. Do not add soft bends when the inward-adjusted straight line already satisfies the user's rules. The staircase screenshot admits such a source-right to target-left straight connection.

### One shared detour search

When no validated straight candidate is found, reuse the existing bounded visibility graph, rectangle index, adaptive obstacle discovery, and whole-scene segment checks. Allow both diagonal and orthogonal visible legs. Remove separate orthogonal-first search/preference tiers.

Use real expanded-obstacle corners/rails and endpoint side candidates as waypoints. Simplify candidate polylines by removing duplicate/collinear points and shortcutting removable middle bends. A visible one-segment middle must not become a staircase.

For each route, choose endpoint sides/natural intervals under the same current-layout rule, then:

1. Try natural/minimally shifted endpoints satisfying the final approach angle.
2. Prefer another valid side/route when it improves endpoint shape without substantial extra length.
3. If necessary, add a short outward-normal gateway at an inward-eligible attachment, followed by a soft transition into the middle path. Its endpoint tangent is 90 degrees, but the curve/head must still be clear.
4. Re-round and validate the final shaft, both endpoint incidence predicates, all endpoint interiors, unrelated objects, and head arms.

Reuse the general rounding primitive. Reserve ordinary turn room and a straight terminal run comparable to the effective arrowhead arm; avoid accepting a preferred terminal bend only by shrinking it to a microscopic radius. Try another path/side when it does not fit. No candidate may buy clearance or shorter length by violating the hard incidence rule.

## Unified length/bend ranking

For validated detours found by the bounded search, let Lmin be the shortest actual rounded shaft length. Exclude routes longer than `1.25 * Lmin` from appearance preference. Among the rest minimize:

`score = actualLength + min(24, 0.08 * Lmin) * bendCount`.

Count actual direction changes in the simplified centerline, including endpoint transitions. This gives fewer bends a bounded price while keeping substantially shorter paths competitive, without a special orthogonal tier. The 25% window and weights are implementation tuning values, not new user requirements; verify on both screenshots and record any tuning.

Tie-break by better minimum endpoint incidence, smaller total inward displacement, corner clearance, then deterministic waypoint order. Straight valid paths retain first priority. Angle/safety constraints are never soft score terms.

## Retention and immediate simplification

- Whole-scene translation remains exact, with validation against the current scene.
- Recompute natural references from current rectangle centers and chosen sides whenever geometry is reconsidered. Never permit a larger inward interval because a historical attachment sat farther out.
- Rebuild/reuse raw centerline elbows, regenerate attachments/transitions, then re-round. Do not replace endpoints while retaining stale trim points: that creates kinks and wrong final tangents.
- Validate hard angle and inward predicates on retained geometry too, including unchanged endpoints when obstacles move.
- Before returning a retained bent path, run a cheap direct/simple visibility shortcut. Adopt a newly valid straight/simpler path in that same update, including the last drag update; do not wait for eight further renders after movement stops.
- Keep expensive full graph search bounded and periodic when topology remains valid and no cheap simplification exists.
- Replace `prefers`' orthogonal classification with the unified constraints/cost. No periodic promotion of a straight/simple arrow back into a staircase.

## Failure semantics and performance

Keep existing adaptive local caps and a finite edge budget. Do not allocate an X-by-Y grid or duplicate graphs for separate visual styles.

A null geometry means no validated route found, not proof that no mathematical route exists. Preserve the arrow record, current geometry/null API, and blocked/unrouted indication. Do not add a diagnostic API or UI solely for this rewrite. Bound candidate generation as well as graph edges, while retaining full-scene safety validation.

## Files and ownership

- Rewrite policy in `src/shared/arrow-routing.ts`; remove stale fixed-bias/taper and competing style tiers while reusing indexing, validation, and rounding.
- Update `src/renderer/editor/viewport.ts` for screen-space corner inset and consistent retention/adoption only as needed.
- Replace obsolete exact-35%, taper, and orthogonal-preference tests with properties of the new user rules.
- Preserve all board data, node positions, physics/animation timing, AI protection, preview/selection/thumbnail consistency, and existing file format. No new dependencies, settings, or comments.

## Required regressions

1. Staircase: source `(128,67,96,32.3984375)`, siblings `(64,168,96,h)` and `(176,168,96,h)`, target `(320,145,120,h)`. Existing four controls at `(248,83.199)`, `(248,122.199)`, `(296,122.199)`, `(296,161.199)` should become a safe straight source-right to target-left line when inward adjustment satisfies both incidence rules.
2. Older lower-target case: source as above, siblings X64 and X201 at Y168, target `(238,266,120,h)`. Preserve obstacle avoidance and remove avoidable tight final curvature.
3. Incidence just below, exactly at, and just above 40 degrees, both endpoints, all four sides, straight/curved/reversed arrows; 90 degrees passes.
4. Inward-only/current-layout reference after moving/resizing either endpoint, changing side, scene translation, and repeated retention; no midpoint crossing or outward movement.
5. Corner preference at normal/overview zoom, tiny/wide/tall rectangles, fan-in/fan-out spread, allowed coincident arrows.
6. Clear straight path wins; fewer bends may justify a small length increase but not a substantially longer detour.
7. Constrained scenes either produce hard-angle-valid safe geometry or retain the record without drawing; no shallow legacy fallback.
8. Actual rounded-curve/head clearance, preview/commit equality, hit tests/marquee, and immediate simplification on the last drag update.
9. Bounded candidate generation and graph search, with performance checks on normal/dense scenes.

Run relevant routing/geometry tests and typecheck, package, run the focused desktop regressions, and inspect screenshots at matching bounds/zoom. Deliver branch-specific app and ZIP, commit the coherent rewrite, and open a reviewable PR without merging. This task writes only this plan.

## Verification findings resolved

- Straight search now covers both one-parameter and two-parameter interior corridors; polygon-boundary candidates alone had missed valid straight lines.
- Discovered obstacles, generated gateways, visibility vertices, and graph edges are bounded separately; whole-scene collision checks still examine relevant obstacles beyond those caps.
- AI protection receives the same zoom-dependent corner inset as the canvas.
- Exact endpoint-angle thresholds are tested on source and target tangents, including retained quadratic geometry and reversed routes.

## Final acceptance

- 67 focused geometry, routing, and AI-protection tests passed; TypeScript checking passed.
- All four packaged desktop routing scenarios passed, including screenshot reproduction, immediate simplification, endpoint movement, preview/commit parity, selection/marquee, and overview zoom.
- Independent final audit approved `f06b5e0`, including two interior-corridor cases and 16 transformed variants, midpoint landings, bounded work, and matching AI-protection corner settings.
- Both screenshot target landings now reach their side midpoints where safe; the staircase becomes a straight segment, and the lower-target layout uses one bend. A near-touching 200-unit box pair retains a roughly16-unit inset connection instead of a roughly143-unit midpoint connection.
- Screenshots: `docs/acceptance/straight-first-rules.png` and `docs/acceptance/minimal-detour-rules.png`.
- Search remains bounded: null means no validated route found within the search, not proof that no possible route exists. Stored arrows are preserved.
