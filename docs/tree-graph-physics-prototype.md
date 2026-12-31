# Tree and Graph physics prototype

The pure solver accepts measured finite positive rectangles, unique IDs, valid endpoints, and legal top-left anchors. The constructor restores the supplied pose exactly, asleep. No renderer, board schema, persistence, route selection, viewport, or frame scheduler calls the solver.

## Local yielding trial plan

- Replay the asymmetric shared-child reorder, a full loop returning to its start, a drop in distant free space, and a parent drag across a nearby independent group. Compare drag displacements and traveled paths separately from release movement.
- Trial gesture-local position resistance with exact pointer pins, ordinary reciprocal edge forces, and freely simulated Tree descendants. Compare drag intent against one reference snapshot so physics movement alone cannot author order. Measure whether the release settles around the drop and reduces the vacancy left at the source.
- Verify exact pins, clearance, immutable endpoints, single shared children, equal shared-edge coefficients, repeated resizing, and zero ticks after sleep. Compare cold and rested 40- and 300-node scenes with physics-only timings. Keep the existing timing, collision and settling gates visible.
- Export deterministic before, held, and release poses with parent lists and diagnostics. Treat the interaction policy as a Phase 1 trial pending user review.

See the [local yielding trial and measurements](tree-graph-local-yielding.md). The tables below describe the earlier audited velocity iteration for comparison.

## Contact and sleep iteration

- **Contact** — Six exact reciprocal sweeps can leave a chain of contacts slightly penetrated. In the baseline, the subsequent single-box search sometimes resolved that residue by moving a box approximately 129 units in one tick. The solver now allows up to 24 sweeps, continuing after the sixth with an extra separation of half the remaining penetration, capped at 0.5 units per contact. Both free endpoints share each correction equally. Pins absorb their reactions and retain their exact positions. Local fallback remains bounded to 128 units and checks all boxes within the maximum candidate reach.
- **Response** — A common 2.5× response rate speeds up integration across the original force and damping terms. The frequency estimate includes the same scale and increases the number of fixed substeps as needed. Relative force weights remain equal across shared parents. The isolated 40-unit parent step overshoots by 0.087 units (0.22%) and sleeps after 675 ms.
- **Velocity** — Contact preparation clears the initial pose and external pin or resize edits before dynamic integration. The next substep uses velocity from the accepted dynamic displacement after all priority corrections. A body relocated by local fallback keeps zero velocity for that substep. This avoids carrying approach velocity that the geometry canceled, and keeps a 52-unit resize clearance displacement out of the release velocity.
- **Idle** — Sleep requires 36 consecutive 120 Hz ticks in which every accepted substep moves below 0.5 units/s. This bounds cumulative movement per tick below 0.0042 units. Each substep measures its own movement after all priority corrections, so opposite motion across substeps cannot mask itself. Infeasible movable contact must be stationary to numerical precision. Velocities reset at sleep.
- **Cost** — Straight shafts reject obstacles outside their padded bounds before computing witnesses. Preference checks use scalar penetration instead of cloning bodies. Fallback tests successively closer candidates against the bounded local neighborhood.

## Asymmetric shared-child replay · G02

| Check | Baseline | Current |
| --- | --- | --- |
| Scene | 7 rectangles and 8 Tree edges | Same fixture, including both shared descendants |
| Drag | 24 ticks from top-left `(139, 152)` to `(370, 145)` | Same samples |
| Maximum pin error | 0 | 0 |
| Parent `p` list | `[a,s,b,d]` → `[a,b,d,s]` | `[a,s,b,d]` throughout |
| Parent `q` list | `[s,b,c]` → `[b,s,c]` | `[s,b,c]` throughout |
| Sleep after release | 188 ticks / 1,567 ms | 104 ticks / 867 ms |
| Local fallback placements | 2 | 0 |
| Residual overlap / order / hierarchy conflicts | 0 / 0 / 0 | 0 / 1 / 0 |

The provisional reorder policy compares the held center with moving sibling centers. With continuous reciprocal clearance, `b` is pushed ahead of the pin and the pointer never crosses its moving center. The previous fallback let `b` change sides in the baseline. The remaining order conflict is `b` before `d` in `p`'s accepted list. The comparison reference for deliberate reordering remains under review. The separate contradictory-list case retains local intentions, prioritizes pairs involving the dragged child, and omits pairs that would close the accepted order cycle.

Run `node --import tsx tests/fixtures/layout/measure.ts --replay` to record every held frame, every fourth release frame, and the sleep frame. Output includes exact pins, local lists, accepted and omitted pairs, and the residual counters.

## Ordinary release from feasible poses

The small Tree sibling scene and Graph triangle start from solver-generated equilibria with zero overlap, order, or hierarchy conflicts. Each pose is installed asleep before six separate 24-tick drags with offsets from 6 to 27 world units. All 12 releases slept with zero fallback placements and no residual conflicts. The combined sample p95 was 575 ms, with individual releases ranging from 467 to 575 ms. The small-scene sample does not establish the board-scale 600 ms trial target.

