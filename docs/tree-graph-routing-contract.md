# Tree and Graph routing integration

## Authority and activation

- Source plan sections 7 and 13, amended by `TREE_GRAPH_EXECUTION.md`, govern this phase.
- Tree crossings below 30 degrees are forbidden. The original optional sub-30-degree deformation and shallow-route fallback are superseded. Graph–Graph crossings may remain shallow. A mixed crossing can move only the Tree shaft.
- Ordinary gaps apply at 30 degrees and above. Gap treatment affects arrow–arrow intersections only. Tree routes still avoid every box, including offscreen and unrelated components.
- Keep routing changes behind the same isolated feature boundary as live layout until integrated acceptance. Existing unavailable-route reporting remains the prototype fallback; do not invent a new product presentation or silently claim exhausted search proves no route exists.

## Existing seams

| Surface | Current behavior | Required integration |
| --- | --- | --- |
| `shared/geometry.ts` | Continuous line/quadratic shaft, arrowhead, segment iteration and SVG path | Preserve continuous geometry for picking; add only the reusable geometric operations needed for validated fragments. |
| `shared/arrow-routing.ts` | Full-scene box index, retained-route validation, visibility search beyond 128 blockers | Extend Tree endpoint/port and crossing constraints while retaining complete obstacle validation. Graph never calls this search. |
| `editor/viewport.ts` | Every edge uses the Tree router; route age triggers quality search every eight evaluations | Dispatch explicit editable Tree/Graph versus legacy/projection policy. Replace indefinite age polling with geometry-driven safety invalidation and bounded post-settle improvement. |
| `Canvas.tsx` | Paints `arrowPath(geometry)` for shaft and selected halo; picking uses continuous `geometry` | Consume a separate optional visible path, including the arrowhead. Both paint and halo preserve transparent gaps; picking remains continuous. |
| `LocalGraph.tsx` | Calls the same router with a projected board | Pass an explicit derived-projection policy; never infer editable Graph physics from this navigation view. |

## Geometry contract

- Retain `VisibleArrow.geometry` as the complete logical shaft and arrowhead. An additional paint path may contain multiple shaft subpaths plus the intact arrowhead. Existing `hitArrow` continues consuming complete geometry and its current six-screen-pixel tolerance.
- Detect intersections on the final validated geometry after ports, lanes and corner smoothing. Conservative quadratic subdivision needs an explicit error bound; sparse sampling is insufficient for box clearance or a certified crossing angle.
- Use the acute tangent angle `acos(abs(dot(u,v))/(length(u)*length(v)))`, with numeric clamping. Shared endpoints, fan junctions, collinear overlap and true interior crossings are distinct cases.
- Gap identity and ownership derive from immutable edge identities and stable intersection association, never selection, hover or object iteration order. Deterministic tie handling must cover multiple intersections of the same pair.
- Gaps are missing SVG geometry, not background-colored strokes or jump-over bridges. Cut and merge arc-length intervals, preserve short shafts and arrowheads, cap shallow-Graph gap growth, and retain one compound path per edge where possible.
- New Tree route candidates must pass both full-scene box clearance and the Tree crossing-angle floor. Revalidate any repair against every affected shaft; a local fix cannot introduce a different shallow crossing unnoticed.
- Crossing repair must terminate deterministically and report unavailable geometry if its safe search is exhausted. Never keep a stale unsafe path to satisfy a frame budget. Preserve the selected edge's identity and existing unavailable-route affordance.
- Do not move nodes or mutate topology in routing. Graph shafts stay straight; their obstacle avoidance belongs to physics. Their boundary clipping and arrowhead are computed directly, with zero Tree-router calls.

## Ports, lanes and retained work

- Persist derived port side and slot identities only in runtime route memory. Insert new slots deterministically, preserve existing relative slot order across small movement and resize, and compress spacing or choose another valid side at high degree. No degree cap.
- Graph boundary attachment must remain a single straight segment. It cannot inherit Tree lane offsets, bends or retained Tree paths after a mode change.
- Tree lane offsets, corner rounding and tapers require full clearance validation. Reuse free slots before moving every existing route. Shrink offsets or reroute when a corridor narrows; a parallel offset is not automatically obstacle-safe.
- On moved/resized boxes, invalidate incident endpoints and routes intersecting swept old/new bounds. Reattach retained routes only after checking the current scene. Obstacle removal schedules bounded quality reconsideration after settling.
- Pan affects transforms/culling only. Zoom may alter CSS-sized stroke/head/pick envelopes and therefore clearance validation, but cannot wake physics. Level-of-detail simplification must not turn a detour into an obstructed chord.
- Preserve the existing more-than-128-blocker and enclosed-target fixes. Record mandatory safety repair time separately from optional quality work.

## Ownership and test gates

1. Routing worker owns shared geometry/routing, new `arrow-crossings.ts`, `editor/viewport.ts`, LocalGraph routing policy and focused geometry/routing/crossing tests. Coordinate any shared geometry helpers with physics; do not edit physics.
2. Renderer integration owner retains Canvas while gesture/runtime integration is active. Routing publishes the minimal paint-path/policy seam and hands the small Canvas patch to that owner. No concurrent Canvas edits.
3. Coordinator packages only reviewed snapshots and runs the relevant packaged arrow/LocalGraph flows after the seam lands.

| Case | Required proof |
| --- | --- |
| Mode routing | Tree may bend, Graph remains straight and calls Tree routing zero times; switches discard incompatible derived memory. |
| Threshold sweep | 29/30/31/90-degree input, moving nodes, reversed input order and selection changes; displayed Tree crossings are never below 30 degrees. |
| Gap picking | Gap centers remain selectable; transparent gaps survive colored selection halos and both color themes. |
| Obstacles | More than 128 relevant blockers, other-component/offscreen boxes, shrinking corridors, arrowhead and curve-envelope clearance. |
| Shared corridors | Stable slots/lanes under movement, resize and edge insertion, high-degree compression, no newly obstructed offsets. |
| Degenerate geometry | Shared endpoints, collinear overlap, tiny/zero-length candidates, multiple pair crossings, unavailable endpoints, no unbounded fragment counts. |
| Performance | Dirty fraction, segment count, safety repairs, quality searches, p95/p99 and worst stalls on the declared 40/300-node densities; no claim from a single microbenchmark. |

The user-facing interaction review and cold-layout performance gates remain separate. Passing routing geometry tests does not establish full renderer performance or release durability.
