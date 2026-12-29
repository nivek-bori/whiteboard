# Tree and Graph implementation plan

## 1. Scope, authority, and recommendation

This is a documentation-only implementation plan dated 2026-12-28.
It does not implement code, edit the application repository, create a PR, or build an application.
No benchmark or implementation test result is claimed anywhere in this plan.
All application paths below are relative to the Whiteboard repository root.
The inspected baseline is `main`, commit `0c054c59a6473fdd9deb95f3dfa080ddcbd0d269`, version `1.30.0`.
Recheck that baseline and local changes before implementation because other work is active.

Recommend one small TypeScript physics engine, owned by the existing renderer `Documents` instance.
Use one physical node per object, including shared descendants, with mode-specific forces.
Extend the existing custom router for Tree mode and keep Graph arrows straight.
Keep the existing React, SVG, and DOM renderer until profiling proves a replacement necessary.
Introduce an explicit v2 board format, preserving v1 decoding and immutable old history.
Prototype difficult motion, routing, and persistence cases before integrating the feature.
No new runtime library is recommended initially.

The evidence labels in this document mean:

- **CONFIRMED**: product behavior explicitly decided in this conversation, including its latest corrections.
- **ENGINEERING PROPOSAL**: a concrete implementation or user-visible policy proposed here, not previously approved behavior.
- **RESEARCH FACT**: current-code inspection or a specific primary-source claim; applicability limits are stated.
- **VALIDATION GATE**: an unanswered product choice, remaining source inspection, or result required before proceeding.

Only this conversation's requirements govern the feature; previous designs are not authority.
Source inspection establishes integration facts, not old product requirements.
Migration authorization covers both reverse-pair and longer-cycle deletion; no migration permission question remains.
Released drags must save immediately; settling amends that same undo action. Final-only saving until sleep is rejected.

## 2. Confirmed decisions and acceptance mapping

Every D-ID below is **CONFIRMED**; A-IDs identify executable acceptance cases in section 12.
Engineering details implementing these decisions remain proposals unless explicitly labeled otherwise.

| ID | Decision | Acceptance |
| --- | --- | --- |
| D01 | Directed arrows alone establish relationships; dragging changes position/order, never parentage. | A01, A08 |
| D02 | Connecting ordinary objects creates a Graph; multiple independent groups can coexist. | A01, A13 |
| D03 | An ordinary object connected into an existing Tree joins that Tree. | A02 |
| D04 | Connecting different existing groups merges them; the arrow-source group's mode wins. | A02 |
| D05 | Tree is a DAG; cycle-creating edits are rejected with loop highlighting, including Tree-source merges into cyclic Graphs. | A03 |
| D06 | Both modes reject self-loops, duplicate arrows, and opposite pairs; Graph allows longer cycles. | A03, A10 |
| D07 | Switching mode requires selection of every object in the component; arrows need not be selected. | A04 |
| D08 | Deleting an object removes only it and incident arrows; surviving pieces retain mode; singletons become ordinary objects. | A05 |
| D09 | Layout priority is exact pointer tracking, collision avoidance, deliberate Tree order, then downward hierarchy. | A06, A08 |
| D10 | Trees grow downward using local parent-relative spacing, including shared-parent DAGs, without global rows. | A07 |
| D11 | A parent prefers the midpoint of its immediate children's box span and may move off-center when needed. | A07 |
| D12 | Shared children occupy one physical position, tend between parents, and respond to sibling forces. | A07, A09 |
| D13 | Parent dragging carries descendants through the same physics; no fractional translation stage is allowed. | A09 |
| D14 | Only directly held objects track exactly; reciprocal forces may move an unselected parent through a shared child. | A06, A09 |
| D15 | Tree deliberate order survives dragging; manual spacing offsets do not; Graph preserves no order. | A08, A10 |
| D16 | Motion is snappy with very small bounce; automatically sleep and stop idle processing; no freeze/opt-out mode. | A11 |
| D17 | Nearby groups repel locally without origin anchors or global packing; they are not automatically treated as rigid bodies. Directly selecting every object still pins that selection to its common drag transform. | A06, A13 |
| D18 | Typing/resizing holds the edited object's position while neighbors make room immediately. | A12 |
| D19 | Graph obstructions exert forces on the obstacle and endpoint nodes while the shaft stays straight. | A10 |
| D20 | Tree arrows route around objects with necessary soft bends and separate overlapping routes. | A14 |
| D21 | Graph arrows have no bends, detours, routing, or inherited Tree route memory. | A10, A14 |
| D22 | Spread endpoints along object edges; keep attachment, side, and crossing-gap choices stable. | A15 |
| D23 | Both modes use small crossing gaps, never bridges; 90-degree crossings stay straight. | A16 |
| D24 | Below 30 degrees is eligibility for necessary Tree crossing adjustment, not mandatory bending; transition smoothly. | A16 |
| D25 | Arrow hit targets stay generous and continuous across visual gaps; no draggable endpoints. | A17 |
| D26 | Distant zoom simplifies rendering; exact tiers remain a proposal. | A17, A23 |
| D27 | One drag plus its resulting physics is one undo action; Escape restores every affected arrangement. | A18 |
| D28 | Save actual positions, modes, and deliberate Tree order; reopen and snapshot restoration must not resimulate. | A19, A20 |
| D29 | Switching mode preserves camera and selection; ordinary copy/paste is independent, with remapped identities. | A04, A22 |
| D30 | All legacy connected groups without active modes become Trees, even if inactive labels say Graph. | A21 |
| D31 | Legacy migration may delete one arrow in reverse pairs and enough longer-cycle arrows to obtain DAGs. | A21 |
| D32 | D31 is fully authorized, needs no further deletion approval, and applies only at explicit legacy conversion boundaries. | A21, A22 |
| D33 | Typical groups have about 40 nodes; target 300 nodes, without making 300 a hard cap. | A23 |
| D34 | Prototype the hard cases before full integration; use task branches, no implementation comments, relevant tests only. | A24 |
| D35 | Future implementation delivery includes a branch-named variation app and zip; this task is documentation only. | A24 |
| D36 | Release starts durable history/autosave immediately; bounded geometry-only settling amendments stay in that undo action; Save/close flush. | A18, A19, A20 |

## 3. Inspected integration seams

**RESEARCH FACT:** the lead read the current repository at the baseline above; this plan uses that inspection.
Approximate symbol locations help navigation but must be rechecked against the implementation checkout.

| Existing module | Observed seam | Required change |
| --- | --- | --- |
| `src/shared/board.ts` | `Box`, `Arrow`, `Tree`, `Board`; v1 decoding and `validateGraph` around line 223. | Explicit v2 model, separated legacy decoding and active validation. |
| `schema/whiteboard-v1.schema.json` | Closed object schemas; tree requires `members`, `x`, `y`, optional legacy layout/offsets. | Keep v1 intact; introduce an honest v2 schema. |
| `scripts/generate-board-validator.cjs` | Generates validator imported by board code. | Generate both version validators and update CLI dispatch. |
| `src/shared/commands.ts` | `canConnect`, `connect`, `redirectArrow`, `removeEntities`, around lines 126–168. | Shared atomic topology preflight and component normalization. |
| `src/shared/board-clipboard.ts` | Internal arrows copied; IDs remapped; only whole legacy groups retain metadata today. | Preserve v2 mode/order under complete and partial copies. |
| `src/main/codex-chat-edits.ts` | Separate add/redirect endpoint validation. | Reuse command preflight; reject version downgrade and invalid batches. |
| `src/shared/geometry.ts` | Rectangles, clipping, shaft segments, quadratics, arrowheads, intersections. | Reuse for collision, straight contacts, routing, and picking. |
| `src/shared/arrow-routing.ts` | Visibility search, inflated rectangles, `retain`, quadratic checks, arrowhead clearance. | Tree-only extension, full-scene validity, stable ports/lanes. |
| `src/renderer/editor/viewport.ts` | Routes all arrows; cache age 8 and length-improvement heuristic; `hitArrow`. | Mode gate, dirty invalidation, continuous hit geometry and gapped paint. |
| `src/renderer/editor/layout.ts` | DOM text measurement and image dimensions. | Publish measured size revisions without DOM reads inside physics. |
| `src/renderer/editor/gestures.ts` | Move/resize/arrow states, no physics transaction. | Exact pin lifecycle and transaction origin. |
| `src/renderer/components/Canvas.tsx` | `advanceGesture`, `pointerUp`, `cancelGesture`; SVG paths and DOM objects. | Shared preview consumption; extend release commit with same-action settling; cycle witness UI. |
| `src/renderer/editor/CanvasControls.tsx` | Existing interaction tools, separate Local graph action. | Full-component Tree/Graph action, distinct from Local graph pane. |
| `src/renderer/documents.ts` | Shared document generation stream, `updateScope` around line 466. | Own runtime per token/path; serialize scope patches and barriers. |
| `src/shared/ipc.ts` | `EditorUpdate` generation/revision/activity fences, text update/finish protocol. | Normal release commits plus a narrow guarded layout-pose amendment protocol. |
| `src/main/board-file.ts` | Every newer ordinary update records history and schedules save; text changes also record. | Never send ordinary physics-frame commits; explicit durable finish/flush. |
| `src/main/history-session.ts`, `src/main/board-history.ts` | SQLite history; differences track boxes/arrows/trees; pose scaffolding exists. | Versioned baselines, metadata round trips, old decoding, and bounded pose writes. |
| `src/main/index.ts` | One main `BrowserWindow`, lines 32 and 659–726; `prepareLeave` around 258. | Reuse finish-before-close barrier; no cross-window lease or preview IPC architecture. |
| `src/shared/local-graph.ts`, `src/renderer/components/LocalGraph.tsx` | Separate derived navigation layout shares routing helpers. | Preserve its explicit projection policy; never run editable physics there. |

