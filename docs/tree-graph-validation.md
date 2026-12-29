# Tree and Graph validation

## Phase 1 baseline

- Source iteration: `eb9ccce0d05889c8a4f4e6babae419e258017ef5`.
- Prototype code is isolated; the application does not invoke the new solver or write v2 boards.
- Physics, persistence and routing evidence lives in their separate prototype reports. Their passing tests do not establish production feature acceptance.
- Audit repaired two evidence-bearing defects: order/hierarchy projection could reintroduce its own pair's collision, and an open pose binding could revive after Undo followed by Redo.
- Focused physics/prototype/persistence checks passed 15 tests after those fixes. The persistence regression group passed 87 tests; routing checks passed 13 plus one opt-in timing test. Typecheck passed.

## Packaged variation smoke check

- `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-layout.app`.
- `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-layout.zip`.
- Electron `45.6.1`, Whiteboard `1.30.0`, arm64. Ad-hoc signature and zip integrity verified.
- Isolated-profile launch opened a synthetic v1 fixture with both boxes rendered, no page errors, and unchanged fixture bytes.
- Preserve `CFBundleName=Whiteboard` so Electron locates its packaged helper apps. The file name, display name and bundle identifier distinguish the variation.
- Corrected initial zip SHA-256: `942f38040db806c58f138728f8b13623099eef33747665f945062430ca622f2f`.
- This checks launch and preservation only, not unimplemented Tree/Graph integration.

## Open gates

- Shared-child order requires the user's prototype review before v2 is finalized.
- Solver convergence needs further work: cold 40-node scenes did not sleep within six seconds; ordinary release from an already settled scene must be measured separately.
- Existing routing exhausts its waypoint search on a feasible 170-blocker scene; search expansion is under development.
- Production scoped release acknowledgements, pose amendments, crash reconciliation, native-text integration, full rendering performance, and v2 compatibility are not yet implemented.
- Tree crossings below 30 degrees are forbidden. Graph crossings are exempt from this minimum. These corrected requirements supersede optional shallow-crossing adjustment in the source plan.
