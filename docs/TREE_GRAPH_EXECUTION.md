# Tree and Graph execution

## Source and branch

- Approved source: [Tree graph plan](https://app.blob.cloud/artifacts/tree-graph-plan-33ofb5jrgupjade2), version 1, retrieved 2026-12-28.
- Full source retained in `TREE_GRAPH_IMPLEMENTATION_PLAN.md`.
- Phase 1 branch: `feat/tree-graph-layout`; Phase 2 stack: `feat/tree-graph-model`.
- Phase 3 stack: `feat/tree-graph-runtime`. Draft reviews are #5, #6 and #7 respectively; no merge has been requested.
- Phase 4 stack: `feat/tree-graph-persistence`.
- Follow-up stacks: `feat/tree-graph-routing` (#9), `feat/tree-graph-motion` (#10), and `feat/tree-graph-overview`.
- Starting revision: `e1dd6f1`; the plan inspected `0c054c59`.
- Baseline difference: indented-list cursor fixes and their tests/docs. Preserve these changes.
- Current code supports `WHITEBOARD_E2E_BACKGROUND=1` when an isolated profile is supplied, contrary to the plan's caution; verified in `src/main/index.ts` and existing desktop tests.

## Phase 1 commit boundaries

1. Preserve the source plan and record integration decisions.
2. Add isolated reciprocal physics prototypes, deterministic fixtures, and measurements.
3. Add independent full-scene routing adversaries and report limits.
4. Add isolated history/pose feasibility tests and a production writer inventory.
5. Review prototype evidence, package the variation, and record unresolved gates.

The three prototype workstreams own separate files. Packaging and git commits are serialized by the coordinator. Production editing behavior and file format remain unchanged in this phase.

## User decisions

- 2026-12-28: prototype the plan's parent-local shared-child ordering policy; review its behavior before finalizing the v2 format.
- 2026-12-28 confirmed after prototype refinement: use siblings' positions at drag start for deliberate reorder, even if they yield during the gesture. Update each affected parent's list for one physical shared child; do not change connections.
- 2026-12-28 confirmed mode selection: enable switching only if every selected group is complete. Every object in each selected component must be selected; arrow selection does not determine eligibility. Any partial selected component disables switching for the whole selection.
- 2026-12-28: crossing gaps apply only to arrow–arrow crossings; arrows must continue routing around boxes. Ordinary gaps apply at exactly 30 degrees and above.
- 2026-12-28: the user explicitly forbids Tree crossings below 30 degrees. This supersedes the source plan's D24 and optional sub-30-degree adjustment policy. Graph arrows stay straight and may retain crossings below 30 degrees permanently. The minimum-angle rule is Tree-only. Full route validation must include this constraint; numeric tuning cannot weaken it.
- Exceptional blocked-route presentation is not approved by the crossing discussion; preserve existing unavailable-route reporting during the prototype.
- 2026-12-28: nearby unheld objects should yield into available space without traveling far from their original positions, so dragging one node around a component cannot destroy the arrangement. Revisit unbounded displacement propagation under this refinement.
- 2026-12-28 clarification: on release, the component adapts to the dropped node's new location and the space it left behind, settling into a nice spread. It does not simply restore every pre-drag coordinate or keep a distorted arrangement. Deliberately dragging a parent still carries its descendants; unrelated branches stay near their existing positions. Prototype this behavior before finalizing ordering authoring. Permanent global anchors are not established by this request.
- 2026-12-28 far Graph drop clarification: the rest of the Graph stays near its existing area, and physics brings the released far-away node back toward the Graph. Do not anchor that node at the distant drop or stretch the entire component across the gap. Exact pointer tracking still holds during the drag. This exception does not cancel ordinary local reflow or Tree descendant carrying.

## Verified integration corrections

- `HistorySession` owns independent scope histories keyed by board path. History-frame tips are per scoped track; document generations and file persistence are shared. Do not replace scoped Undo with a document-wide timeline.
- Existing autosave already queues immediately. The missing work is acknowledged durability and same-frame amendments, not removal of a presumed debounce.
- Current atomic file replacement syncs temporary file contents; parent-directory durability and JSON/history reconciliation still need production validation.
- The geometry-edit physics entry point balances existing layout forces to preserve settled arrangements. New connections and mode/topology changes need a distinct activation contract that retains the new force delta; calling the geometry-restoring entry point after installing new relationships can suppress their relaxation. Verify this at the Phase 3 adapter boundary rather than treating scoped resize tests as topology coverage.

## Integration gates

- Phase 2 foundation is staged behind isolated developer activation following the history/version inspection. The user confirmed drag-start ordering and parent-local shared-child updates; implementation, durability and performance gates still precede production activation.
- Phase 2 packaged migration, ordinary v1 editing, and mixed-workspace recovery checks passed against application source `9ea43f7` with the final test harness in `f67aa4b`.
- The Phase 3 runtime and renderer integration passed independent review. Application source `db39577` passed the relevant packaged legacy/model flows with the corrected persisted-box Shift-drag assertion.
- Phase 4 persistence passed independent recovery review and all three managed packaged flows at source `d7177e2`. Relevant legacy/migration flows also pass after correcting a poll to wait for restored owner bytes before inspecting its nested payload. Mode controls, routing presentation and numerical performance remain separate gates.
- Phase 4 immediate release durability and same-action pose amendment integration passed the scoped review and packaged checks recorded above.
- Phase 5 routing and complete-group controls passed scoped review and 11 packaged cases at `428b5c6`, including continuous gap picking and the expanded obstacle adversary.
- Overview application `671954f` passed all 11 packaged routing/Local Graph/managed-layout cases, including four zoom tiers and unchanged-editor quit. Independent persistence review passed its additional rollback, retry, cross-scope and reopen probes with no material findings.
- Cold Tree constraint convergence and target-size performance remain unresolved. The isolated warm-started repair is not integrated; its 300-node residuals and cost do not meet acceptance.
- Phases 6–7 require packaged evidence; solver-only timings never establish renderer performance.

## Artifact contract

- Build each completed code iteration serially using Electron Forge.
- Phase 1 variation: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-layout.app` and the corresponding `.zip`.
- Phase 2 variation: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-model.app` and the corresponding `.zip`.
- Phase 3 variation: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-runtime.app` and the corresponding `.zip`. Current reviewed exports keep live layout disabled.
- Phase 4 variation: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-persistence.app` and the corresponding `.zip`. Managed tests require both isolated developer switches; normal launch remains unchanged.
- Latest overview variation: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-overview.app` and the corresponding `.zip`, application source `671954f`. The same isolated activation requirements apply.
- Preserve the ordinary Whiteboard app and all user boards/history.
- Use isolated profiles and synthetic fixture copies for verification.
- Record actual source revision and checksums at delivery.