**RESEARCH FACT:** current dependencies include React, TypeScript, Electron, AJV, Vitest, and Playwright.
No d3-force, WebCola, ELK, or libavoid dependency was present in the inspected manifest.
Current text updates record native changes; there is no demonstrated existing coalescing API to reuse blindly.
The pose table and `withPose`/`posedFrame` are extension candidates, not a working layout-pose writer.
The app has multiple panes sharing Documents, not multiple independently editable windows.
**VALIDATION GATE G01:** inspect exact text callers, history frame identity, pose reconstruction, flush acknowledgement, and external-file conflicts before persistence integration.

## 4. Proposed model and module boundaries

Everything in this section is an **ENGINEERING PROPOSAL** unless labeled otherwise.
Keep the existing `boxes`, `arrows`, and `trees` containers; do not introduce parallel relationship storage.
Treat `trees` as the existing serialized component container, including records with `layout: graph`.
Every weakly connected component with at least two objects has exactly one component record.
Every singleton has no component record; membership derives from arrows, not from hidden links.
Persist explicit `layout: tree | graph` on each component.
Tree records add `order: { roots, children }`; Graph records must not have `order`.
`roots` contains each zero-indegree component node once.
`children[parentId]` contains every immediate child of that parent exactly once and no others.
A shared child appears in each relevant parent list but has only one Box and one solver body.
Membership is semantically a set, serialized in stable ID order; membership order is not layout order.
Retain legacy `x/y` and representable offsets as inert compatibility data initially, never as anchors.
New component records use zero for inert `x/y`; actual positions always live on boxes.
Do not serialize velocities, pins, sleep state, route caches, tuning constants, or transaction IDs.

Add only these focused modules initially; split further only when implementation warrants it:

- `src/shared/board-topology.ts`: adjacency, component derivation, cycle witness, migration repair, order maintenance.
- `src/shared/layout-physics.ts`: pure measured-rectangle solver, force evaluation, constraints, diagnostics, sleep.
- `src/renderer/editor/layout-runtime.ts`: Documents-owned transactions, scheduler, previews, measurement adapter.
- `src/shared/arrow-crossings.ts`: continuous routes to crossing identities and visible gap intervals.

Keep topology validation shared by renderer commands, main-process accepted edits, clipboard, and import activation.
Keep geometry utilities in `geometry.ts`; extend the existing obstacle index before adding another index dependency.
Runtime key is `(document token, board path of stable IDs)`, never a pane ID or array index.
All groups in that scope share one engine so nearby independent groups can interact.
Nested boards own distinct runtimes but publish patches through the same Documents stream.
Read-only history and Local graph projections create no editable runtime.
One active layout transaction per scope is sufficient; no solver service, worker, or distributed ownership protocol initially.

## 5. Topology and deliberate ordering

### 5.1 Atomic command preflight

**ENGINEERING PROPOSAL:** build ID-indexed incoming/outgoing adjacency and an undirected projection after topology edits.
Use DFS/BFS for weak components in O(V + E), not union-find alone because deletion can split groups.
Preflight the complete candidate delta, including redirect remove-plus-add, before publishing any mutation.
Reject missing endpoints, self-loops, duplicates, and reverse pairs in both modes.
Determine merged mode from the original source component; ordinary-to-existing inherits the existing mode.
Two ordinary endpoints form Graph; if both endpoints already share a component, retain its mode.
For Tree candidates, DFS colors plus parent-edge tracking return an actual directed cycle witness.
Reject the entire action on failure and highlight witness objects/arrows; leave existing topology untouched.
Graph strongly connected components may aid diagnostics but never become rigid physical bodies.
An atomic multi-edge AI batch with ambiguous incompatible merge winners must return a conflict instead of using accidental array order.
Define explicit operation order for such a batch or request a clarified edit; ordinary sequential commands remain deterministic.
Graph-to-Tree conversion runs the same DAG check; it cannot silently repair ordinary Graph cycles.

On merge, keep the winning existing component ID; preserve surviving local order and insert new members deterministically.
On split, the surviving piece containing the smallest node ID retains the old ID; allocate IDs for other pieces.
Filter memberships/order to real components and remove singleton records.
Delete only requested objects and incident edges; descendants remain real objects with their surviving links.
Full-object-selection mode eligibility is computed from the actual component, independent of arrow selection.

### 5.2 Shared-child ordering resolution

**ENGINEERING PROPOSAL E01:** persist soft parent-local order and update all relevant parents from one physical drag position.
This resolves the research disagreement without adding a persisted global permutation.
The physics research's compatible shared order is useful as a transient constraint subset, not a second data model.
The state research's local preferences remain authoritative intent, but contradictory constraints cannot run forever.
Do not duplicate descendants, choose a fake unique parent, or assign rigid descendant lanes.

At conversion/migration, seed each list by saved box x-coordinate with stable ID tie-breaks; do not require DOM measurements.
During an intentional drag, use the directly held nodes' measured center x positions to determine insertion crossings.
Evaluate every affected parent list against the same accepted scene snapshot, including every parent of a shared child.
Use a small crossing hysteresis so hovering over a sibling center does not repeatedly flip intent.
For a multi-selection, remove held entries together and reinsert as a stable block/order determined by their physical centers.
Preserve relative order of untouched siblings, even if incidental physics currently places them differently.
A directly dragged root similarly updates its component's root list; no order exists between independent components.
Physics-moved descendants do not author new order merely because their parent was dragged.
Persist no drag spacing offset; release relaxes distances toward tidy gaps under the current order.

Derive adjacent-pair horizontal constraints from these lists; accept a deterministic acyclic subset for the current solve.
Process relations involving directly reordered nodes first, then stable parent/pair IDs; omit any relation that closes an order cycle.
This small constraint-selection step is not a topology edit, not a file-validity rule, and not migration repair.
Store omitted constraints as transient diagnostics; keep all persisted intentions so Undo remains exact.
Collision and exact pins may additionally suspend accepted order constraints; lower hierarchy never overrules them.
Do not rewrite order to match collision-induced crossings, and do not wake endlessly to satisfy an infeasible preference.
**VALIDATION GATE G02:** prototype shared-child reordering across asymmetric parent lists and confirm this observable policy feels coherent.
If that review requires globally compatible intent, revise the order contract before v2 ships rather than silently adding it later.

## 6. One reciprocal physics engine

All equations and numeric starting values in this section are **ENGINEERING PROPOSALS**, not measured behavior.
Use node center qᵢ = (xᵢ,yᵢ), measured width Wᵢ/height Hᵢ, velocity vᵢ, and equal free-node mass mᵢ = 1.
Box dimensions affect contact geometry and spacing, not degree-based parent influence.
Convert saved top-left positions to centers at the adapter and back on commit.
Sum forces from the same position snapshot before integrating; never mutate a child once per ancestry path.
Use no branch-translation pass, 1/N displacement pass, global center force, or return-to-origin force.

### 6.1 Tree terms and limits

For edge p→c, set rₚ꜀ = (0, Hₚ/2 + H꜀/2 + gᵧ), eₚ꜀ = q꜀ − qₚ − rₚ꜀.
With K = diag(kₓ,kᵧ), use Uₚ꜀ = ½ eₚ꜀ᵀ K eₚ꜀, F꜀ = −K eₚ꜀, Fₚ = +K eₚ꜀.
Every incident parent edge uses the same K; degree normalization of one endpoint would change the intended reciprocity.
A lower-priority downward inequality prefers y꜀ − yₚ ≥ Hₚ/2 + H꜀/2 + g_min.
Unequal path lengths and parents at different heights can strain springs; never impose global rank rows to hide that.

For immediate children C(p), let Lₚ = min(x꜀ − W꜀/2), Rₚ = max(x꜀ + W꜀/2), sₚ = (Lₚ + Rₚ)/2.
Use U_span = ½ kₛ(xₚ − sₚ)², taking gradients on the parent and the extreme child boxes.
For unique left/right extremes and e = xₚ − sₚ, forces are −kₛe on parent and +kₛe/2 on each extreme.
If one child supplies both extremes it receives both shares; split tied extrema deterministically.
This is the immediate box-span midpoint, not mean child center or recursive subtree hull.
These equal-and-opposite terms avoid an unintentional group translation from parent-only recentering.
Midpoint and edge-spring preferences may disagree; neither is a hard equality under collision/order pressure.

