# Whole-Tree root response

## Problem and proposed scope

Moving a root in an otherwise rested Tree excites slow collective force modes. The old solver leaves the 40-node chain 14.25 world units short of its force equilibrium after 20 seconds; the 300-node chain can sleep while its tip has not moved. This is unfinished layout, not numerical noise. Raising the quiet threshold would conceal it.

For a changed gesture whose entire affected component is carried and pure Tree, use the original force and stiffness terms to normalize response modes. Keep partial-subtree, ordinary/Graph mixed selections, contacted secondary components and active lower-priority constraint violations on their existing path. Do not assign positions from parent displacement or add a subtree translation pass.

The stiffness-normalized response changes inertial dynamics, not original spring coefficients or stationary force balance. It solves H u = F on the admissible touching-contact tangent space and uses a damped response with frequency 12. The backward-Euler interpretation is exact for the included linear-force region; nearby repulsion and order-bypass terms remain nonlinear. Contact appearance/disappearance therefore needs measured transition checks, not a blanket stability claim.

## Implementation boundary

1. Share the original Tree edge/span/order stiffness constants and extreme-child selection between force evaluation and response assembly to avoid coefficient drift.
2. Contract equal normal increments for touching contacts; pins have zero normal increment. Reject contacts to unpinned bodies outside the represented solve. Check reconstructed reactions for tension and fall back before changing positions on an unsupported or failed solve.
3. Use a sparse LDL factor cached by the actual assembled numeric matrix. Changing forces alone reuses the factor; changed pin/order/scale/extreme-child/contact matrix terms rebuild it. Test the result against the original projected force before integration; reject nonfinite values and nonpositive pivots. Cache state is derived, never persisted.
4. Keep the hard contact resolver, exact pins, saved poses, quiet thresholds, topology, drag-start sibling ordering and partial-drag locality unchanged. Cold dense constraint repair remains separate and excluded from this patch.

## Acceptance

- Quick root release on 2/10/40/300-node chains reaches the original force equilibrium within 0.1 world units and sleeps within 72 ticks (600 ms), with no overshoot beyond the existing small-bounce tolerance, overlap or fallback.
- Rooted branched/shared DAGs preserve their equilibria; shared nodes remain one unknown. Partial-subtree and existing nine interaction replay results remain unchanged.
- Mixed-primary Tree plus ordinary/Graph cases retain original behavior. Preserve the independently reproduced three-box mixed selection as a regression (70-tick original sleep, versus the rejected prototype still moving after 1000).
- Independent dense elimination agrees with generated contracted sparse solves; repeated force changes reuse factors and matrix changes invalidate them. Empty, grounded, singular and nonfinite cases remain safe.
- Repeated drag/release, size/order changes, eligibility switching and contacts appearing/disappearing with nonzero velocity are required before integration acceptance.
- Run affected solver/runtime checks and typecheck, then clean packaging, actual-DOM root drag, immediate persistence/reopen, and the affected packaged interaction suite. Record solver tick timing separately from renderer frame timing.

## Evidence before integration

- Frozen original response prototype `06c72ce0ca001b69fcf69d27e6e6437bc2fb92bc48b030f019710b3180ea283c` and report: coordinator scratch `cold-tree-next/rested-response/`.
- Revised isolated source and probes: `rested-response-fast/`. The mixed-primary finding is fixed, 55 non-cold focused tests pass, nine replays remain byte-identical, and 1200 generated direct-solve comparisons match an independent pivoted dense solve. Five cold tests were explicitly skipped in this isolated response check; they are not reported as passing.
- One warm-up and three sequential Node repetitions: original iterative response costs roughly 17–18 ms/tick at 300 nodes; the cached direct prototype has p95 2.59 ms during dragging, 2.34 ms while held and 2.04 ms after release. All measured paused-hold releases sleep in 36 ticks. Raw files `response-cost.json` and `response-cost-fast.json` retain every sample. This is solver-only evidence, not the 4 ms per-rendered-frame or full renderer acceptance.
- Independent review approved the optimized candidate after fixing the mixed-primary scope regression. Its 403-frame comparison against the frozen iterative candidate differs by at most 1.14e-12, including 57 moving-contact appearances, 57 disappearances, 15 accepted solves with existing normal velocity and 80 eligibility transitions. Resize/order/pin lifecycle cases settle in 63/61/63 ticks, with no overlap/fallback/conflict and full-force tangent residual at sleep at most 4.17e-5. This targeted evidence is not a proof of universal nonlinear transient stability.
- Actual packaged `n000` text at width 48 measures approximately 64.7969 units high, rather than the synthetic solver fixture's 32. Thus the earlier packaged chain at 90-unit spacing was not truly force-rested; its activity is not an isolated timing measurement of a rested chain. The new packaged test measures height first, constructs the corresponding equilibrium spacing and only then tests root response, idle and exact reopen.
- Integrated source passes 66 affected solver tests, including the existing cold-named tests without assertion changes, plus 16 runtime tests. Those existing cold checks do not establish missing cold hierarchy correctness. Production extraction review and packaged acceptance remain pending. No production activation or full cold-layout claim follows from these results.
- Production extraction review approved the integrated source with no material findings. Its narrow lifecycle probe matched the frozen optimized candidate exactly across 403 frames, including 57 moving-contact appearances/disappearances and 80 eligibility transitions; release sleep was 63/61/63 ticks, without overlap, fallback or final constraint conflicts. Evidence: coordinator scratch `review-tree-production-final/production-lifecycle.jsonl`. Packaged actual-DOM and renderer acceptance remain pending; the new root-specific reopen test checks the settled pose, while the existing managed persistence cases cover immediate release durability.

## Packaged milestone

- Application source `a57b9f3` passed clean typecheck and packaging. The 40/300-node actual-DOM tests both pass: all descendants reach the original weighted equilibrium, layout work stops, saved topology/order remain unchanged, and reopened positions match the saved pose exactly. Existing immediate-release persistence and suppressed-animation-frame recovery checks also pass.
- The initial packaged suite passed 12 of 13 cases; the legacy Local Graph precise-scroll case observed no scroll change. That unchanged case passed alone against both the previous `586de26` binary and the new `a57b9f3` binary. No assertion or app behavior was changed for the timeout, and its intermittent cause is not established. All 13 cases therefore have passing evidence, not a single clean 13-case run.
- Signed app: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-root-response.app`. ZIP integrity passed, SHA-256 `a131dd5263a05e6e9d95e8c7f38d2630bdcda7ba37c25f8462d539bb80ea0c53`.
- This completes the narrow root-response packaging milestone. Cold dense constraints/fallbacks, partial-subtree slow cases and controlled renderer/frame performance remain open. Normal-profile activation remains disabled and no merge is authorized.
