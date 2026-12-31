# Midpoint arrow attachments

> Superseded by [Unified arrow routing rules](ARROW_ROUTING_RULES_PLAN.md). This file records the earlier implementation.

## Confirmed behavior

Kevin clarified on December 28: shift existing attachments toward their side midpoint without crowding; shifts may be large. Entry and exit arrows may overlap. Preserve a distributed set of attachment positions rather than snapping arrows to one midpoint or a narrow central band.

## Existing implementation

- `src/shared/geometry.ts` clips center-to-center rays to rectangle boundaries. Preserve these general geometry primitives and their existing tests.
- `src/shared/arrow-routing.ts` uses those primitives for direct paths, visibility-graph entry/exit legs, free cursor previews, and retained routes.
- `src/renderer/editor/viewport.ts` shares routed geometry between rendering, pointer hit tests, marquee selection, and route memory. No independent renderer-only adjustment is appropriate.
- Other arrows are already excluded from obstacle checks. Do not add exclusive ports, arrow-arrow avoidance, or board-wide attachment allocation.

## Attachment mapping

Add a private helper in `arrow-routing.ts` that takes an ordinary clipped boundary point and its rectangle:

1. Identify the boundary side touched by the original clipping, with a small floating-point tolerance. At a corner, choose the vertical side deterministically; keep the normal coordinate exactly on that side.
2. Let `m` be that side's midpoint coordinate, `s` the original coordinate, and `h` the side half-length. For the inner 80% of the half-span, use `s' = m + 0.65 * (s - m)`. In the final 20% near either corner, smoothly taper the bias to zero: `u = clamp((abs(s-m)/h - 0.8)/0.2, 0, 1)`, `f = 0.65 + 0.35*u*u*(3-2*u)`, `s' = m + f*(s-m)`. Exact corners remain unchanged so crossing from one side to its neighbor cannot jump.
3. Leave zero-sized cursor targets unchanged; only real rectangle attachments receive the bias.

This moves each attachment 35% of its current distance toward the midpoint. Large items permit proportionally large shifts. The mapping remains strictly increasing, retains at least 65% of the original spacing, leaves existing midpoints unchanged, and does not coalesce distinct same-side positions. It deliberately does not guarantee a minimum pixel gap in an arbitrarily dense fan; already coincident arrows may remain coincident. The 0.65 coefficient is an implementation tuning choice, not a user-specified value.

## Implementation sequence

### Direct paths and previews

- Obtain the existing `clipArrowShaft` result, then construct its biased candidate using the shared helper for both real endpoints.
- Validate the candidate shaft against both endpoint interiors with `entersEndpoint`, in addition to the current unrelated-object clearance. Moving a point along a rectangle edge can make a formerly safe straight segment pass through the other endpoint.
- Recompute and validate the arrowhead using `checkedHead`; free previews have no head and must end at the exact cursor.
- Prefer the biased candidate when valid. If it fails, test and keep the original direct shaft before searching for a detour. A midpoint preference must not force a detour when the original straight route is valid.
- Preserve covered endpoints, concentric/touching bounds, and cursor-inside-source behavior.

### Routed paths

- Apply the same helper to the clipped source/target attachment in visibility-graph `start` and `finish`, before `roundRoute` constructs smooth joins. Do not post-process an already rounded path, which could make its first or last straight leg disagree with the adjacent curve tangent.
- Check endpoint interiors and unrelated obstacles for these altered first/last legs. Continue to use the existing protected `connects`, rounded-curve clearance, and head validation.
- Search with biased attachments first, preserving the existing `CORNER_ROOM` then zero-room attempts. If no biased route is valid, repeat the existing search with original attachments so narrow openings remain usable.
- Keep fallback bounded and reuse the same obstacle discovery/index; do not change graph limits or add a new routing algorithm.

### Retained routes