For an isolated free child with N held parents and no other active forces, equilibrium is q꜀* = (Σ(qₚ+rₚ꜀))/N.
Thus Δq꜀* = ΣΔqₚ/N is a restricted force-balance calibration, not a per-frame movement rule.
Mobile parents, descendants, collision, span forces, and unequal stiffness invalidate that simplified identity.
With P held and Q free, a shared child C can move Q; do not pin Q to manufacture a half-distance response.
Long-chain carrying lag versus high-degree stiffness must be evaluated in the prototype.

### 6.2 Exact pins and ordered constraint handling

Use exact prescribed transforms for directly held nodes; inverse mass is zero while pinned.
Existing snapping may determine the intended pointer transform, but physics must not add lag or deviation afterward.
During typing/resize, pin the editor's actual top-left anchor and recompute center as dimensions change.
Update measured bounds and discover neighbors before presenting a new enlarged box.
For padded rectangles, overlap depths are dₓ = (Wᵢ+Wⱼ)/2 + p − |xⱼ−xᵢ| and similarly dᵧ.
Both positive means overlap; select a stable minimum-cost separating axis, using previous normal near ties.
For penetration d along n and inverse masses w, apply Δqᵢ = −wᵢdn/(wᵢ+wⱼ), Δqⱼ = +wⱼdn/(wᵢ+wⱼ).
If both w are zero, preserve pins and record infeasibility; never divide by zero or move the pointer-held nodes.
Use zero-restitution normal velocity correction; spring damping supplies the small bounce, not box impacts.
Do not turn a resize depenetration into an enormous release velocity.

For each substep, apply exact pins, evaluate/integrate soft forces, solve box contacts, then attempt order and hierarchy corrections.
Accept each lower-priority correction only if higher-priority residuals do not increase; revalidate affected contacts afterward.
Finish with exact pins and an independent residual overlap check; numeric weights alone do not enforce priorities.
Bound ordinary contact sweeps, but do not misrepresent a finite number of sweeps as a universal collision guarantee.
If movable contacts remain, search deterministic nearby free placements within the affected island's neighborhood and legal coordinates.
Validate fallback candidates against all relevant boxes; lower order/hierarchy preferences may yield and velocities reset locally.
The board has a coordinate bound of 1e6: finite bounds and pinned obstructions can make clearance infeasible.
If no legal placement is found, expose a residual diagnostic and retain finite, valid coordinates instead of claiming universal clearance.
Do not move unaffected distant groups or globally repack the board to conceal failure.
**VALIDATION GATE G03:** assess fallback frequency and visible jumps; frequent fallback means the solver needs revision before shipping.

Use swept old/new bounds to discover contacts during large pointer jumps; never clamp the pointer behind a neighbor.
Proposed presentation policy: prioritize the final requested pose, solve its local contacts, and do not simulate arbitrary unseen travel paths.
Swept bounds are conservative discovery, not a claim of continuous-time collision avoidance between pointer samples.
Pin conflicts and coordinate-bound infeasibility are explicit exceptions to clearance, not exceptions to topology validity.

### 6.3 Graph forces and straight-segment contact

Graph uses reciprocal radial links Uₐᵦ = ½ k_g (|qᵦ−qₐ|−ℓₐᵦ)² and shared rectangular separation.
Choose a size-aware rest length, initially half the two box diagonals plus a configurable gap; calibrate compactness in the prototype.
Direction affects arrow identity, not a spatial axis; no Graph order, hierarchy, lanes, or SCC rigid-body motion.
For a zero-length link choose a deterministic ID-derived direction, not random jitter.
Query the actual straight shaft between boundary attachments A and B against unrelated rectangular obstacles.
Exclude the endpoint objects themselves; ignore paint gaps when evaluating contacts.
Use segment-versus-padded-rectangle intersection and closest witnesses, not node-center distance to an infinite line.
For penetration, derive a stable separating normal from rectangle axes/segment normal and a witness on the clipped overlap interval.
Let the shaft witness be Q = (1−t)A + tB, 0 ≤ t ≤ 1, with normal n pointing toward the obstacle's escape direction.
Apply bounded contact forces F_obstacle = fn, F_A = −(1−t)fn, F_B = −tfn.
An interior hit loads both endpoint nodes; a true endpoint hit may correctly load only the incident endpoint.
Fixed endpoint reactions are absorbed by the pin; never reroute the edge or move the pin to enforce the response.
For a zero-length shaft use a stable degeneracy normal and symmetric endpoint weights as a proposed approximation.
Freeze port identities within a substep; sliding-port derivatives are not part of this approximate translational contact model.
Start with reciprocal obstruction forces and hard box contacts; universal obstruction-free straight drawings are not promised.
**VALIDATION GATE G04:** midshaft, near-endpoint, embedded segment, centered blocker, zero-length, and pinned configurations must stay finite and react correctly.

### 6.4 Local repulsion, stepping, and sleep

Use compact-support near-field repulsion between nearby boxes, including boxes in separate components.
One candidate is f(d) = k_r R(1−d/R)² for 0 ≤ d < R, zero beyond R; overlap uses contact resolution.
Group bounding boxes are only broad-phase aids; their empty interior space must not become a solid repulsion obstacle.
All position terms depend on relative geometry; a group pushed aside may settle there permanently.
Use one fixed-step accumulator, initially h = 1/120 second, independent of display refresh.
Candidate integrator: v′ = (v + hF/m)/(1+γh), q′ = q + hv′, followed by constraint handling.
Start damping calibration at isolated-spring ζ = 0.8–0.9; this is not an overshoot guarantee for the coupled solver.
Estimate incident stiffness and use deterministic power-of-two microsteps when h·ω_bound exceeds a trial bound of 0.5.
Do not stabilize high-degree nodes by silently changing parent weights; consider implicit integration only after a measured failure.
Initially cap catch-up at eight outer steps per rendered frame and discard excess elapsed time explicitly.
After background suspension clear the accumulator; never integrate a giant dt or seconds of catch-up.
Display the latest validated scene; add no second node smoothing/interpolation stage initially.

Sleep interacting islands after a trial 0.3 seconds with max speed below 0.5 world units/s and step movement below 0.01 units.
Also require stable inputs and no unresolved movable collision making progress; raw force need not be zero at constrained equilibrium.
Diagnosed infeasible lower-priority constraints and stationary pin conflicts must not force an infinite tick loop.
Cancel the animation callback when all islands sleep; route work must stop too.
Wake on new manipulation, content/size/topology/mode/order edits, pin release, or contact with an awake island.
Undo, Redo, history checkout, open, external replacement, zoom, focus, and late open-time measurement install/rest on exact positions asleep.
Only a subsequent actual edit or awake contact may wake a restored snapshot; do not autoresimulate Undo/Redo.
**VALIDATION GATE G05:** prove sleep under conflicting preferences and repeatability for identical tick-indexed inputs.

## 7. Tree routing, crossings, and rendering

This section is an **ENGINEERING PROPOSAL** built on the inspected existing router and SVG renderer.
Maintain three separate representations: continuous logical shaft, visible gapped fragments, and generous pick geometry.
Graph constructs a single straight shaft and arrowhead directly; instrument zero calls to Tree routing for Graph edges.
Tree geometry consumes the exact displayed boxes and never moves nodes or changes relationships.
Nearby objects of other groups and offscreen objects remain obstacles.

### 7.1 Retain, repair, then improve

Update the obstacle index for moved/resized boxes and invalidate incident ports plus routes intersecting swept old/new bounds.
Retain and reattach a previous route only after validating every segment, curve envelope, and arrowhead against the current scene.
Safety repair bypasses cache age and quality thresholds; a route valid last frame is not automatically valid now.
Try a direct clear path, then extend the current visibility search for dirty Tree edges.
Keep Dijkstra first; A* is justified only if profiling shows search expansion is material.
If bend costs depend on incoming direction, search state must carry that direction; vertex-only best cost is insufficient.
The current obstacle sets 8/24/64/128 are search heuristics, not completeness or correctness limits.
Validate candidates against the complete obstacle index, add omitted blockers, and expand beyond 128 when required.
Bound per-frame quality work separately from mandatory safety work and record budget overruns honestly.
An unsafe retained path cannot be a budget fallback; search exhaustion is not proof that no path exists.
For inaccessible endpoints or exhausted safe search, propose temporarily omitting the unsafe shaft while preserving selected edge identity.
Do not draw through objects and label it obstacle avoidance; expose blocked geometry for diagnosis and subsequent repair.
**VALIDATION GATE G06:** review this exceptional missing-shaft display and prove full-scene clearance on more-than-128-obstacle fixtures.
Normal routed edges retain continuous hit geometry; truly unavailable routes need a selected-edge affordance, not fabricated geometry.

Reuse quadratic corner smoothing with conservative chord-error clearance, including stroke radius and arrowhead envelope.
For a quadratic, deviation from the same-parameter chord is bounded by ½|P1−(P0+P2)/2|.
Subdivide to tighten bounds; reduce trim size or retain the validated polyline when smoothing fails clearance.
Sparse point samples do not establish clearance, and round SVG joins alone do not validate the centerline.
Do not morph routes through obstacles; prefer same-corridor repair and immediate safe switching initially.

### 7.2 Ports and route separation

