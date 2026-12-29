# Phase 1 local yielding and drop reflow

## Trial interaction policy

- **During a drag** — An explicit gesture captures the measured centers and order at drag start. A stationary selection preserves exact pose and order without waking the solver. Directly held nodes use exact pins. Tree descendants follow outgoing Tree edges through the same solver, once per physical rectangle. Other movable nodes get a damped positional spring toward their drag-start centers. A long Tree excursion applies one gain to every edge and child-span force within the affected component. The gain depends on the greatest held displacement beyond the trial's 400-unit horizontal or 200-unit vertical scale. All parent forces remain linear with equal weights, and every edge has equal and opposite reactions. Graph edge strains soften individually at long distances.
- **Drag scope** — The first changed pin activates the held boxes' edge-connected components. Nearby repulsion, collisions and Graph shaft intersections can activate additional components as the drag and its release settle. A contacted component reacts to force changes from its starting pose, preserving pre-existing strain. Distant authored root order alone does not wake a separate component. Unreached components keep their exact positions through the drag and after reopening.
- **Box contact** — When the minimum-depth correction repeatedly pushes a nearby node away from its starting point, the solver tests the perpendicular sides of the pin for legal clearance. It retains an available side during that encounter. Same-side clearance, the opposite side, and the ordinary contact solve remain available as the geometry changes. Pins stay exact and geometry takes priority over order or position resistance.
- **Order intent** — Compare only the held block with drag-start sibling centers, using eight world units of hysteresis. Crossing a threshold can change the list. Returning to the starting side restores that relationship's original intent, even when the initial geometry and authored order disagreed. Preserve untouched relative order. The shared child updates each affected parent list once for the same sample. During hold, order pressure and hierarchy projection yield across the boundary between the carried branch and surrounding nodes. On release, the usual priorities resume, with reciprocal perpendicular steering near blocked sibling pairs in changed or carried branches.
- **On ordinary release** — The dropped node gets a temporary spring toward its release center. Other uncarried nodes get weaker springs toward their measured starting poses, weakest near the vacated area. The ordinary springs and collisions can move all free nodes, including the dropped node. The speed-based quiet test ends settling and discards the gesture state. Later drags capture the latest poses.
- **After a far Graph drop** — Measure the released node's center outside the starting footprint of the Graph. Blend between local reflow and return over a band from 1.5 to 4 typical edge lengths outside that footprint, using the box diagonal plus the standard Graph edge gap as the length unit. Across that band, weaken drop retention, soften extended edge forces, and increase the neighbors' temporary resistance to displacement. At the far end, the ordinary reciprocal Graph edges pull the released node back toward the other nodes. Fully selected Graph components can still translate together. Tree release keeps the ordinary reflow policy.
- **Typing, resize, and later edits** — Feed measured sizes through `pin(id, topLeft, size)` before replacing the old measured size, then call `release()` when the edit ends. The first input captures the forces and poses of the current layout once for the edit. The solver responds to changes in the forces, so an existing stretched edge no longer pulls a settled drop back during a later measurement update. Order and hierarchy projections only correct additional violation beyond the starting pose.
- **Scoped contacts** — An edited box can activate a Graph shaft when a spatial intersection exists, even when the Graph edge belongs to another component. An activated Graph can react to further obstacles along the resulting motion. Reciprocal shaft forces act on both free endpoints and the obstacle. Internal forces in the contacted Graph also use the captured geometry, so a previously stretched Graph does not collapse merely because the shaft reacts. Distant components with pre-existing obstructions stay asleep.
- **Restore and measure** — Construct the solver from accepted top-left positions to restore exactly asleep. Use `registerSizes(sizes)` for passive measurement. For an authored geometry edit, call `wakeForEdit(ids)` before registering the changed sizes, or use the measured-size pin path to keep an edited box pinned. The edit snapshots expire at sleep and can be reconstructed after reopen from the current physical pose and relationships.
- **Topology or mode edit** — Call `captureTopologyEdit(ids)` on the old solver with the changed IDs, including affected relationship endpoints. Pass its ID-keyed snapshot as the fourth constructor argument on the new solver. The snapshot owns its values. The replacement copies relationship forces for surviving IDs and uses zero prior force for added IDs. Retain a captured unilateral order force only if the same directed pair in the same list remains accepted. Removed or reversed order forces would otherwise keep pushing after the new gap is satisfied. After a split, the force left by a removed bridge can translate an entire new component indefinitely. Subtract the mean remapped force from the surviving IDs in each new component so their baseline sums to zero. Accepted order pairs count as relationships for this calculation. Affected old and new components activate at the supplied positions and unrelated components retain their exact poses. General `wake()` with no interaction context remains an unrestricted diagnostic.