Run `node --import tsx tests/fixtures/layout/measure.ts --ordinary`.

## Adverse cold-grid loads

Apple M4 arm64, macOS 27.3.1, Node 24.18.0 with TSX. The 40-node grid loads contain variable-size geometric rectangles. The branching Tree has one wide root and long paths. The shared DAGs and cyclic Graphs use denser chain and short-offset links. One 60-tick warm-up precedes three 120-tick timing runs per load, each with a 24-tick drag followed by release. Timings cover physics only.

| 40-node workload | Baseline p95 tick (ms) | Current p95 / p99 / max tick (ms) | Baseline → current fallback placements |
| --- | ---: | ---: | ---: |
| Branching Tree · 39 edges | 1.28 | 0.97 / 1.04 / 1.20 | 767 → 0 |
| Shared DAG · 60 edges | 2.78 | 0.70 / 0.78 / 0.83 | 999 → 0 |
| Shared DAG · 120 edges | 2.59 | 1.50 / 1.60 / 1.70 | 957 → 0 |
| Cyclic Graph · 40 edges | 2.01 | 0.46 / 0.54 / 0.66 | 572 → 0 |
| Cyclic Graph · 120 edges | 3.17 | 1.12 / 1.22 / 1.74 | 817 → 0 |

The fallback counters cover the first 120-tick run. All five loads also had zero residual padded penetration and zero fallbacks in separate settling traces. The 120-edge Graph slept 3.65 seconds after release. With the previous velocity update it was still active after six seconds, when its most active body traveled 7.67 units per second and displaced 0.042 units. The remaining four were active after six seconds. The table reports the maximum accepted movement of any single substep in the final second and the travel and net displacement of the body with the longest traveled path in that window.

| Workload | Maximum substep (units) | Longest traveled path / net displacement (units) |
| --- | ---: | ---: |
| Branching Tree · 39 edges | 0.042 | 16.120 / 16.117 |
| Shared DAG · 60 edges | 1.900 | 87.396 / 87.236 |
| Shared DAG · 120 edges | 0.194 | 34.207 / 9.432 |
| Cyclic Graph · 40 edges | 0.029 | 5.546 / 5.534 |

The branching Tree, 60-edge DAG, and sparse Graph show directed drift. The dense Tree combines drift and repeated motion. Slow long-path relaxation and normal switching need distinct convergence trials.

Run `node --import tsx tests/fixtures/layout/measure.ts --only=40`.

### 300-node stress sample

Two 48-tick cold-grid trials per row, with 24 drag ticks and 24 release ticks. These figures cover a shorter window than the 40-node timing protocol. The timestamp is taken around physics only.

| Workload | p95 / p99 / max tick (ms) | Fallback placements per 48 ticks | Ticks with residual penetration | Peak penetration (units) |
| --- | ---: | ---: | ---: | ---: |
| Chain Tree · 299 edges | 30.86 / 33.81 / 33.81 | 1,591 | 42 | 0.267 |
| Cyclic Graph · 450 edges | 25.05 / 26.03 / 26.03 | 1,034 | 43 | 1.387 |

A shorter bounded fallback search reduces allocation cost, but dense simultaneous contacts still saturate the sweep budget and trigger frequent relocation. The connected cold loads remain above the 4 ms trial physics budget. Mixed-board performance, interacting-island sleep, and large-scene ordinary release are open. The next contact comparison should test a bounded island-local chain solve against the current sweeps, retaining exact pins, reciprocal motion, and independent clearance checks.

## Gate status

| Gate | Evidence and remaining limit |
| --- | --- |
| G03 · Box clearance | The shared replay, resized anchor, and cold 40-node fixtures show clearance. Stationary pinned conflicts and bounded local search failures are explicit. Adverse 300-node loads still retain overlaps and frequent fallbacks. Swept candidate discovery and stable near-tie normals remain open. |
| G04 · Straight shaft contact | Midshaft, endpoint, embedded, centered, zero-length, and pinned-endpoint checks remain finite. An interior hit loads both free endpoints with equal opposing total reaction against the obstacle. Persistent obstruction and normal switching need more evidence. |
| G05 · Idle and stability | Exact restoration starts asleep. Deterministic replay, constrained large-drag sleep, stationary infeasibility, and small feasible releases pass. Cold-grid convergence and board-scale idle scheduling remain open. |
| G07 · Crossing rule | Tree routes must avoid crossings below 30°. Graph keeps straight arrows and permits shallower crossings. |
| G12 · Performance | All five active 40-node p95s are below 4 ms. The 300-node stress sample exceeds that budget before rendering, routing, IPC, persistence, or display scheduling. |