Remember source/target side and slot identities while the scene moves; downward Tree ports are preferences, not mandatory ports.
Within a side, preserve slot order, insert new edges deterministically, and spread ports across the usable boundary.
Resize moves existing slots on that side before switching sides; tiny neighbor-angle changes must not reorder all slots.
When a small node has many ports, compress spacing or use another side; no arbitrary degree cap is introduced.
Graph ports remain on facing boundary regions and every resulting shaft stays straight.
Port bookkeeping is not Graph node-order preservation.
For shared Tree corridors, assign stable signed lane slots and validate offset joins, tapers, smoothing, and arrowheads.
Reuse vacant slots before recentering every route; shrink offsets or reroute if a corridor becomes too narrow.
Graph never inherits lane offsets, kinks, or Tree route memory after switching mode.

### 7.3 Crossing gaps and 30-degree eligibility

Detect crossings on final displayed geometry after port/lane/smoothing changes, with conservative curve flattening.
Use a segment-bounds index; distinguish true crossings from shared endpoints, endpoint fans, and collinear overlap.
The smaller tangent angle is θ = acos(|u·v|/(|u||v|)), clamped numerically to 0–90 degrees.
Compute eligibility from base routes before crossing-specific deformation to avoid self-toggling classification.
Choose gap ownership deterministically from immutable edge IDs and retain crossing identity as it moves.
Selection, hover, input array order, and new frames must not flip which arrow has the gap.
Cut arc-length intervals from visible shafts, merge nearby intervals, and protect arrowheads/short shafts.
Use transparent missing geometry, never background-colored erasers or jump-over bridges.
Initial ordinary gaps of 4–8 CSS pixels are tuning proposals; angle-aware length grows roughly as 1/sin(θ), then must be capped.
Near-collinear overlap needs permitted port/lane/routing remedies, not deletion of nearly an entire shaft.
At 90 degrees, retain straight local segments and a small gap only.

A necessary Tree adjustment is eligible only when base θ < 30 degrees; mixed crossings may adjust only the Tree edge.
First try stable ports and ordinary valid corridor choices; eligibility alone never demands a bend.
One trial amplitude is Amax·smoothstep(clamp((30−θ)/δ,0,1)) multiplied by an independently assessed necessity factor.
Amplitude must be exactly zero at and above 30 degrees; hysteresis may retain identity but cannot extend eligibility.
Revalidate adjusted routes for obstacles, endpoints, arrowheads, and newly introduced crossings.
If adjustment fails, retain the safe base route and gap treatment; never create an orthogonal bump.
**VALIDATION GATE G07:** sweep 29/30/31/90 degrees while nodes move and check continuity, necessity, and stable gap ownership.

### 7.4 Picking, zoom, and dirty work

Feed existing `hitArrow` the full continuous final shaft, not visible fragments, retaining its 6-screen-pixel tolerance initially.
Gap centers must remain selectable; arrowhead preference and object/handle priority retain existing behavior.
A separate transparent SVG stroke is optional if needed; do not replace working geometry picking gratuitously.
Prefer one compound visible path per edge rather than one DOM node per fragment.
Proposed detail tiers: full at zoom ≥0.5, reduced at 0.2–0.5, minimal below 0.2, with boundary hysteresis.
Keep selected/hovered arrows legible and pickable; distant simplification cannot turn a Tree detour into an obstructed chord.
Zoom changes screen-sized paint/hit geometry; pan changes culling/transforms, not route search or physics.
If stroke scaling changes obstacle envelopes, invalidate clearance checks explicitly.
Obstacle removal queues one bounded quality reconsideration after settling, not indefinite age polling.
Undo/Escape/reopen rebuild derived caches without generating history entries or waking layout.
Local Graph's derived navigation view gets an explicit routing policy argument and remains separate from editable Graph mode.

## 8. Transactions, immediate release durability, and undo

**CONFIRMED D36:** persist a released drag immediately and keep subsequent settling in its single undo action.
Before-release previews may be transient; waiting until sleep to create the action is explicitly rejected.
The following mechanics are **ENGINEERING PROPOSALS** implementing that decision.

### 8.1 State and release protocol

Documents owns committed Board, current display overlay, solver state, and transaction state independently of Canvas lifetime.
At drag start capture all scope positions and Tree order, including unrelated groups that physics may later push.
A scope pose snapshot is sufficient; do not duplicate text/image payloads or snapshot an obsolete whole document.
Keep load epoch, transaction ID, baseline generation, active input pane, pin set, and affected IDs.
Before release, publish previews only inside the renderer; all panes of the scope see the same overlay.
Pointer capture maintains input delivery; pointercancel/Escape before release discards the entire overlay and creates no history entry.

On release, freeze topology, mode, deliberate order, and current actual positions into one ordinary board action.
Topology/mode/paste commands commit their valid structural result once at their own action boundary, then use the same position-only settling contract.
Call the existing main commit path with a new layout-transaction descriptor; main returns the accepted history frame identity.
Start history persistence and an immediate file save rather than the ordinary delayed debounce alone.
Release the pins and continue the same engine; settling can change only positions, not order, mode, content, or topology.
While release acknowledgement is pending, keep only the latest pose locally; never send amendments without an accepted frame.
No-op release creates no history entry unless release actually initiates meaningful movement that must be recorded.
If release is a no-op, do not wake a previously sleeping strained arrangement merely because it was clicked.
If the release board is unchanged, main must return an explicit no-change acknowledgement without an amendable frame binding.
Never reuse the preceding action's frame as the new drag's pose target merely because `history.record` skipped an identical board.
If already-active dynamics subsequently produce a changed pose, publish the first changed pose as this transaction's ordinary action immediately, obtain its fresh frame acknowledgement, and only then amend it.
No changed released state may be held until sleep; an actually unchanged state needs neither a redundant file write nor mutation of earlier history.

Add a narrow `layoutPose` update variant to `EditorUpdate` and a history-session method for bounded pose amendment.
Each request carries document identity, scope, load epoch, transaction ID, frame ID, expected committed generation, and increasing pose sequence.
The payload contains only finite, legal x/y values for IDs existing in that scope/frame, including newly affected neighbors.
Validate everything in main; no payload field may change box dimensions/text, arrows, modes, Tree order, or board version.
Accept only the currently open transaction on the current history tip with compatible generation and scope.
Reject stale, out-of-order, wrong-scope, post-Undo, post-reload, and post-finish messages without reopening a transaction.
An identical repeated sequence returns an idempotent acknowledgement without another write; each accepted acknowledgement advances the expected generation.
Make release retry and finish retry idempotent using the same transaction/frame identity.

Persist a complete cumulative changed-position overlay for the frame, not a succession of deltas that can be applied twice.
Coalesce to the latest pose, initially requesting checkpoints at most every 100 ms; actual durability depends on storage progress.
Use periodic latest-state checkpoints, not a trailing debounce that never saves during sustained movement.
Each accepted pose updates main's effective Board and its save queue without appending a new history action.
The release save bypasses this throttle; sleep, Save, close, and conflicting edits flush the newest pose immediately.
Keep at most one amendment in flight plus one latest pending pose; this bounds memory and stale work.
At sleep, send the final pose and seal the frame; routes remain derived and generate no history or file writes.
**VALIDATION GATE G08:** prove that the new pose method and IPC protocol preserve exactly one action under races and retries.

### 8.2 Mutable pose overlays and history reconstruction

**RESEARCH FACT:** pose storage and `withPose`/`posedFrame` exist, but no current writer establishes this contract.
Inspect their exact keys and reconstruction semantics before implementing the new method; do not assume frame-local mutability already works.
Use a versioned layout binding record linking the open transaction, frame, scope, latest pose sequence, and sealed/open state.
Update the pose row and its layout binding record in one SQLite transaction; a rejected update must modify neither.
The immutable frame content fixes topology/order/content; its pose overlay may change only while that frame is the active tip.
The effective frame is its base snapshot/delta reconstruction plus its latest valid pose overlay.
Undo's predecessor must remain immutable; Redo resolves the final effective pose of the action, never a simulation replay.
Before appending any later action, seal the current pose and carry its coordinates into the next immutable delta/baseline.
All history readers, exports, snapshot materializers, and differences must agree whether they operate on raw or effective frames.
The existing append path uses `this.pose ? difference(this.immutableBoard, board) : visible` because parent reconstruction ignores mutable pose.
Preserve that invariant: diff the next complete board against the immutable parent so the next delta includes the settled coordinates.
Simply diffing against posed `lastBoard` without materializing the parent would omit those coordinates and corrupt later reconstruction.
Do not rewrite old parents to solve this; use the existing carry-forward behavior and test it through several subsequent actions.
Never apply a historical pose globally to later unrelated frames.
If current pose storage cannot isolate frames safely, add the smallest versioned frame-scoped table/API instead of reusing it incorrectly.
History UI may show the open action's latest pose; old frames cannot mutate when current physics runs.
Existing `mark()` captures a pose BLOB: checkpoint/seal before marking and preserve that frozen copy, rather than referencing mutable head pose.
Extend and test existing markers/bookmarks and every `posedFrame` consumer; do not replace the history system wholesale.
On recovery, an open layout binding becomes sealed at its latest durable pose, asleep; it does not restart a solver.

### 8.3 Interruptions and barriers

