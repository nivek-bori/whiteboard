# Tree and Graph execution

## Source and branch

- Approved source: [Tree graph plan](https://app.blob.cloud/artifacts/tree-graph-plan-33ofb5jrgupjade2), version 1, retrieved 2026-12-28.
- Full source retained in `TREE_GRAPH_IMPLEMENTATION_PLAN.md`.
- Branch: `feat/tree-graph-layout`.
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
- Blocked-route presentation: awaiting clarification. A safe route includes line, bends, stroke clearance, and arrowhead clearance from unrelated objects.

## Integration gates

- Phase 2 waits for shared-child prototype review and the history/version inspection.
- Phase 4 must establish immediate release durability and same-action pose amendments before feature activation.
- Phase 5 must address safe-route completeness beyond the current waypoint cap and preserve continuous picking.
- Phases 6–7 require packaged evidence; solver-only timings never establish renderer performance.

## Artifact contract

- Build each completed code iteration serially using Electron Forge.
- Deliver `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-layout.app` and the corresponding `.zip`.
- Preserve the ordinary Whiteboard app and all user boards/history.
- Use isolated profiles and synthetic fixture copies for verification.
- Record actual source revision and checksums at delivery.
