# Crossing paint broad phase

## Evidence and scope

Packaged instrumentation at application revision `671954f` successfully collected 40/300-node sparse Tree and Graph traces, with no renderer errors or metric-ring overflow. The diagnostic run used a locked Mac and concurrent research, so it is not a timing acceptance result. Both Graph fixtures stopped publishing before the final observation; the Tree chains were still active and cannot be described as idle.

The crossing painter invokes its exact test for every arrow pair and reads the clock twice per pair when profiling. At 300 arrows that is 44,850 pair calls per update even when the cached conservative bounds are disjoint. Geometry itself already rejects disjoint bounds. Move that rejection ahead of pair testing with a balanced bounds index, following the existing rectangle-index pattern in the router. Query one owner at a time against the same conservative bounds, serialize its gaps and discard its intervals. Keep exact intersection, angle, gap, head and picking calculations unchanged. The index retains linear state; no quadratic candidate-pair array or all-owner interval collection is built. Dense true intersections still require their actual geometric work and output.

## Acceptance

- Preserve exact painted paths and deterministic owner order against the previous implementation for crossing clusters, quadratic curves, joint crossings, threshold angles, permutations and all four zoom scales.
- Disjoint horizontal and vertical sparse scenes skip all narrow-phase pair calls; adding distant arrows does not change local gaps.
- Dense overlapping bounds still undergo exact tests; no cap or omitted edge is introduced.
- Record actual candidate pairs rather than all possible pairs. Time broad-phase plus intersection/interval construction as crossing work and path serialization as fragment work, without per-pair clock reads.
- Run affected crossing/routing/detail unit tests and typecheck; compare generated scenes with the frozen previous implementation. Package the reviewed revision, exercise the existing managed crossing UI case and repeat diagnostic profiles. Independent review precedes accepting this integration milestone.
- Cold solver convergence and controlled performance acceptance remain separate.

## Verification before packaging

- All 40 affected crossing/routing/detail tests, typecheck and diff checks pass. Disjoint 300-shaft horizontal and vertical fixtures each make zero narrow-phase pair calls; distant arrows leave a curved double-crossing's paths unchanged across all four zoom scales.
- A seeded equivalence probe compares against archived application source `671954f`: 320 scene/zoom combinations, straight and quadratic shafts, dense clusters, distant groups, reversed input and large coordinates. Every path string and owner iteration order is identical. Evidence: session scratch `crossing-equivalence.mts` and `crossing-equivalence.json`.
- Independent review identified that the first streaming candidate retained all owners' gap intervals until serialization. The final per-owner bounds index removes that added dense-scene memory cost. Packaged checks and diagnostic measurements follow the final review.
- Final independent review approved the bounds-index implementation with no material findings. Additional 0/1/8/9/17/300-arrow identical-bound probes confirmed exact candidate counts, complete traversal and finite nonnegative timing. Packaging remains a separate check.

## Packaged acceptance

- Application source `586de26be353562d066e04f8d39154f0e0c3ab8b` passed clean typecheck/build and all 11 packaged routing, Local Graph and managed-layout cases, including gap selection, zoom tiers, held edits, persistence and mode controls.
- Signed variation: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-crossing.app`. ZIP integrity passed; SHA-256 `e614682b015c322344395d82a683b17c7441a28e7e4c48ff16cb806d0d60445f`.
- The isolated developer activation remains required. Cold convergence and full performance acceptance are not established by these UI checks.

## Packaged diagnostic comparison

Both binaries completed the four instrumentation checks with no renderer errors, no ring overflow, 1280 by 800 CSS pixels and DPR 2. Actual Electron tracing files and samples are retained in session scratch `packaged-profile/` and `packaged-profile-indexed/`; the latter's `comparison.json` records the calculation. These are single diagnostic runs during other solver research on a locked Mac, not controlled benchmark acceptance. Frame callbacks occurred near 60 Hz but do not measure CPU frame work.

| Sparse fixture | Candidate calls per update, old maximum → new maximum | Total preparation p95, old → new |
| --- | --- | --- |
| 40-node Tree chain | 741 → 0 | 1.3 → 0.9 ms |
| 40-node Graph ring | 780 → 0 | 0.8 → 0.4 ms |
| 300-node Tree chain | 44,551 → 0 | 11.3 → 4.6 ms |
| 300-node Graph ring | 44,850 → 0 | 9.7 → 1.7 ms |

The timing aggregation includes held/release samples only and cannot establish an uninstrumented speedup ratio: the former profiler read the clock per pair, while the new one reads it per owner. Work-count reduction and exact-path equivalence establish the intended change without relying on that timing comparison. No true intersections occur in these sparse fixtures; dense crossing behavior is covered by equivalence and boundary checks, not a dense performance claim.

Both Graph runs had zero layout work in the final half-second observation. Both Tree chains continued ticking, publishing and checkpointing beyond that observation, so the phase labelled `idle-after` in raw samples is not evidence of Tree sleep. The ongoing solver work must address that behavior and cold constraints before full acceptance.