Drag-start sibling centers are the confirmed order reference. The fixed gain values and distance ramp remain prototype choices for release review.

## Recorded interactions

All nine final replays reach sleeping state with zero padded overlap, fallback placements, order conflicts, and hierarchy conflicts at the last tick. Every observed frame has exact pins and zero padded overlap. Repeating the export produces identical JSON. Distances below use world units. Displacement is the farthest point from the starting center during hold. Path is the sum of accepted frame-to-frame distances during hold. The maxima exclude held objects and carried descendants, and may correspond to different objects.

| Replay | Max uncarried displacement / path, baseline → trial | Drop drift | Release to sleep |
| --- | ---: | ---: | ---: |
| Shared child dragged past siblings | 205 / 245 → 48 / 120 | 13.7 | 1,033 ms |
| Tree loop returning to start | 288 / 710 → 50 / 159 | 0.9 | 767 ms |
| Tree excursion 2,066 units away and back | 1,178 / 2,476 → 45 / 225 | 0.9 | 792 ms |
| Leaf dropped 310 units from its source | 270 / 270 → 37 / 97 | 7.9 | 1,092 ms |
| Parent dragged across another branch and a nearby group | 253 / 299 → 50 / 67 | 27.9 | 1,042 ms |
| Graph loop returning to start | 200 / 570 → 38 / 167 | 0.3 | 683 ms |
| Graph excursion 2,062 units away and back | 1,704 / 2,772 → 44 / 90 | 0.3 | 725 ms |
| Graph local drop 78 units away | 40 / 41 → 10 / 10 | 2.8 | 675 ms |
| Graph far drop 2,062 units away | 44 / 48 in the hold for both release policies | 2,054 toward the Graph | 1,417 ms |

- **Shared reorder** — `p` changes from `[a,s,b,d]` to `[a,b,d,s]`, and `q` changes from `[s,b,c]` to `[b,c,s]`. Edge identities, directions and box IDs remain identical. With parents held at -500, -450 and 2,000, the child settles at their mean of 350 through the long-excursion gain. The prior individually softened Tree forces settled the same held arrangement near -255. Another component retains exactly the same early motion with or without that excursion.
- **Vacated area** — Nearest other center at the source moves from 86.4 to 71.5 after shared-child release, and from 87.5 to 68.6 after the distant leaf release. The baseline distant drop fills the gap partly by pulling the dropped leaf 211 units back. The trial retains the leaf near the drop and moves other boxes into part of the vacated area. After the parent takes its whole branch, the distance instead increases from 163.2 to 210.3. That case still leaves the former branch area open.
- **Carried and nearby branches** — In the parent replay, descendants advance 121–187 units horizontally by rest. The other same-component branch's nodes `right` and `c` displace 45 and 79 units by rest. Separate group `n` and `m` displace 9 and 17. The Tree loop returns both nodes of that separate group to their starting positions within numeric precision.
- **Far Graph return** — The returning node stops 9.0 units from its starting location, and its three neighbors move at most 43.9 units during release and finish within 1.3 units of where they started. Under the earlier release policy, those three neighbors traveled as far as 710–1,097 units from their initial positions. In the local Graph drop, the nearest neighbor moves 35.7 units closer to the vacated source after release.
- **Visible step size** — The largest one-tick uncarried motion in the small trials is 37.2 units. A tight side contact can still be visible as a jump. The first positional-spring experiment without stable side selection let a neighbor travel 537 units in the distant leaf replay.
- **Reopen and later resize** — The original solver moved a previously dropped Tree leaf 199.7 units when a separate group's node changed width by one unit. Waking only the edited component fixed that case but still moved the leaf 199.2 units when a node in its own component resized. The current-pose edit context leaves the separate component identical and reduces same-component drift to 0.09 units. Both checks pass after a fresh reopen as well.
- **Edited shaft obstruction** — Growing a box from 20 to 80 units tall at the same anchor enters a nearby Graph shaft. The previous scope produced zero reactions. Both endpoints now yield off the obstacle by the same amount and keep their horizontal separation. At rest the shaft clears the box, and a distant obstructed Graph retains its exact poses.

