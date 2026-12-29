# Tree and Graph routing prototype

## Full-scene clearance and search completeness

- **Current clearance** checks the full supplied rectangle index for every candidate leg, quadratic chord envelope, and chevron arm. The 8/24/64/128 tiers limit which obstacles contribute waypoint candidates.
- **G06/A14 remain open.** A deterministic 300-object fixture has 170 direct blockers and an independently verified detour. The current search returns no path. Keeping the tall wall and reducing the overlapping low-wall chain from 169 to 120 members produces a verified route.
  - The low walls all intersect the direct shaft. The tall wall intersects it too, and its center is distant enough to rank beyond the largest waypoint tier. The 128 remote objects enlarge the scene without intersecting the witness.
  - The witness leaves the source to the upper right, crosses above the tall wall, then returns to the target from the left. No group membership or viewport filtering enters the test.
- **Moving blocker** crosses a retained rounded turn without moving either endpoint. The route fails independent verification and `retain` rejects it. `getArrowRoutes` repairs on that call, before the quality refresh age.
- **Narrow corridor** independently checks a 16-unit passage with 7.25 units of clearance on each side and a 1-unit arrowhead arm to isolate shaft capacity. Reducing the opening to 14 units invalidates retention and triggers a verified detour.
- **Overview head** at zoom 0.1 hits an unrelated box on one chevron arm of the straight candidate. The router finds a verified route with quadratic pieces.
- **Current UI** renders a status count for route failures and leaves the edge record intact. The Phase 1 fixture asserts the current missing geometry with a known feasible path. Exceptional display remains a product decision.

## Independent oracle

- **Straight segments and heads** intersect the padded rectangle using separate parametric slab clipping. Boundary contact fails clearance.
- **Quadratics** use recursive de Casteljau subdivision and the convex-hull bound. A curve is clear only when the bounding rectangle of every subdivided control triangle is outside the obstacle. A point on the curve inside the guard or an unresolved interval at depth 24 fails clearance.
  - Self-checks cover a tiny blocker at an intermediate parameter, exact tangency, head-only contact, and a box inside the initial control bounds that the curve misses.
  - The oracle checks every supplied nonincident object. Endpoint contacts are intentional. Attachment and re-entry rules for incident endpoints need their own assertions.
- **Stroke envelope** expands the obstacle by 4 units of clearance plus half the maximum selected stroke width, using round joins and caps. Square inflation gives a conservative bound for the round stroke. A rejection can represent conservative uncertainty. The tests use finite, well-scaled coordinates.

## Measured baseline

Apple M4 arm64, 16 GiB, macOS 27.3.1, Node 24.18.0, Vitest 4.1.12. Deterministic fixtures without random inputs. Zoom 1 for the measured routing calls. Ten warm-up calls followed by 50 timed calls per row. Values in milliseconds, nearest-rank percentiles. With 50 samples, p99 is the observed maximum.

| Workload | Scope | p50 | p95 | p99 |
| --- | --- | ---: | ---: | ---: |
| Direct edge | 2 objects, fresh router | 0.0005 | 0.0007 | 0.0009 |
| Typical direct chain | 40 variable rectangles / 39 edges | 0.064 | 0.161 | 0.297 |
| Target direct chain | 300 variable rectangles / 299 edges | 0.454 | 0.714 | 1.030 |
| Moving blocker | 4 objects, retained-route rejection and repair | 0.047 | 0.080 | 0.199 |
| Long exhausted search | 300 objects, 170 direct blockers, one edge | 42.388 | 47.480 | 49.104 |
| Independent long-path oracle | All 298 nonincident objects | 0.033 | 0.124 | 0.217 |

- Timing includes index creation where used. It excludes Electron, DOM, frame scheduling, DPR, drawing, and crossing work. The direct chains have no detours. The long adversary alone exceeds the proposed 4 ms routing slice and a 60 Hz frame interval.
- Reproduce focused tests and emit individual timing samples with the opt-in benchmark.

```bash
WHITEBOARD_ROUTING_TIMINGS=1 npx vitest run --disableConsoleIntercept tests/unit/layout-routing-prototype.test.ts tests/unit/arrow-routing.test.ts
```

## Production seams and next validation

| Seam | Minimal change and follow-up check |
| --- | --- |
| `arrow-routing.ts` | Keep the full-scene index and current chord/head validation. Treat tiers as an initial search order. After exhaustion, try newly implicated obstacles as waypoint sources, including those past 128. Keep a polyline fallback when rounded trims fail. Record active/discovered counts, retries, and safety-repair time to compare against the adversary. |
| Dense visibility search | Naively adding all obstacle corners increases the quadratic scan. First measure expanding search by the obstacles that reject promising legs or block viable endpoint approaches. Preserve the distinction between exhausted search and proof of infeasibility. |
| `viewport.ts` and editable Graph | Resolve routing policy before accessing the Tree router. Construct Graph geometry via straight clipping plus head with no `pieces`. Use a lazy Tree router factory and assert zero factory, retain, and search calls on Graph-only scenes and Graph edges in mixed scenes. Invalidate Tree route memory on mode or endpoint changes. |
| `Canvas.tsx` | Apply policy to rendering, arrow preview, and `getVisibleArrows` picking callers. Preview when mode is unresolved needs a deliberate policy. Keep an edge-to-route bounds index and recheck the enclosed routes on swept box movement or resize, plus every incident edge. The current cache rechecks all edges and periodically reruns search at age eight. Replace age refresh with dirty-event work and measured quality reconsideration after removal. |
| `LocalGraph.tsx`, `DraftOverlay.tsx`, `VersionPreview.tsx` | Local Graph lays out copied boxes then calls `getArrowRoutes` on that projection, so give it an explicit projection policy. Draft and history previews need policy from the corresponding state. |
| Stable ports and lanes | Store side and ordered slot identity per edge endpoint in derived memory. Recompute coordinates from the current box and preserve surviving order on resize and insertion. Keep lane reuse local to shared corridors with stable signed offsets. Validate all resulting taps, joins, curves and heads against the full scene after every geometry change. Tight clearance can require smaller offsets or another route. |
| Transparent crossing gaps | Extend `VisibleArrow` with visible shaft fragments while retaining the final continuous geometry for `hitArrow` and marquee. Use a segment bounds index and deterministic edge-ID gap ownership. Measure base-route tangents, classify shared endpoints and overlap separately, and verify deformation has zero amplitude at 30° and above. Confirm click selection at the gap center. |

G07, stable port/lane motion, and zero Tree router calls for Graph remain integration checks. This spike adds fixtures and measurement only.
