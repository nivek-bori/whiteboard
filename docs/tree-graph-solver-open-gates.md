# Solver acceptance remains open

## Frozen cold-constraint reference

The isolated `cold-tree-next/candidate.ts` in the coordinator's session scratch is a research reference, not repository source or a packaged change. Its SHA-256 is `d7d7ee3046f561edab4bf0e8c13f05bea6e87596fad619838401163c039b539a`; the complete report and reproduction commands are in that directory's `REPORT.md`.

- Cold 40-node Tree reaches feasible sleep after 688 release ticks (5.733 s); cold 300 reaches it after 1500 ticks (12.5 s), with zero final order, hierarchy or padded overlap violations.
- 64 of 65 focused checks pass. The unchanged cold40 120-tick sleep assertion fails. Nine healthy replay exports remain byte-identical; scoped locality, exact pins, reuse and cache-reset probes pass.
- The 300-node trajectory retains 215 earlier fallback placements, transient padded penetration up to 0.006511, and large early contact corrections. No new fallback occurs during the changed hierarchy-repair phase, but that does not validate the entire gesture.
- The hierarchy phase uses 83.24 million cumulative dual-term visits. Clearance can move a body 2.605 units after a nominal 2-unit advance limit. No controlled 4 ms timing claim is established.
- Diagnosis: redundant accumulated hierarchy forces produced proposed steps much larger than actual bounded movement. Contact-axis choices could demand passage through an ancestor; choosing from actual poses and preserving the current separation direction permits a perpendicular detour. This removes the final deadlock but does not meet responsiveness or fallback acceptance.

## Everyday Tree response

The packaged sparse Tree chains remained active after the observation window in both `671954f` and `586de26`. Solver-only follow-up with the existing rested fixture and a 24-by-12 root drag found the 40-node chain still active after 2400 release ticks and the 300-node chain asleep after 1559. There were no geometric violations and no repair calls; the cold repair and production control trajectories were byte-identical.

This is a separate force/response issue. The next investigation measures the remaining equilibrium displacement and slow modes on ordinary chains and branched/shared-parent fixtures before choosing a correction. It must preserve reciprocal weights, exact pins, scoped locality, restored asleep poses and physical descendant carrying. It must not conceal remaining drift with a larger sleep threshold or rigid subtree translation. The source plan permits considering implicit integration after a measured failure; no integration change is approved yet.

## Activation status

Normal-profile activation remains disabled. The accepted crossing-paint optimization and passing persistence/UI checks do not resolve these solver gates. No experimental solver source has been copied into the repository, no test threshold has been weakened, and no merge has been requested.
