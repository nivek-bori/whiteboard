# Tree and Graph routing prototype

## Full-scene clearance and search completeness

- **Full-scene clearance** checks the supplied rectangle index for every candidate leg, quadratic chord envelope, and chevron arm.
- **Waypoint discovery** starts from the blockers on the direct shaft or head. Failed visibility checks add the boxes they encounter. The search uses limits of 8, 24, 64, and 128 before doubling as needed up to the discovered count. When more than 128 blockers are known, the search prioritizes the boxes defining their left, top, right, and bottom extents alongside nearby candidates.
- **300-object adversary** has 170 direct blockers. The old center-distance order placed the tall wall beyond the 128-source limit. The first search tier now uses eight sources and 48 vertices, including the tall wall. It finds the route without retries. The independent oracle verifies its shaft and both arms, and verifies the geometry again after retention.
  - The 128 remote boxes enlarge the scene without intersecting the independent witness. The witness crosses above the tall wall and approaches the target from the left. The test includes all boxes regardless of group or viewport.
  - **G06/A14 scope** covers this fixture's clearance. Search exhaustion still expresses uncertainty about feasibility because the waypoint set and valid attachment paths are discretized.
- **Enclosed target** adds four bars around the destination of the 300-object fixture. No single bar covers the endpoint. Each searched tier found zero valid target attachments, so the router skipped visibility relaxation while preserving blocker discovery and expansion. The route correctly remains unavailable.
- **Moving blocker** crosses a retained rounded turn without moving either endpoint. The route fails independent verification and `retain` rejects it. `getArrowRoutes` repairs on that call, before the quality refresh age.
- **Narrow corridor** independently checks a 16-unit passage with 7.25 units of clearance on each side and a 1-unit arrowhead arm to isolate shaft capacity. Reducing the opening to 14 units invalidates retention and triggers a verified detour.
- **Overview head** at zoom 0.1 hits an unrelated box on one chevron arm of the straight candidate. The router finds a verified route with quadratic pieces.
- **Current UI** renders a status count for route failures and leaves the edge record intact. Exceptional display remains a product decision.

## Independent oracle

- **Straight segments and heads** intersect the padded rectangle using separate parametric slab clipping. Boundary contact fails clearance.
- **Quadratics** use recursive de Casteljau subdivision and the convex-hull bound. A curve is clear only when the bounding rectangle of every subdivided control triangle is outside the obstacle. A point on the curve inside the guard or an unresolved interval at depth 24 fails clearance.
  - Self-checks cover a tiny blocker at an intermediate parameter, exact tangency, head-only contact, and a box inside the initial control bounds that the curve misses.
  - The oracle checks every supplied nonincident object. Endpoint contacts are intentional. Attachment and re-entry rules for incident endpoints need their own assertions.
- **Stroke envelope** expands the obstacle by 4 units of clearance plus half the maximum selected stroke width, using round joins and caps. Square inflation gives a conservative bound for the round stroke. A rejection can represent conservative uncertainty. The tests use finite, well-scaled coordinates.

## Measured routing

Apple M4 arm64, 16 GiB, macOS 27.3.1, Node 24.18.0, Vitest 4.1.12. Deterministic fixtures without random inputs. Zoom 1 for the measured routing calls. Ten warm-up calls followed by 50 timed calls per row. Values in milliseconds, nearest-rank percentiles. With 50 samples, p99 is the observed maximum.

| Workload | Scope | p50 | p95 | p99 |
| --- | --- | ---: | ---: | ---: |
| Direct edge | 2 objects, fresh router | 0.0005 | 0.0006 | 0.0009 |
| Typical direct chain | 40 variable rectangles / 39 edges | 0.075 | 0.197 | 0.252 |
| Target direct chain | 300 variable rectangles / 299 edges | 0.469 | 0.872 | 1.304 |
| Moving blocker | 4 objects, retained-route rejection and repair | 0.038 | 0.083 | 0.205 |
| Long exhausted search, baseline | 300 objects, 170 direct blockers, one edge | 42.388 | 47.480 | 49.104 |
| Long verified route, expanded search | Same 300-object fixture | 0.845 | 1.071 | 1.110 |
| Enclosed target | 300 objects, one edge, no valid attachment | 13.522 | 14.882 | 15.398 |
| Independent long-path oracle | All 298 nonincident objects | 0.031 | 0.136 | 0.159 |