- `reattach: false` validates and returns the already positioned geometry without applying the bias again; whole-scene translations must not compress attachments repeatedly.
- For reattachment, compute the original clipped positions from the source/target aim, then bias them once. Validate all straight legs, sampled curves with their error margin, endpoint interiors, and the new arrowhead.
- Prefer the nearest actual bend control point as the aim for a bent route (`pieces[1]?.control` at the source and the last applicable bend control at the target), rather than a trim point that was itself derived from an already biased attachment. Direct routes continue to aim at the opposite rectangle center. This prevents repeated reattachments from feeding the previous bias back into itself.
- If the biased reattachment is invalid, try the original clipped reattachment. If that also fails, return `null` so the existing caller performs fresh routing.
- Keep interior bends and route topology stable when the reattached geometry remains valid; do not mutate previous geometry or saved board records.

## Scope and ownership

- Production change: `src/shared/arrow-routing.ts` only unless a concrete integration failure proves another caller needs modification.
- Regression coverage: `tests/unit/arrow-routing.test.ts`; add a focused packaged-app case in `tests/e2e/arrow-routing.spec.ts` if useful for the requested visual proof.
- Preserve all board positions, IDs, persistence format, selection behavior, typography, and app controls.
- Add no code comments, dependencies, configuration flags, or public helper exports solely for tests.

## Acceptance checks

1. Horizontal and vertical midpoint connections remain identical, including very short direct arrows.
2. Diagonal connections on each of the four sides move toward that side's midpoint, remain on the same side, and satisfy the specified mapping when no safety fallback is needed.
3. A broad fan of destinations produces ordered, distinct source attachments retaining 65% of their original same-side separation. A converging fan exercises target attachments too. Duplicate routes remain allowed.
4. Near-corner crossings remain continuous in fresh and retained routes; exact corners remain unchanged; reversing an unobstructed edge swaps its attachment endpoints; small rectangles and wide/tall rectangles produce finite boundary points.
5. A midpoint shift blocked by an unrelated item, by the opposite endpoint, or by a chevron collision falls back to safe original geometry without hiding an otherwise valid connector.
6. Obstacle-detouring routes still protect all legs, rounded curves, and chevrons at normal and overview zoom; original narrow openings remain routable.
7. Free previews share source bias, preserve the exact cursor, and bound previews match committed routes.
8. Repeated stationary validations and whole-scene translations do not progressively migrate attachments. Reattachment after endpoint movement/resizing remains safe and keeps valid interior bends.
9. Existing point hits and marquee tests continue to use the visible route; no renderer-only discrepancy.

## Verification and delivery

- Run `vitest run tests/unit/geometry.test.ts tests/unit/arrow-routing.test.ts` and `npm run typecheck`.
- Package the macOS app; run the routing desktop scenario and the focused fan/convergence scenario against that package.
- Capture the actual packaged app with a small branching/converging fixture showing attachments distributed toward side centers. Inspect the screenshot before delivery.
- Deliver `~/Github/whiteboard/whiteboard_midpoint-arrow-attachments.app` and a matching ZIP in the app conversation.
- Commit the scoped change on `fix/midpoint-arrow-attachments` and open a reviewable PR. Do not merge.

## Audit refinement

A square source and a target moving from (400, 399.999) to (399.999, 400) exposed a 49.5px attachment jump with uniform bias. The corner taper above resolves this while preserving the main midpoint preference and monotonic spacing. The packaged preview test also now places its free cursor 40 screen pixels outside the target, beyond obstacle clearance even at maximum zoom; its previous 20px position fell inside the target clearance at the fixture's fitted 299% zoom.

## Verification results

- Geometry/routing: 28 tests passed.
- Directly affected AI-protection: 28 tests passed.
- TypeScript checking passed.
- Both packaged routing tests passed, covering branching/converging attachments, obstacle avoidance, free/bound previews, hit selection, marquee, and overview zoom.
- Independent audit approved the continuous corner taper with no remaining must-fix findings.
- The release uses the original local checkout, including its existing unpublished undo-repeat commits. The review branch contains only this feature on GitHub main so those unrelated changes are not included in the PR.
