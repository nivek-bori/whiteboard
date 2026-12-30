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

## Iteration 2

- Source: `376e20e1b861ac5be3b5eb99ef0de1bdfcffc47e`.
- Expanded routing passed scoped review after an enclosed-target performance regression was fixed. The 170-blocker detour is now found and independently checked. The enclosed case still returns no route safely.
- Solver review found no new correctness blocker in contact continuation, bounded fallback checks, constrained-motion sleep, or common response scaling. This approves an isolated prototype, not production layout.
- Fourteen focused physics/prototype tests and typecheck passed. Routing validation passed 67 focused tests; the independent reviewer reran 26 relevant tests.
- Rebuilt the variation app and zip; signature and archive integrity checks passed. Zip SHA-256: `42dbc5cc738467580d6a0bfb99c7e13dc807e3904b276108f5007c5f57130cfa`.
- The original packaged routing and Local Graph tests passed three and failed three on both the routing build and a separately packaged pre-change baseline. The preview cursor was inside the zoom-scaled obstacle margin; the selection checks assumed stale pane behavior; the scroll check could start at its limit. After correcting those setup and expectation issues, all six passed on both builds. No application behavior was changed to satisfy these tests.
- The shared-child replay now shows zero fallback jumps but unchanged parent lists: moving siblings can stay ahead of the held node. The earlier replay's reorder depended on a fallback. The open user choice is drag-start versus live sibling positions for reorder thresholds.
- Cold dense Graph motion contains a periodic oscillation; cold Tree motion includes genuine slow rearrangement. The next trial separates external depenetration from accepted dynamic displacement before reconstructing velocity.

## Iteration 3

- Source: `aafc6db`.
- Dynamic velocities now derive from accepted motion. External resize/pin clearance runs before the dynamic origin is captured, and fallback relocations retain zero velocity.
- Independent audit passed: sixteen focused tests, shared replay, and twelve ordinary releases. The resize regression rejects the previously reproduced artificial launch.
- The dense 40-node Graph sleeps 3.65 seconds after release with zero overlap and fallback; it previously kept oscillating beyond six seconds. Small ordinary releases remain 467–575 ms. Other cold 40-node scenes and 300-node targets remain unresolved.
- The source is still a prototype. Production simulation, new file-format activation and the remaining plan phases are not complete.
- Variation packaging and isolated launch passed after this iteration. Zip SHA-256: `dfc3c4a98226617d6d818c17e57ac2ba21c1f0cce042a520346d4a6d62a29d41`. The synthetic v1 file remained unchanged and the renderer reported no page errors.
- The user refined the motion requirement after reviewing the ordering question: local yielding during drag, adaptive reflow around the drop and vacated space after release, descendant carrying on parent drag, and stability of unrelated branches. The next prototype must exercise that complete interaction rather than choosing reorder thresholds alone.

## Local-yielding trial review

- The implementation worker supplied six deterministic interaction replays, 28 passing focused tests, and a signed variation with a successful isolated launch. The new solver remains uncommitted and disconnected from production editing.
- Independent review found two missing cases: an unmoved multi-selection changes deliberate order, and per-edge strain saturation moves an isolated three-parent child's equilibrium from 350 to approximately -255.085. Both require fixes before accepting this trial.
- The two-parent symmetry check does not establish equal influence for three or more parents. Future calibration must include unequal parent distances.
- Known measured limits remain visible side-contact steps, ordinary release p95 above 600 ms, cold 300-node contact/performance failures, and the lifecycle of transient references on later edits.
- A frozen-source follow-up reproduced the lifecycle problem: after the distant leaf settles, a one-unit resize in a separate group moves the leaf approximately 199.75 units. The worker is adding a drop/sleep/unrelated-edit regression and a coherent interaction-context fix, including reopened poses.
- The far Graph excursion was also tested with release at the far endpoint rather than returning. Holding bounded unheld displacement to 44 units, but release moved other nodes 710–1,097 units and the dragged node 159 units from its drop. The user resolved this case: keep the rest near its original area and bring the released far node back toward the Graph. The trial's current far-release behavior therefore requires correction, not acceptance as adaptive spread.

## Reviewed Phase 1 interaction foundation

- The no-op selection, three-parent balance, far Graph return, and later-edit regressions above are fixed in `351e7c6`.
- The scoped edit review additionally found and resolved two shaft-contact activation cases: an ordinary resized obstacle entering another component's shaft, and that activated shaft subsequently entering a second obstacle. Distant components remain unchanged.
- Final scoped audit passed. The worker's 37 focused tests and targeted TypeScript checks passed; independent probes reproduced the corrected behavior, including same-component and reopened-pose resize.
- The latest requirements have been reviewed through the user's local-yielding, adaptive-reflow, parent-carrying, and far-Graph-return clarifications. The versioned model foundation proceeds without live feature activation. Numeric cold-layout, settling-speed, and visible-step gates remain open for the production solver and integration phases.