| Event | Required/proposed handling |
| --- | --- |
| New drag, topology edit, mode switch, paste, AI action | Freeze latest accepted positions, flush/seal prior pose, then start a new transaction. |
| Escape/pointercancel before committed release | Restore whole scope pose/order baseline, release pins, cancel callbacks; no undo entry. |
| Escape after committed release | Freeze/checkpoint/seal settling; do not erase the saved action. Revert through normal Board Undo. |
| Board Undo while settling | Flush/seal latest pose, then undo that same frame, not the preceding action; restore asleep. |
| Board Undo while still held | Cancel transient drag, then apply the existing board-Undo command consistently; Escape is cancel-only. |
| Redo | Finish any pending action first; obey normal branch invalidation; install recorded positions asleep. |
| Explicit Save while held | End the gesture, commit current accepted positions once, seal and flush; later input starts another action. |
| Explicit Save while settling | Freeze current arrangement, send final pose, seal and await file/history durability acknowledgement. |
| Last view close/app quit | Reuse `prepareLeave`; finish text/layout, await flush, retain dirty/open state if save fails. |
| One pane closes | Cancel its still-held input; retain a released runtime while other panes use the scope. |
| Last visible view/background | Cancel interrupted held input or freeze/flush released settling; no dependence on background animation callbacks. |
| External replacement/history checkout | Invalidate epoch and queued poses before installing replacement; preserve unresolved local state through conflict handling. |

Snapshots install exact geometry asleep; a Save may intentionally preserve a mid-settle, imperfectly tidy arrangement.
An external content update cannot be overwritten by an old whole-board preview snapshot.
Documents applies scope-local patches to the latest compatible document and serializes shared history writes.
Before another scope appends a document-wide action, seal any open pose frame whose history tip would otherwise become stale.
No cross-window solver lease or preview IPC is needed; the new IPC carries durable amendments, not multi-window display previews.

### 8.4 Durability and recovery boundaries

Before release, renderer/app crash may lose the held preview; this is permitted and must not be described as autosaved.
After release, saving starts immediately; an IPC acceptance or save scheduling event is not a durable acknowledgement.
A crash before release-save acknowledgement may recover the previous durable state or the newly completed release, depending on completed writes.
After acknowledged release durability, recovery must retain at least the released arrangement and its single history action.
Settling can recover to the latest durable pose, potentially behind the most recent displayed frame by the bounded write interval.
After explicit Save/close acknowledgement, the latest flushed pose must recover exactly, asleep.
**RESEARCH FACT:** SQLite transaction atomicity does not atomically include the separate JSON board file.
Track the saved file's effective frame/pose identity in versioned recovery metadata and retain pending-save identity until replacement succeeds.
Use the existing atomic file replacement path if verified; otherwise implement temp-write/flush/replace with platform-specific durability checks.
On startup compare effective history state with the last acknowledged file state before accepting further writes.
Replay a pending save only if file identity/content still matches the expected predecessor; preserve a conflicting external file instead of overwriting it.
Save failure keeps the action dirty and retryable; it does not append another frame or falsely report success.
**VALIDATION GATE G09:** fault injection between history, pose-marker, file replacement, and acknowledgement must establish the actual recovery contract.

### 8.5 Text editing and resize interleaving

Preserve the existing native contenteditable undo and `textEdit` update/finish protocol; physics frames are never text edits.
Entering text editing first seals released layout activity so later native changes cannot amend a now-nontip layout frame.
During typing, pin the edited top-left anchor and keep immediate neighbor motion in a position-only overlay.
Native text updates continue recording as they do now, using committed geometry, without replacing contenteditable DOM.
Rebase each content update onto the latest materialized pose before appending its history frame; stale full-board coordinates from a typing draft must not overwrite a just-acknowledged pose.
Bind neighbor geometry to the actual acknowledged text history frame using the same guarded pose method; add no extra layout undo entry.
Current native changes record history; before the next text update advances the head, checkpoint/seal its preceding geometry binding.
Carry the current pose through the existing immutable-parent delta rule and bind later geometry to the newly acknowledged text frame.
Do not assume text grouping exists: preserve the exact existing protocol and verify whether any caller amends rather than advances frames.
Keep native typing immediate in a local draft while ordered history/IPC work proceeds; acknowledgements must not replace DOM or lose input.
Native text Undo/Redo sends its resulting content through that protocol after checkpointing preceding geometry; it is never Board Undo.
Text finish, Save, and close flush geometry on the same text frame; pose updates cannot modify text or native undo grouping.
Unsent geometry can still be lost on crash; use the same bounded checkpoint and durable-acknowledgement distinction as drag settling.
Resize is a held geometry gesture: release fixes dimensions in its action, then position-only neighbor settling amends that action.
**VALIDATION GATE G10:** verify the actual text-frame lifecycle, native Undo, generation transitions, measurements, and Save during typing.

## 9. v2 serialization, authorized migration, and all writers

All mechanisms here are **ENGINEERING PROPOSALS** implementing confirmed migration decisions D30–D32.
Use `schemaVersion: 2` with the existing boxes/arrows/trees containers and section 4's explicit component/order contract.
Retain a separate unchanged v1 structural decoder and validator; v2 uses its own generated closed schema.
An optional extra v1 property would still be rejected by old closed validators; calling it compatible would be false.
Old binaries cannot edit v2; there is no automatic lossless downgrade because v1 lacks the deliberate-order contract.
Nested board decoding, validation, serialization, and migration use the same version policy recursively.
Inspect whether nested boards repeat the discriminator and encode that consistently; do not silently leave nested v1 islands in active v2 state.

### 9.1 Deterministic legacy repair

Run destructive repair only on explicitly identified v1 file load, legacy import activation, or restoration of legacy history into editing.
Never run repair on ordinary `EditorUpdate`, new commands, v2 open, or pose updates.
Decode structurally first; preserve the unmodified source bytes/history before writing a converted file.
Current inspected legacy layout labels are inactive, so their connected groups become Trees, not Graphs.
For a genuinely active mode from another supported format, require explicit version-aware evidence; do not infer activity from a label alone.

1. Build stable node/edge indexes and initial weak components; preserve object positions exactly.
2. For every reverse pair, keep the lexicographically smaller arrow ID and remove its opposite; record IDs and reason.
3. Sort DFS roots by node ID and each outgoing adjacency by target ID then arrow ID.
4. Run directed DFS with white/gray/black colors; remove every edge to a gray ancestor and retain tree/forward/cross edges.
5. Use an explicit stack if necessary for large boards; do not impose the 300-node target as a recursion or product cap.
6. Verify the retained graph is acyclic, recompute weak components, assign Tree metadata, and drop singleton metadata.
7. Seed Tree order deterministically from saved x/ID; retain exact positions and start asleep.
8. Produce a nonblocking migration summary listing removed arrow IDs/reasons and the preserved source backup location.

Sorted DFS is O(V + E) after sorting; it avoids a dense-graph reachability search for every candidate edge.
It does not minimize removed edges or optimize visual meaning; that selection is an engineering policy, not a mathematical optimality claim.
Repair is deterministic under input-array permutation and idempotent at the version boundary: converted v2 never repairs again.
Structural corruption already rejected by v1 parsing is not silently authorized for unrelated destructive cleanup.
No additional approval, mandatory Save As, or inactive-cycle gate is required for the approved legacy deletions.

### 9.2 First write, history versions, and rollback

Open a migration candidate without immediate disk rewrite or layout motion; write v2 through normal Save/first user-edit persistence.
Before the first in-place v2 write, retain the original v1 bytes as a nonclobbering backup and preserve its history.
Use SQLite's supported backup/snapshot mechanism if copying a live store; copying only a live database file can miss WAL data.
Report backup/write failure accurately and leave the source intact; no special approval flow is part of this safety measure.
Create a full v2 history baseline with explicit format identity, never an unversioned v2 delta on a v1 base.
Keep v1 history chains immutable and decode them under their original schema before any editable-state migration.
Use a versioned history namespace/store or explicit format envelopes so old binaries cannot reinterpret new pose markers/deltas.
Choose the smallest compatible storage change after G01 inspection, documenting actual keys and old-reader behavior in the implementation PR.
Read-only legacy history shows the recorded arrows unchanged; restoring it to editing runs the authorized migration once on the copy.
Migration is a format boundary, not an ordinary Undo action that reinstalls invalid active v1 topology.
Rollback to an old binary requires the preserved v1 source/history, not pretending a v2 file can be downgraded losslessly.

### 9.3 Writer and import inventory

Update the board serializer, generated validators, validator declarations, CLI `board:validate`, and any documented agent write format together.
Update commands, AI accepted edits, clipboard, nested-board editing, imports/exports, external-file reload, history restore, and every full-board writer.
An active v2 document must reject a v1 editor/AI replacement or unknown-version payload; do not interpret it as a new migration request.
Version checking occurs before normalization or destructive conversion, preventing accidental deletion of legitimate new Graph cycles.
At import boundaries explicitly distinguish legacy external content from stale updates to an already active document.
Complete component copies retain mode/order; partial copies provisionally retain source mode on each copied connected piece.
Remap node/arrow/component IDs and every order reference; recompute roots, restrict children, and seed any newly exposed roots by x/ID.
Single copied nodes become ordinary; no pasted edge reconnects to destination objects implicitly.
**VALIDATION GATE G11:** complete a writer call-site inventory before enabling v2 writes, including agent tooling and history serializers.