```bash
node --import tsx tests/fixtures/layout/measure.ts --interaction
node --import tsx tests/fixtures/layout/measure.ts --interaction --baseline
node --import tsx tests/fixtures/layout/measure.ts --interaction --scene=shared-child
```

The interaction export is an array of recordings. Each recording contains the initial boxes and edges, every captured pose, the release tick, order lists, accepted and omitted constraints, and diagnostics for the existing review generator. Relationship lines in the review are guides. Full Tree route validation still forbids angles below 30°.

## Cold and rested workloads

The cold fixtures start from the existing synthetic grids. Rested fixtures start as an equilibrium vertical chain or cyclic Graph ring. Waking the untouched rested pose sleeps with zero meaningful motion. Each trial measures physics ticks from 24 drag samples with a 92 × −46 unit net pointer move. Times exclude packaging, rendering, routing, persistence, and the pin API itself. One warm-up precedes two measured trials. The timing windows cover 120 ticks for 40 nodes and 48 ticks for 300 nodes. The separate sleep probe uses up to six seconds after release.

| Workload | p95 tick | Fallback placements | Ticks with residual overlap | Release to sleep |
| --- | ---: | ---: | ---: | ---: |
| 40 Tree, 39 edges, cold | 1.17 ms | 0 | 0 | >6 s |
| 40 Tree, 39 edges, rested | 0.21 ms | 0 | 0 | 633 ms |
| 40 Graph, 120 edges, cold | 1.65 ms | 0 | 0 | 783 ms |
| 40 Graph, 40 edges, rested | 0.08 ms | 0 | 0 | 833 ms |
| 300 Tree, 299 edges, cold | 31.91 ms | 1,120 | 38 | Outside probe |
| 300 Tree, 299 edges, rested | 0.43 ms | 0 | 0 | 633 ms |
| 300 Graph, 450 edges, cold | 16.06 ms | 14 | 1 | Outside probe |
| 300 Graph, 300 edges, rested | 1.02 ms | 0 | 0 | 792 ms |

- **Broad phase** — Sorting the contact sweep by the long axis of tall scenes reduced an earlier 300-node rested Tree sample from 14.33 ms p95 with horizontal scanning to 0.90 ms. Cold simultaneous contacts remain much more expensive. The earlier cold baseline had 1,591 Tree and 1,034 Graph fallbacks, with overlap in 42 and 43 ticks. The trial still exceeds the 4 ms solver budget in both cold 300-node cases. Peak cold Tree penetration was 0.342 units.
- **Ordinary releases** — All twelve small settled-scene samples sleep in 542–967 ms, with p95 of 967 ms and no overlaps or fallback. The previous iteration's p95 was 575 ms with the original layout forces alone. The 600 ms trial target remains open. The cold 40-node Tree still moves after six seconds and reports one order and sixteen hierarchy conflicts. Sleep uses the existing measured-motion criterion in both cases.