## Reviewed Phase 2 model and history foundation

- Model and writer commits: `85dece9`, `3239dc5`, `ab2a441`. Strict v2 topology and version-preserving codecs passed focused checks. Independent writer review passed 132 tests and 5,000 generated unrelated-edit rebases after mode-loss and root-order fixes.
- History and isolated activation source: `9ea43f7`. Separate v2 tracks retain legacy frames, aliases and frozen previews; named conversion stores exact original bytes and a WAL-consistent history backup. The compatibility probe ran the old v1 reader/writer against the shared SQLite store.
- Independent activation review found two blockers: Electron had already applied the requested profile before the isolation comparison, and normal launch could discard an untitled v2 workspace reference. Both were fixed and passed 24 focused tests plus independent startup/recovery probes.
- The clean committed `9ea43f7` app passed all three packaged flows using the corrected test harness: legacy conversion/Save/reopen/raw preview/restore and downgrade fence; ordinary v1 edit/Save; mixed-workspace normal close followed by exact v2 journal recovery. Renderer errors were empty. The final flow explicitly selects the existing Keep in Workspace dialog and verifies the original SQLite track remains referenced.
- Proof files are in the session scratch `v2-history/verified-package`: actual migrated-open screenshot, exact original-byte backup, backup receipt, and saved v2 file. Normal launches still use v1; production physics and release/pose persistence remain disabled.

## Reviewed Phase 3 solver adapter and pure runtime

- Solver adapter source: `f01a30a`. All 44 focused checks passed. Independent review exercised 35 strained split cases, snapshot reuse/mutation, passive measurement and unrelated-component stability. Removed or reversed unilateral order forces and split-component net forces are not retained as perpetual motion.
- Runtime source: `5cd9078`. Fifteen runtime tests plus 22 solver checks passed. Independent probes confirmed callback-to-callback elapsed time, native text identity through topology edits, exact anchors for new text nodes, order-preserving geometry resize, and actions without a scoped binding.
- The committed runtime is not attached to production editing. Renderer integration, shared resize-size overlays and main durability/recovery are later changes with their own audit gates; these results do not certify them.
- Clean `5cd9078` typecheck and arm64 package passed. The signed runtime variation ZIP passed integrity checking; SHA-256 `d41b77ba4b4bfbcbb7f7c29bfffd2878f88fdaae8019ba0290987aa3a1fc843d`. It retains normal launch behavior and does not claim live physics verification.

## Reviewed disabled renderer integration

- Sources `c0b9572` and `db39577` share authoritative held-resize geometry and connect the acknowledged document lane behind explicit main capability. Schema version 2 alone never activates it.
- Independent review passed 54 focused tests after fixing two actual integration defects: a physical overlay replaced newly inserted owners with stripped boxes and removed their nested contents; the topology branch omitted pins for newly typed nodes. Independent Documents probes now preserve live/detached subboards and keep the new text anchor exact.
- Clean `db39577` passed typecheck and packaging. Twelve packaged regression cases passed initially: duplicate/selection gestures, native text history across relaunch, deleted-owner independent subboards, and v2 migration/workspace compatibility. The thirteenth case expected inert legacy component x/y to move; it failed identically against clean Phase 2 source `9ea43f7`. Its corrected assertion verifies both selected boxes' persisted screen-space displacement, unchanged loose box and unchanged component metadata. The complete corrected case passed on both packaged apps without rebuilding either.
- These thirteen packaged results cover the disabled integration and legacy/model behavior. The opt-in managed drag/typing/recovery suite remains pending main persistence approval. Routing activation and numerical performance gates remain separate.

## Reviewed Phase 4 persistence and live integration