## 10. Alternatives, dependencies, and licensing

Capabilities and licenses below are **RESEARCH FACTS** from the primary sources in section 15.
Recommendations are **ENGINEERING PROPOSALS**; no dependency is installed or selected by this document.

| Candidate | Useful capabilities | Mismatch/cost and decision |
| --- | --- | --- |
| Custom TS engine + existing router | Existing geometry, rectangle index, visibility search, quadratic validation, SVG/picking integration. | Own stability/contact tests, but smallest complete integration. Default. |
| d3-force v3, ISC [S01–S03] | Force hooks, ticks, pins, deterministic random source. | Stock links have degree-dependent strength and endpoint bias; collision is circular/soft. Replacing links, collision, cooling, and constraints leaves little benefit. |
| WebCola, MIT [S04] | Rectangle overlap and separation constraints, stress optimization, flow layout. | Different motion objective; disconnected packing and finite fixed-node projection weights require changes. Comparison prototype only if custom solver fails. |
| libavoid, LGPL-2.1-or-later [S05] | Interactive polyline/orthogonal obstacle routing, transactions, A*. | Strong replacement candidate only after reproducible custom-router failure; C++/WASM packaging and LGPL obligations require review. |
| elkjs, EPL-2.0 OR GPL-3.0-or-later [S06] | Layered layout, ports, workers. | Does not establish a retained routing-only solution for authoritative moving positions; do not substitute global layered layout. |
| Graphviz, EPL-2.0 [S07] | Splines/polyline and supplied-position routing via `nop2`/`neato -n2`. | Existing-position support is real, but not a guarantee of live incremental stability, ports, or gaps; packaging offers no demonstrated benefit. |
| RBush, MIT [S08] | Dynamic rectangle R-tree. | Existing index first; adopt only if measured update/query behavior warrants it. |
| Canvas/OffscreenCanvas/worker [S09–S10] | Batched painting and worker-capable APIs. | Replaces DOM/picking/accessibility or adds stale-result coordination; only after profiling isolates that bottleneck. |

For d3 links, default strength is 1/min(deg(source),deg(target)) and target correction bias is deg(source)/(deg(source)+deg(target)).
Setting constant strength removes only the first dependence, not the endpoint bias; stock behavior is not an equal-parent proof.
WebCola's finite fixed-node projection weight is not evidence of exact equality pins, and its packing conflicts with freely placed groups.
Reading Box2D/PBD/XPBD literature supports integration choices, not adoption of another engine or a convergence guarantee.
If any library spike is justified, pin the exact version and inventory its transitive licenses/notices before bundling.
ISC/MIT require preserving applicable notices; EPL/LGPL distribution obligations need distribution-specific review.
WASM is not an LGPL exemption; Embind introduces explicit object-lifetime and packaged-resource handling [S11].
libavoid headers mention commercial licensing, but that does not establish a currently available commercial offer.
Do not copy paper figures, article code, or source implementations merely because the ideas were researched.

## 11. Prototype workloads and numeric gates

**CONFIRMED D33:** approximately 40 nodes is typical and 300 is a target, not a hard limit.
Everything numerical below is an **ENGINEERING PROPOSAL / VALIDATION GATE G12**, unmeasured and subject to prototype review.
Reference hardware from inspection: Apple M4 arm64, 16 GiB, macOS 27.3.1, Node 24.18.0, npm 11.16.0.
Record the actual packaged Electron version, display refresh, zoom, DPR, build mode, seed, and workload with each result.

| Fixture | Nodes / edges | Required stress |
| --- | --- | --- |
| Typical tree | 40 / 39 | Unequal dimensions, long and wide branches, repeated parent dragging. |
| Typical DAG | 40 / 60 and 120 | Diamonds, shared descendants, unequal path lengths, conflicting local order. |
| Typical Graph | 40 / 40 and 120 | Cycles, straight-edge obstacles, high-degree ports. |
| Target sparse | 300 / 299 and 450 | Tree chains/stars, Graph chains/loops, separate nearby components. |
| Target shared/cyclic | 300 / 900 | DAG sharing and Graph cycles, crossings, rapid resize, moving obstacles. |
| Dense stress | 300 / 1,800 and 3,000 | Route corridors, segment-index degeneration, checkpoint size and DOM fragments. |
| Adverse complexity | 300 / up to 44,850 | Near-complete acyclic orientation; characterize degradation, not a 60-fps promise. |
| Routing adversary | 300 objects, >128 relevant blockers | Long routes, offscreen blockers, other-group blockers, closing corridors. |
| Mixed board | Several 40-node groups totaling 300 | Cross-group repulsion, transaction capture, mode-specific edges and sleep. |

At 300 nodes there are 44,850 unordered node pairs; allowed edges can reach that count even for an acyclic orientation.
At 44,850 edges, naive edge-pair crossing checks exceed one billion pairs; no library comparison removes that complexity.
Use active-region box/segment indexing, cached adjacency/order, and dirty-route updates; dense overlap still degenerates.
Do not hide edges, impose a new cap, or silently change physics to claim target compliance.

| Trial metric | Initial gate and interpretation |
| --- | --- |
| Active presentation at 60 Hz | p95 frame work ≤16.7 ms on primary 300/≤900 fixtures; report p99 and worst stalls. |
| Physics portion | p95 ≤4 ms on primary fixtures; count substeps, candidate contacts, projections, fallback rate. |
| Routing/crossing portion | p95 ≤4 ms on primary fixtures; report urgent repair overruns separately from quality work. |
| Pointer fidelity | Exactly the intended legal transform in state; rendered deviation ≤0.5 CSS px as an instrumentation tolerance. |
| Ordinary settling | Trial p95 ≤600 ms after typical releases; investigate cases >1.5 s without hiding them by premature sleep. |
| Small bounce | Trial overshoot <5% of induced travel in isolated calibration; inspect full-network behavior visually. |
| Collision residual | ≤0.05 world units numerical penetration in feasible settled fixtures; pinned/bounded infeasibility explicitly counted. |
| Release persistence | No settle-dependent delay; trial p95 durable acknowledgement ≤150 ms on local storage, with failures/stalls reported. |
| Pose checkpointing | Request latest state every eligible 100 ms, one in flight; record actual durable lag, not just send cadence. |
| Idle | Zero solver ticks, route searches, periodic layout saves, or layout animation callbacks after sealing/sleep. |

Use recorded tick-indexed inputs for repeatable solver tests; no claim of bitwise equality across JavaScript engines.
Measure 30/60/120-Hz presentation, stalls, background/resume, zoom 1/0.5/0.2/0.05, and actual DPR.
Collect route segment/crossing counts, dirty fraction, obstacle expansion, side/port/gap flips, allocations, GC, DOM paint, and save latency.
Warm up separately, run repeated fixed-duration traces, and report distributions plus raw artifacts; choose run count before comparing variants.
Separate solver-only timings from packaged renderer timings; do not infer browser performance from a Node microbenchmark.
Failure changes the implementation or proposed envelope after review; it does not retroactively become a passing benchmark.

## 12. Acceptance suite

These are required future checks, not results. A-IDs cover the confirmed D-IDs and the named engineering proposals.
Tests should assert behavior at shared boundaries rather than mirror every helper implementation.

| ID | Scenario and required evidence |
| --- | --- |
| A01 | Ordinary connect creates Graph; arrow edits alone change relationships; drag preserves exact edge IDs/endpoints. |
| A02 | Ordinary-to-Tree joins Tree in either direction; Tree→Graph merge becomes Tree if acyclic; Graph→Tree becomes Graph. |
| A03 | Both modes reject self/duplicate/reverse edges atomically; Tree cycle/merge/conversion returns a real loop witness; Graph longer cycles survive. |
| A04 | Partial-object selection cannot switch mode; all objects can, without arrows selected; camera/selection remain identical. |
| A05 | Delete a parent and a bridge edge: descendants remain, pieces retain mode, singleton metadata disappears. |
| A06 | One/multiple held nodes track exactly; free neighbors separate; overlapping pins and finite-bound infeasibility remain explicit. |
| A07 | Variable-size diamond and unequal-depth DAG show local spacing and immediate-box-span preference, without duplicate nodes or rank rows. |
| A08 | Repeated shared-child dragging updates every parent list from one position, persists intentional order, relaxes gaps, and never alters topology. |
| A09 | Isolated equal-parent fixture matches equilibrium average within declared tolerance; full solver transmits P→C→free Q and descendant motion reciprocally. |
| A10 | Drag A in A→B→C→A: B/C respond independently; Graph has no order/router calls; interior obstruction reacts on obstacle and both endpoints. |
| A11 | Small-bounce settling, long chain/high degree, repeated input, and infeasible preferences stop all idle work; restore never wakes itself. |
| A12 | Rapid text/image size changes hold edited anchor, update neighbors immediately, preserve native text undo, and never duplicate layout undo entries. |
| A13 | Nearby independent groups repel, far ones remain unchanged, and pushed groups do not return to an origin. |
| A14 | Every displayed Tree stroke/head passes independent obstacle checking, including >128 blockers; Graph remains straight after mode switches. |
| A15 | Ports/route sides/lanes remain stable during small movement, resize, and edge insertion; narrow corridors use valid routes or explicit blocked state. |
| A16 | Stable gap ownership; transparent gaps in both modes; 29/30/31/90-degree sweep respects necessary-only Tree adjustment and zero amplitude ≥30. |
| A17 | Gap centers and distant arrows remain pickable; LOD preserves safe routes and selected edges; no endpoint-drag handles appear. |
| A18 | Release records/saves before sleep; hundreds of pose samples remain one action; Undo/Redo restore all neighbors and Tree order; pre-release Escape writes nothing. |
| A19 | Save/close/new action/marker during settling flush and seal; nested panes share one owner; restored positions remain exact and asleep. |
| A20 | Kill renderer/main at release, checkpoint, file-replace, and acknowledgement boundaries; recover latest durable pose without duplicate frames or false Save success. |
| A21 | Inactive legacy groups migrate to Tree; reverse/long cycles repaired deterministically under permutation, exact positions preserved, source backup retained, v2 idempotent. |
| A22 | Clipboard subsets/full groups/nested boards remap order correctly; AI/editor version downgrades reject; normal Graph cycles never enter legacy repair. |
| A23 | Report all declared 40/300 density fixtures, rendering/physics/save distributions and idle counters; no unsupported performance claims. |
| A24 | Reviewed task-branch changes contain no implementation comments, only relevant tests ran, and verified variation app plus zip match the tested revision. |