- Timing includes index creation where used. It excludes Electron, DOM, frame scheduling, DPR, drawing, and crossing work. The direct chains have no detours. The 300-object result measures one dirty edge, with the initial search tier sufficient. The enclosed-target search alone exceeds the proposed 4 ms routing budget even with attachment pruning. Larger failed tiers with valid attachment candidates can still incur quadratic visibility work.
- Reproduce focused tests and emit individual timing samples with the opt-in benchmark.

```bash
WHITEBOARD_ROUTING_TIMINGS=1 npx vitest run --disableConsoleIntercept tests/unit/layout-routing-prototype.test.ts tests/unit/arrow-routing.test.ts
```

## Packaged routing and Local Graph checks

- **Comparison** used isolated profiles and background Electron windows on the pre-fix baseline `45b784c` and routing iteration `376e20e`. The original six tests produced three failures on each build. The corrected tests passed all six against both packages.
- **Free arrow preview** now samples the clear gap between the blocker and the target. At the observed 299% fit, the original 20-screen-pixel offset put the cursor 6.69 world units from the target, inside its 7.25-unit clearance guard. The test still validates shaft clearance, matching bound preview and final paths, bent-shaft picking, and overview clearance.
- **Contextual Local Graph** now selects an object in the board before clicking blank canvas. Placing the graph pane focuses it, keeps its copied selection, and clears the board pane's selection without changing the graph. The test now exercises a real board-selection change before checking the graph's empty state.
- **Graph navigation** now begins the precise-scroll step at scroll top after checking zoom anchoring. The old baseline reached the bottom before the scroll check. The routing iteration reached the final selection check, where the original expectation used the board pane's selection. The corrected test verifies that graph navigation preserves the selected graph node across wheel zoom, precise scrolling, and middle pan.

## Production seams and next validation

| Seam | Minimal change and follow-up check |
| --- | --- |
| `arrow-routing.ts` | Keep the full-scene index and chord/head validation. Measure active/discovered counts, retries, and safety-repair time across multi-edge dirty workloads. Evaluate a validated polyline fallback if tight corridors exhaust rounded trims. |
| Dense visibility search | Profile expanded tiers on scenes that require several retries or have inaccessible endpoint approaches. Measure dense visibility scans and repeated geometry checks before changing the search algorithm. |
| `viewport.ts` and editable Graph | Resolve routing policy before accessing the Tree router. Construct Graph geometry via straight clipping plus head with no `pieces`. Use a lazy Tree router factory and assert zero factory, retain, and search calls on Graph-only scenes and Graph edges in mixed scenes. Invalidate Tree route memory on mode or endpoint changes. |
| `Canvas.tsx` | Apply policy to rendering, arrow preview, and `getVisibleArrows` picking callers. Preview when mode is unresolved needs a deliberate policy. Keep an edge-to-route bounds index and recheck the enclosed routes on swept box movement or resize, plus every incident edge. The current cache rechecks all edges and periodically reruns search at age eight. Replace age refresh with dirty-event work and measured quality reconsideration after removal. |
| `LocalGraph.tsx`, `DraftOverlay.tsx`, `VersionPreview.tsx` | Local Graph lays out copied boxes then calls `getArrowRoutes` on that projection, so give it an explicit projection policy. Draft and history previews need policy from the corresponding state. |
| Stable ports and lanes | Store side and ordered slot identity per edge endpoint in derived memory. Recompute coordinates from the current box and preserve surviving order on resize and insertion. Keep lane reuse local to shared corridors with stable signed offsets. Validate all resulting taps, joins, curves and heads against the full scene after every geometry change. Tight clearance can require smaller offsets or another route. |
| Transparent crossing gaps | Extend `VisibleArrow` with visible shaft fragments while retaining the final continuous geometry for `hitArrow` and marquee. Use a segment bounds index and deterministic edge-ID gap ownership. Measure crossing tangents, classify shared endpoints and overlap separately, and validate the 30° minimum on Tree routes with Graph exempt. Confirm click selection at the gap center. |

G07, stable port/lane motion, and zero Tree router calls for Graph remain integration checks.