- Main source commits: `275a371` and `95d74ff`; clean packaged source: `d7177e2`. The worker's 135 focused checks and final independent review's 116 checks passed. Four adverse recovery probes pass, including fresh-process and baseline-v1-reader compatibility.
- Reviewed fixes bound recovery to the pending chain after the latest durable revision; fork interrupted Save As from its captured history rather than mutating newer source history; preserve the exact frame dependencies required by an untitled-source fork; and archive copied legacy previews independently without re-owning original v1 rows. Public marker/frame references and frozen poses survive original-source disposal and later reforking.
- All three opt-in managed packaged cases passed: duplicate-pane drag/resize/cancel and Save while held; composition/native text Undo and scoped board Undo; release reaching disk and exact restart while animation frames are suppressed. These are actual Electron flows with synthetic files and isolated profiles.
- Six additional packaged compatibility cases passed, including ordinary native text restart history, legacy independent subboards, v2 conversion/preview/restore and protected mixed-workspace reopen. One legacy disk poll accessed an owner before autosave restored it; the test now waits for the owner and checks exact child/grandchild content before and after scoped restore/quit. Both legacy subboard cases pass against the earlier `db39577` app too. No app code changed for that poll.
- Normal launch is still unactivated. The later routing/control integration and remaining physics/performance gates are not covered by this persistence result. The filesystem digest check and rename are still distinct operations, not a cross-process compare-and-swap primitive.

## Reviewed routing and local motion follow-up

- Routing/control source `428b5c6`: typecheck, packaging, and all 11 packaged routing, Local Graph, and managed-layout cases passed. Full-group selection controls are atomic, Tree crossings enforce the 30-degree floor, and transparent paint/halo gaps retain continuous picking. Draft review: https://github.com/nivek-bori/whiteboard/pull/9.
- Local motion source `29b2bd6`: 76 focused solver checks and independent scoped-activation review passed before commit. Exact inactive-component positions survive drag/release; contacted secondary groups retain their starting force baseline. Ordinary-release fixture p95 is 600 ms; cold 300-node timing and cold Tree convergence remain open as recorded in `tree-graph-local-yielding.md`.
- Clean motion package typecheck/build passed. Ten of eleven packaged cases passed in the interrupted run; the Local Graph keyboard-focus case timed out waiting for a stable element during the computer interruption. The unchanged test passed alone against the same binary in 2.4 seconds after reconnection. No source change was made for that timeout.
- Signed motion variation: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-motion.app`. ZIP integrity passed, SHA-256 `804b39b0aff320e5039d4eb8370634b4d4471968a1a222a294f08b21c8b36457`. This package excludes the uncommitted zoom-detail work and isolated cold-constraint research. Normal-profile activation remains disabled.

## Zoom detail and profiling preparation

- Paint-only viewport culling retains the full measured scene, routing obstacles, physics and logical picking. Selected/hovered arrows retain full detail. Overview candidates are subpixel changes, isolated from other arrows and revalidated against obstacles before painting.
- Independent review passed 52 focused checks and identified missing timing for overview certification. A `preparation` metric now covers the full route/crossing/fragment/overview preparation, including final work reporting. `route`, `route-index`, `crossing`, and `fragment` are nested breakdowns: do not sum them with preparation or sum index with route. Preparation excludes React reconciliation, browser layout and paint, which require Chromium tracing.
- The timing correction passed 29 relevant tests, typecheck and diff checks. Packaged zoom/culling/editor verification and target-size profiling remain pending.

## Packaged overview and unchanged editor close

- Application revision `671954fe96eba0d1bc2db0c14927661a7d997632` passed typecheck, packaging, and all 11 targeted Electron routing, Local Graph and managed-layout cases. Zoom checks cover 1, 0.5, 0.2 and 0.05, offscreen paint removal and restoration, continuous gap picking, retained editor identity and unchanged history/file bytes.
- The first overview run reached its assertions but failed on quit. A separate reproduction against both `3a8284d` and the earlier `29b2bd6` showed that opening existing text and cancelling without changing it sent a finish for a session main had never registered. The rejected acknowledgement blocked closing. Revision `671954f` accepts an unmatched finish without sealing another active text session; a matching finish retains the existing sealing behavior. The affected persistence/history/runtime group passed 48 tests.
- Actual packaged screenshots and the before/after cancel reproduction are in the session scratch `overview-proof/`. The corrected app closes without a save error; the synthetic board is unchanged. These screenshots are UI evidence, not performance measurements.
- Export: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_tree-graph-overview.app`. ZIP integrity and ad-hoc signing passed. ZIP SHA-256: `8cebdfa3dcec2bac7f1167998e556099050a1b65523572981145ba888204a8e5`.
- Cold Tree convergence, controlled packaged 40/300-node profiling and production activation remain open. Experimental cold-solver files are outside the repository and are not in this app.
- Independent persistence review approved `671954f`. Its additional probe passed same-session/different-scope binding preservation, journal-failure rollback, retry sealing, duplicate acknowledgement identity, exact saved/reopened content and no generation increment for finish. Evidence: session scratch `review-text-finish/probe.ts`. No material findings remained.