History-specific regression fixtures must include pose→next immutable delta→another delta, Undo/Redo, history relaunch, and frozen marker poses.
Include an unchanged release followed by residual motion: it must create its own first changed frame and never amend the previous unrelated action.
Also reject content injection through pose payloads, wrong-scope IDs, illegal coordinates, stale generations, late sequences, and duplicated release requests.
Check independent topology/clearance oracles on small fixtures so solver/router tests do not validate themselves using the same faulty helper.

## 13. Seven PR-sized phases

The sequence below is a future implementation workflow; no branch, build, or PR exists for this document.
Each phase lists commit-sized work, existing/new file targets, focused validation, dependencies, acceptance, and rollback.
Use a dedicated task branch and the user's current coordinator/model instructions; do not invent a new agent workflow.
All implementation code follows the user's no-comments rule; explain invariants in names, tests, and review text instead.

### Phase 1 — Measured prototype and persistence spike

Depends on: this plan and a fresh baseline check; blocks production integration.
Commit 1: create deterministic difficult fixtures and a pure reciprocal solver prototype, including measured variable rectangles.
Commit 2: prototype shared-order priority, straight-segment contact, sleep, and existing-router full-scene validation.
Commit 3: inspect pose/append/marker/text lifecycles and spike one release plus repeated guarded amendments in isolated test storage.
Existing targets: read `geometry.ts`, `arrow-routing.ts`, `board-history.ts`, `history-session.ts`, Documents and text callers before edits.
New targets: `src/shared/layout-physics.ts`, `tests/unit/layout-physics.test.ts`, `tests/unit/layout-prototype.test.ts`, `tests/fixtures/layout/`.
Keep any visual harness in session-specific scratch until needed; do not add a permanent demo product surface.
Run: `npx vitest run tests/unit/layout-physics.test.ts tests/unit/layout-prototype.test.ts tests/unit/arrow-routing.test.ts tests/unit/board-history.test.ts`.
Acceptance: A06–A11 prototypes, A14 adversary, G01–G05 and G08 feasibility; record actual metrics against section 11.
Rollback: remove isolated prototype commits/flag without changing board files or default application behavior.

### Phase 2 — Versioned model, shared topology, and legacy migration

Depends on: Phase 1's workable order model and inspected history/version boundaries.
Commit 1: add v2 schema/model and generated validator while preserving v1 decoding; add explicit migration entry points.
Commit 2: implement sorted-DFS repair, deterministic component/mode/order normalization, and common command preflight.
Commit 3: update clipboard, AI/tool writers, CLI validation, nested scopes, history version envelopes, and source backup path together.
Existing targets: `src/shared/board.ts`, `commands.ts`, `board-clipboard.ts`, `src/main/codex-chat-edits.ts`, `board-file.ts`, history modules, validator generator.
New targets: `src/shared/board-topology.ts`, `schema/whiteboard-v2.schema.json`, generated `whiteboard-v2.validator.js/.d.ts`, `tests/unit/board-topology.test.ts`.
Run: `npx vitest run tests/unit/board.test.ts tests/unit/commands.test.ts tests/unit/board-topology.test.ts tests/unit/board-clipboard.test.ts tests/unit/codex-chat-edits.test.ts tests/files/board-file.test.ts`.
Also run the updated validator generator and `npm run board:validate -- <explicit-v1-or-v2-fixture>` after checking that script's argument contract.
Acceptance: A01–A05, A21–A22, G11; all writers identified and old snapshots remain readable.
Rollback: keep feature activation off; stop new v2 writes; preserve converted files and use original backups for old-binary recovery, never silently downgrade.

### Phase 3 — Production solver and shared Documents runtime

Depends on: Phases 1–2; runtime can remain disabled until durable release integration lands.
Commit 1: complete deterministic forces, box contacts, bounded infeasibility diagnostics, order subset, and spatial discovery.
Commit 2: add fixed stepping, stiffness substeps, exact pins, active-island sleep, and measurement invalidation.
Commit 3: wire one runtime per token/path to Documents with shared renderer overlays and epoch cancellation.
Existing targets: `geometry.ts`, `src/renderer/documents.ts`, `editor/layout.ts`, `editor/gestures.ts`, `components/Canvas.tsx`.
New targets: `src/renderer/editor/layout-runtime.ts`, `tests/unit/layout-runtime.test.ts`; retain/extend Phase 1 physics tests.
Run: `npx vitest run tests/unit/layout-physics.test.ts tests/unit/layout-runtime.test.ts tests/unit/geometry.test.ts tests/unit/documents-subwindow.test.ts tests/unit/documents-workspace.test.ts`.
Acceptance: A06–A13, exact restored asleep state, no DOM reads in solver loops, no per-pane duplicate simulation.
Rollback: disable runtime adapter; persisted v2 remains readable; do not enable legacy application writes against v2 files.

### Phase 4 — Release persistence and same-frame pose amendments

Depends on: Phases 2–3 plus G01 spike evidence; required before any live feature delivery.
Commit 1: add guarded release binding and pose-write API; preserve immutable-parent delta carry-forward and frozen marker BLOBs.
Commit 2: add bounded checkpoint IPC, idempotency, generation/scope fences, effective-board updates, and immediate release save.
Commit 3: wire Save/close/Undo/new-action/text barriers and crash/file-history reconciliation with accurate acknowledgements.
Existing targets: `src/shared/ipc.ts`, `src/main/board-file.ts`, `board-history.ts`, `history-session.ts`, `index.ts`, Documents and Canvas.
New targets: `tests/unit/layout-history.test.ts`, `tests/files/layout-recovery.test.ts`; extend existing documents/history/file suites.
Run: `npx vitest run tests/unit/layout-history.test.ts tests/unit/board-history.test.ts tests/files/history-session.test.ts tests/files/board-file.test.ts tests/files/layout-recovery.test.ts`.
After packaging the test revision, run targeted `board-history.spec.ts`, `history-relaunch.spec.ts`, and `live-autosave.spec.ts` via `npx playwright test tests/e2e/<file>`.
Acceptance: A12, A18–A20; release survives completed durability acknowledgement before sleep; one action, preserved markers, no stale amendments.
Rollback: disable feature activation and pose writes together; retain new history readers/recovery and never fall back to final-only saving for an enabled feature.

### Phase 5 — Mode-aware routes, stable ports, gaps, and picking

Depends on: Phases 2–3; can proceed alongside Phase 4 with ownership separated by file.
Commit 1: introduce explicit editable Tree/Graph/projection routing policy and full-scene dirty validation beyond 128 obstacles.
Commit 2: implement stable ports, validated Tree lanes/corners, crossing identities, necessary-only sub-30-degree adjustment, and gap fragments.
Commit 3: preserve continuous picking and add measured LOD while retaining existing SVG/DOM rendering.
Existing targets: `arrow-routing.ts`, `geometry.ts`, `editor/viewport.ts`, `Canvas.tsx`, `LocalGraph.tsx`.
New targets: `src/shared/arrow-crossings.ts`, `tests/unit/arrow-crossings.test.ts`; extend existing routing tests.
Run: `npx vitest run tests/unit/geometry.test.ts tests/unit/arrow-routing.test.ts tests/unit/arrow-crossings.test.ts tests/unit/local-graph.test.ts`.
Packaged e2e: `npx playwright test tests/e2e/arrow-routing.spec.ts tests/e2e/local-graph.spec.ts`.
Acceptance: A14–A17, G06–G07; Graph router-call count zero, gap centers hit, no unsafe stale route presentation.
Rollback: keep new routing behind feature activation; reverting gaps alone cannot re-enable global routing for Graph.

### Phase 6 — Interaction integration and target profiling