```bash
node --import tsx tests/fixtures/layout/measure.ts --ordinary
node --import tsx tests/fixtures/layout/measure.ts --interaction-workloads
node --import tsx tests/fixtures/layout/measure.ts --interaction-workloads --baseline
```

## Solver performance follow-up

- **Held contacts** — Advance the selected perpendicular yield by up to 20 world units per tick. When the side cannot yet clear the pin, resolve the original normal contact after advancing. Validate clearance from other boxes at both the intermediate and final side positions. The exact pin, full contact solve and drag-start order rules remain in effect.
- **Release response** — Use a 1.4× physical response and baseline damping of 15, compared with 21 before the change. Apply that response to every release so a distant far-Graph return leaves the trajectory of a disconnected Tree unchanged. The far Graph keeps its return spring policy and added return damping. The fixed 120 Hz tick, stable step-size bound, spring strengths and 36-tick quiet test remain in effect.
- **Contact scans** — Reuse the sweep order between contact projections, examine fallback placements only for boxes that still overlap at the padded clearance, and skip Graph shaft candidates whose right edges are all left of the expanded shaft bounds. The reciprocal correction schedule remains local to each contact. A distant group of overlapping boxes has no effect on the tested isolated contact-chain trajectories.

The comparison used the same fixtures and the solver at `eb6f6aa` as the control. Four sequential runs followed control, candidate, candidate, control. Each workload used one warm-up and two measured trials, with up to 120 ticks each for 40 nodes and 48 ticks each for 300 nodes. The cold 300-node rows each have 96 samples per run. Apple M4 arm64, 16 GiB, macOS 27.3.1, Node 24.18.0. macOS background activity continued during the project-quiet runs. Control run 1 had a 529 ms cold Tree outlier. Control run 2 and the earlier control pair had cold Tree p99 values of 32–35 ms. Times cover the solver tick only.

| Cold workload | Control run 1 / run 2 p95, p99 (ms) | Candidate run 1 / run 2 p95, p99 (ms) | Fallback placements | Ticks with padded overlap | Peak padded penetration |
| --- | --- | --- | --- | --- | --- |
| 300 Tree, 299 edges | 47.02, 528.98 / 31.56, 32.26 | 21.92, 22.04 / 21.67, 22.13 | 1,120 → 1,066 | 38 → 38 | 0.342 → 1.301 |
| 300 Graph, 450 edges | 17.19, 19.22 / 15.79, 17.96 | 12.64, 15.51 / 12.25, 15.20 | 14 → 32 | 1 → 2 | 0.000181 → 0.148 |

- **Release latency** — The 12 ordinary settled-scene releases took 492–600 ms, with p95 of 600 ms compared with 967 ms in the control. The cold 40-node Tree slept 692 ms after release and the cold 40-node Graph slept after 717 ms. The cold Tree finished with one order conflict and 17 hierarchy conflicts, compared with one and 16 after 6 seconds in the control.
- **Visible motion** — The largest single-tick movement of an unheld, uncarried box across the nine small replays fell from 37.23 to 26.27 world units. All nine replays kept zero padded overlap and fallback placements, and the pins were exact. The far Graph return took 883 ms from release to sleep compared with 1,417 ms.
- **Cold clearance and hierarchy** — Independent rectangle-pair checks found zero actual overlap in both 300-node runs. The table reports compression of the 4-unit padding. The 40-node Tree hierarchy remains a solver convergence issue. A feasible arrangement measured 1,208 × 2,120.5 units with zero order, hierarchy and padding violations. Increasing the order and hierarchy projection cap from 0.5 to between 1 and 8 units retained conflicts and prevented sleep within six seconds in the comparison trials.
- **Open gates** — Both cold 300-node workloads exceed the 4 ms solver target. Padded clearance regressed, the cold 40-node Tree retains conflicts while asleep, and the single-tick motion reduction still needs visual review. These measurements exclude renderer, routing, persistence and IPC costs.