Depends on: Phases 3–5; enable only on task-branch fixtures/copies until acceptance is complete.
Commit 1: finish mode controls, complete-selection eligibility, cycle highlighting, drag reorder, resize, and independent paste flows.
Commit 2: resolve measured hot paths and lifecycle failures; add only focused regression cases revealed by those failures.
Commit 3: record reproducible packaged 40/300-node traces, density envelope, diagnostics, and remaining limits.
Existing targets: Canvas, `CanvasControls.tsx`, Documents/runtime, viewport; optimize physics/router only where profiles point.
New targets: `tests/e2e/tree-graph.spec.ts`, `tests/fixtures/layout/` workload additions, `docs/tree-graph-validation.md` with actual results.
Run: `npm run typecheck`; targeted `npx playwright test tests/e2e/tree-graph.spec.ts tests/e2e/canvas-gestures.spec.ts tests/e2e/images.spec.ts tests/e2e/subboard-independence.spec.ts tests/e2e/workspace.spec.ts`.
Acceptance: A01–A23, G02–G12 resolved or explicitly documented as reviewed limitations; no fabricated numeric success.
Rollback: disable feature activation on the branch and keep readable v2/history support; preserve diagnostic fixtures for the next iteration.

### Phase 7 — Variation app, zip, and handoff

Depends on: Phase 6 evidence and relevant tests passing on the delivery revision.
Commit 1: finalize compatibility/recovery notes and exact release revision; review uncommitted/unrelated changes before packaging.
Commit 2: package, verify the variation identity, and record the artifact names/checksums and acceptance evidence.
Existing targets: `package.json`, `forge.config.mjs`, packaging helper only if necessary; do not alter unrelated app artifacts.
New targets: branch-named `whiteboard_<variation>.app`, `whiteboard_<variation>.zip`, and a short validation record; artifacts need not be committed.
Run `npm run package` serially, then targeted smoke flows against that actual packaged build; verify Forge's ad-hoc signing and zip integrity.
Deliver app and zip at the repository root, satisfying the requested `whiteboard_<variation>.app` naming and location.
Do not claim an unsupported `WHITEBOARD_E2E_BACKGROUND` option; the inspected e2e helper launches `out/Whiteboard-darwin-<arch>/Whiteboard.app`.
Acceptance: A24; launch the variation, load/save v2, verify immediate release persistence and exact reopen, and leave the ordinary installed app unchanged.
Rollback: keep ordinary app untouched; retire only task-created artifacts if authorized and preserve all user board/history data.

Package/e2e runs share output directories and must be serialized per checkout; the current Playwright setup already uses one worker.
The user's delivery rule applies after every code change: update the task branch's `whiteboard_<variation>.app` at the repository root and its packaged zip for each code-change iteration, not only in Phase 7.
Phase 7 is the final verified handoff; earlier phases still produce the required variation artifacts, with unfinished feature activation kept off where appropriate.
Target existing tests by filename and inspect assertions that may encode removed behavior before changing them.
Use session-specific scratch below the user's `~/tmp/blob/` project convention; do not rewrite unrelated test-harness temp handling.

## 14. Remaining gates and completion standard

No approval remains pending for legacy cycle deletion or immediate released-drag saving; those product decisions are settled.
G01/G08–G11 are source/integration checks: exact pose/delta/marker/text behavior, durable acknowledgements, recovery, and every writer.
G02 is the proposed shared-child ordering interaction; prototype it before committing the v2 order contract.
G03–G05 concern feasible contact handling, reciprocal endpoint degeneracies, stability, and sleep under conflict.
G06–G07 concern blocked-route presentation, full-scene clearance, and visually stable crossing treatment.
G12 is measured performance at stated densities; all current numbers are proposed gates, not passed results.
Completion requires the accepted model, focused tests, measured traces, compatibility/recovery evidence, and the requested variation artifacts.
This document completes planning only; no code, build, PR, benchmark result, or test-pass claim accompanies it.

## 15. Primary-source register and evidence limits

Research consulted official sources below; URLs establish the listed claims, not Whiteboard performance or acceptance.
Moving upstream branches must be pinned if code is later adopted; documentation availability is not a dependency recommendation.

| Source | Primary URL(s) and supported claim |
| --- | --- |
| S01 — d3 link | [v3.0.0 source](https://raw.githubusercontent.com/d3/d3-force/v3.0.0/src/link.js), [official documentation source](https://raw.githubusercontent.com/d3/d3/main/docs/d3-force/link.md): degree strength/bias, sequential anticipated-position correction; not equal-parent semantics. |
| S02 — d3 simulation/license | [simulation](https://raw.githubusercontent.com/d3/d3-force/v3.0.0/src/simulation.js), [ISC license](https://raw.githubusercontent.com/d3/d3-force/v3.0.0/LICENSE): pin/tick/cooling behavior and actual ISC terms, not MIT. |
| S03 — d3 collide | [collision implementation](https://raw.githubusercontent.com/d3/d3-force/v3.0.0/src/collide.js): circular soft collision and radius-weighted corrections, not rectangular hard contact. |
| S04 — WebCola | [official overview](https://ialab.it.monash.edu/webcola/), [layout source](https://raw.githubusercontent.com/tgdwyer/WebCola/master/src/layout.ts), [rectangle source](https://raw.githubusercontent.com/tgdwyer/WebCola/master/src/rectangle.ts), [MIT license](https://raw.githubusercontent.com/tgdwyer/WebCola/master/LICENSE): constraints, packing defaults, finite projection weights; no nb2 benchmark. |
| S05 — libavoid | [overview](https://www.adaptagrams.org/documentation/libavoid.html), [official router header](https://github.com/mjwybrow/adaptagrams/blob/master/cola/libavoid/router.h), [upstream](https://github.com/mjwybrow/adaptagrams): interactive polyline/orthogonal routing, transactions, LGPL-2.1-or-later terms; official WASM distribution not established. |
| S06 — elkjs | [official README](https://github.com/kieler/elkjs), [manifest](https://github.com/kieler/elkjs/blob/master/package.json): layered layout/ports/workers, Java/GWT build context, EPL-2.0 OR GPL-3.0-or-later; no proof of this routing-only contract. |
| S07 — Graphviz | [splines](https://graphviz.org/docs/attrs/splines/), [nop2](https://graphviz.org/docs/layouts/nop2/), [license](https://graphviz.org/license/): supplied-position edge layout and EPL-2.0; orthogonal port/label limitations and optional overlap changes matter. |
| S08 — RBush | [official repository/license](https://github.com/mourner/rbush): dynamic rectangle indexing and MIT terms; published synthetic results are not Whiteboard measurements. |
| S09 — SVG | [W3C pointer-events](https://www.w3.org/TR/SVG2/interact.html#PointerEventsProperty): continuous transparent stroke targets are possible; does not choose hit width or promise DOM performance. |
| S10 — Canvas | [WHATWG Canvas](https://html.spec.whatwg.org/multipage/canvas.html): Path2D, stroke picking, OffscreenCanvas and worker mechanisms, not a speed guarantee. |
| S11 — Embind | [official documentation](https://emscripten.org/docs/porting/connecting_cpp_and_javascript/embind.html): JS/C++ binding ownership and explicit deletion obligations; no libavoid wrapper or license exemption supplied. |
| S12 — Time scheduling | [original fixed-timestep article](https://gafferongames.com/post/fix_your_timestep/), [MDN requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame): bounded accumulation and background callback pauses; no automatic determinism/durability. |
| S13 — Box2D | [official simulation documentation](https://box2d.org/documentation/md_simulation.html): fixed stepping, substeps, damping approximation and sleep principles; Box2D is not selected or benchmarked here. |
| S14 — PBD/XPBD | [original PBD paper](https://matthias-research.github.io/pages/publications/posBasedDyn.pdf), [original XPBD paper](https://matthias-research.github.io/pages/publications/XPBD.pdf): projection and compliance/time-step concerns; no convergence proof for this proposed mixed-priority solver. |
| S15 — SQLite | [atomic commit](https://www.sqlite.org/atomiccommit.html), [online backup](https://www.sqlite.org/backup.html): database transaction/backup semantics; no automatic atomicity with a separate JSON file. |
| S16 — Graph algorithms | [Boost topological sort](https://www.boost.org/doc/libs/1_91_0/libs/graph/doc/topological_sort.html), [connected components](https://www.boost.org/doc/libs/latest/libs/graph/doc/html/graph/algorithms/connected_components/connected_components.html): DAG and O(V+E) traversal foundations; no Boost dependency or minimum-removal claim. |
| S17 — Pointer lifecycle | [MDN capture](https://developer.mozilla.org/en-US/docs/Web/API/Element/setPointerCapture), [pointercancel](https://developer.mozilla.org/en-US/docs/Web/API/Element/pointercancel_event): captured delivery and cancellation handling; product transaction semantics are proposed here. |

Repository facts in section 3 come from read-only inspection at the named commit, supplemented by the lead's pose/append/marker findings.
The numeric tuning, ordering policy, deterministic repair choice, serialization shape, and seven-phase sequence are this plan's proposals.
Source-backed mechanisms must still pass the acceptance suite in the actual packaged application before any result is reported as working.

