# Tree object overhaul — interaction discovery

## Requested outcome

- Replace the tree tool's current implementation with the guided Tree / free Graph behavior described in the linked plan, with interactions clarified before implementation.
- Reference read: `guided-tree-physics-cpje63wdtehi2pdy`, version 1, `plan.md`. This is an implementation proposal, not a runnable prototype or completed benchmark.
- Preserve current board contents, arrow relationships, whole-tree translation semantics and separate disconnected trees. The user explicitly superseded persistent per-node offsets: dragging supplies temporary force only, with normal physics after release and no remembered manual bias.
- Keep existing uncommitted work. No source implementation changes, migrations, installation or release during discovery.

## Reference requirements to retain

- Compact deterministic hierarchy seed; guided local relaxation without an initial random burst.
- Distinct Tree and Graph force policies; equal node mass; no global movement following a single dragged node.
- Top-down hierarchy and stable branch identity in Tree mode, with readable rectangle and connector clearances.
- Warm starts from displayed positions, monotonic settling, bounded work and no frames scheduled when idle.
- Mode switches preserve camera, selection and topology. Handle rapid edits, reduced motion, incomplete measurements and large groups explicitly.
- Validate intermediate displayed geometry, not just final targets, and use relevant tests and measured performance evidence.

## Confirmed interaction decisions — December 21, 20:06

1. **Whole tree:** selecting every text node is sufficient to move the whole tree; internal arrows follow automatically and need not be selected. No dedicated tree hit target, header, handle, modifier gesture or special whole-tree selection action.
2. **Partial/parent drag:** directly drag only selected nodes. A selected parent does not include unselected descendants, and there is no special branch-selection or branch-drag action. Unselected nodes may react through physics as described below; they do not inherit the pointer's translation.
3. **Relationships:** change only by editing arrows. Dropping onto another node never reparents or changes membership by itself.
4. **Drag memory:** no persistent manual offsets or retained directional bias. Treat manual dragging as temporary user force; resume normal physics after release. This overrides both the older offset preference and the linked plan's persistent-offset proposal.
5. **Settings:** Tree/Graph mode and spacing are global, as in the reference plan; do not introduce per-object layout controls.
6. **Creation:** with a node selected, Tab creates a child and Control+Tab creates a sibling. Enter continues to enter text editing. The user chose the child/sibling option but explicitly replaced its Enter binding with Control+Tab. For a node with multiple parents, let the user choose one existing parent for the sibling. Preserve existing text-editing/list keys while an editor is active; new nodes immediately enter text editing.
7. **During drag:** selected nodes remain exactly under the pointer. Nearby nodes react and make room, while the overall tree stays anchored. Resume normal physics on release with no retained offset or directional force. Distinct trees retain their existing force isolation.
8. **New connections:** connecting a new node to a tree with arrows adds it to the tree and updates physics automatically. An arrow between two existing trees merges them into one tree object.
9. **Topology:** multiple parents are allowed. Circular connections are allowed in Graph mode; Tree mode keeps its acyclic relationship rule. If circular connections exist, block the switch to Tree mode and identify those connections. Never remove or reverse edges to make the switch possible.
10. **Deletion and disconnected pieces:** deleting a parent removes only that selected node and its incident arrows, preserving descendants. Disconnected remaining pieces become separate trees. **An isolated single node becomes an ordinary object, not a one-node tree.** This explicitly overrides the older singleton-group behavior.
11. **Reopening:** save actual settled node positions, reopen from those positions and resume physics only as needed. This is warm-start state, never a remembered manual offset, target or directional force.

## Final interaction decisions — confirmed

- Parent centering: arithmetic average of direct-child centers, not the midpoint of the occupied span.
- Motion limits: use the linked plan’s acceleration and jerk limits for gentler starts/stops; this supersedes the prior no-acceleration-cap preference.
- Dragging past siblings: allow the new left-to-right order, without changing arrows or storing manual force offsets.
- Release: carry the drag’s measured momentum and then settle with damping and coherent motion limits.
- Creation focus: immediately start editing the new child/sibling.

## Implementation defaults and edge cases to document

- Preserve the current Tree-tool entry point for grouping an existing selection; partition disconnected components and leave isolated nodes loose. Do not auto-group arbitrary loose-to-loose connections unless explicitly invoked by tree creation.
- Node-creation keys apply to node-selection context, not active text editors, settings, chat or list indentation. Parent chooser cancellation creates nothing. Specify root/no-parent and multi-selection behavior before implementation.
- Keep the reference's Physics Tree default for missing preferences and explicit Ranked selection. No whole-tree handle or special selection interaction is to be added.
- Maintain ordinary undo semantics: one user gesture/edit, not one solver frame. Settled-position persistence must not create an endless autosave/history loop. Verify final drag/settle history transaction and native text undo coexist.
- Preserve existing pull/repulsion/minimum-force controls where meaningful; remove the persistent-offset force control. Distinguish sleep tolerance from required structural clearance.
- Warm-start mode changes from the current displayed positions, and show typed label content immediately while neighbors make room. These preserve editor context; do not introduce hidden per-mode manual offsets or delayed text feedback.
- An exact pointer pin may temporarily violate hierarchy/clearance. Keep unpinned output finite and stable, maintain attached connector endpoints, and resolve constraints after release. Document route fallback and any unavoidable temporary overlap instead of promising impossible clearance.
- Cover Local Graph, AI-created groups, history previews, clipboard, old files and nested boards with the same topology/layout policy.

## Technical questions to resolve before the implementation plan

- Global preference scope and Graph cycles are confirmed. File validity must be independent of whichever global layout preference happens to be active at read time. Choose a durable structural designation or topology-compatible document validation with separate interactive/layout rules; do not introduce per-object layout controls merely to solve this. Explicit Graph → Tree switches must preflight cycles and leave the preference untouched on failure. Opening/restoring a cyclic file under a pre-existing Tree preference requires an explicit non-destructive compatibility path.
- The reference asks for parent-to-child-span midpoint alignment; the existing requested behavior centers the average direct-child centers. Confirm the intended visual rule for uneven-width children.
- The reference asks for acceleration/jerk limits and retarget continuity; the latest existing motion preference raised jerk and removed the acceleration ceiling. Confirm the behavior rather than silently reversing it.
- Solver targets and presentation motion are separate today. Choose one owner for their new contract; avoid adding a third unrelated force pass to the current solver stack.
- The reference's timing/frame budgets and collision guarantees are proposed acceptance criteria, not existing verified results.
- Remove permanent offset terms from the new solver/drag contract. Compatibility handling must keep old files readable without treating legacy offset values as active forces; do not rewrite saved boards during discovery. Actual settled positions are confirmed saved warm-start state and must not be converted back into persistent offset forces.

## Read-only delegation

- **Data/integration review:** identify tree-only invariants and the exact persistence/clipboard/history/AI paths affected by per-object modes, cycles, grouping and reparenting. Give a bounded change map, not a code rewrite.
- **Layout/motion review:** map current seed, force, motion and routing ownership; recommend the smallest coherent replacement boundary and call out incompatible assumptions in the reference.
- Parent owns interaction questions, synthesizing answers, and the detailed implementation/acceptance plan. Implementation starts after the interaction decisions that affect behavior and data are resolved.

## Review findings and provisional implementation boundaries

Both read-only reviews and the first three question sets are complete. All four interaction question sets are complete. Application source, schemas and saved boards have not been changed for this overhaul.

### Solver and motion

- The current path is deterministic hierarchy/contour packing → `relaxTree` → `forceTreePositions` → independent displayed glides. Replacing only the last stage would leave competing target forces and ordering assumptions intact.
- Put the new Physics policy behind `src/shared/trees.ts::layoutTrees`, replacing both existing Physics relaxation calls with one bounded solve. Reuse measured rectangles, graph traversal, useful contour calculations and routing geometry. Keep Ranked separate unless the user chooses to remove it.
- Define one solver result containing target rectangles plus validity/budget diagnostics. Tree and Graph share rectangle clearance and transient user-force/pin mechanics, but use different hierarchy/link policies. Do not retain a permanent manual position goal disguised as a force. Headless estimates, materialization, previews and AI protection must resolve the same policy.
- Replace the live glide/scheduling contract in `src/shared/tree-layout-physics.ts` and `src/renderer/editor/tree-motion.ts` together. Preserve displayed position, velocity and acceleration when retargeting; validate intermediate geometry and publish the same geometry to rendering, hit testing and connector endpoints.
- Existing motion freezes unselected members during partial drags, can finish an old glide before following a new target, and does not validate displayed overlap/hierarchy. The freeze conflicts with the confirmed live-neighbor reaction and must be replaced. The 384-node animation budget is shared across groups in a display update; it is an existing limit, not a benchmark result.
- Live route retention/hysteresis needs coordination in `editor/viewport.ts`, `Canvas.tsx` and the existing arrow router. Local Graph's grouped interiors share `layoutTrees`; its outer one-hop block layout need not be replaced merely to add Graph mode.

### Data and integration

- Each saved group currently has ordered members, anchor and optional per-member offset vectors; one box belongs to at most one group. Internal arrows must form a DAG, while cross-group/free-box cycles are permitted.
- Grouping currently partitions the selected/expanded cohort into connected components, including singleton groups. Deleting a bridge arrow or detaching a node does **not** automatically repartition the remaining group today. Replace this with the confirmed automatic split/merge behavior and loose-singleton rule through one shared transaction used by canvas and AI paths.
- Graph cycles are now required. A global display preference cannot decide whether a saved board is valid: use a durable structural designation or topology-compatible document validation plus explicit connection/conversion rules. Coordinate the chosen compatibility policy across parse, layout, AI and history rather than just relaxing one cycle check.
- Per-object mode/spacing fields are out of scope after the user's global-setting choice. Any structural field required solely for cyclic Graph compatibility would still need coordinated schema, generated-validator, serializer/paste, regroup, local projection, merge and AI-policy handling; older readers reject new fields.
- Mode/spacing switches are global preferences and must not create user edit entries for every solver frame. Actual settled positions must persist for reopening. Coordinate pose saves and history so global setting changes do not flood or corrupt the user-edit timeline.
- There is no drag-reparent command. Arrow editing must preserve unrelated incoming edges. Confirmed child/sibling creation must add node, membership and connector(s) atomically. Never remove unrelated edges to force a strict tree.
- Update the AI provider's tree-movement guidance during implementation: it still describes a member move as translating the whole tree, unlike current independent offset behavior.

### Motion requirements and pending choices

- Nearby nodes opening space during a drag is confirmed; specify anchored equal-mass response, pin priority and safe behavior when held nodes make clearance temporarily impossible.
- Sibling order may change after dragging; release carries pointer momentum. Neither changes relationships or retains manual directional forces.
- Typed text remains immediately visible; warm-start layout from current positions when dimensions or mode change. Avoid teleporting back to a cached previous mode pose.
- When a held node temporarily blocks a connector route, keep the endpoint relationship clear and document the routing fallback; do not delete or reroute a logical arrow to another node.

No implementation, test run, benchmark or release has been performed for this overhaul yet.

## Acceptance requirements fixed by the first three answer sets

- Dragging one parent never translates the group anchor or directly drags unselected descendants. Nearby unselected nodes may move in response to collision/link forces.
- Selected nodes track the pointer exactly, including a multi-node selection; a partial drag must not pull the entire tree to a new anchor.
- Selecting every text member translates the group, even with no arrows selected. Selecting only a subset never becomes whole-tree movement.
- Release removes all transient user force/pins. Subsequent forces contain no persistent manual bias; legacy offsets cannot silently reintroduce it.
- Dropping a node on another node does not add/remove/redirect an arrow or change membership.
- Tab/Control+Tab from node-selection context create child/sibling respectively in one edit transaction. Enter still edits text. Active text/list editors retain their existing keys; no global shortcut may steal list indentation.
- A new arrow attaching a loose node updates tree membership and the same live layout without requiring another Tree-tool invocation. Connecting two trees merges them atomically. Removing bridge arrows/nodes splits disconnected pieces; singleton pieces become loose objects at their displayed positions.
- Parent deletion preserves all unselected descendants and unrelated arrows. No hidden branch deletion occurs.
- Multiple-parent graphs remain supported. Graph permits cycles and keeps every edge directed. A Tree-mode switch with cycles is rejected, identifies the cycle and leaves all content and the previous preference unchanged. Save/reopen/undo must not depend on a machine's global layout preference to parse the same file.
- Control+Tab with multiple parents requires choosing one existing parent before committing the new sibling. Cancelling the choice leaves board/history unchanged.
- Settled positions survive save/reopen and remain physics initial conditions, not fixed targets or offset forces. Ordinary autosave and undo remain functional without one edit per animation frame.
- Tree/Graph and spacing remain global preferences. No per-tree settings UI, branch-drag action or special tree-selection handle is introduced.

Implementation now follows `TREE_OVERHAUL_IMPLEMENTATION_PLAN.md`; the discovery-only restriction above records the completed discovery phase.
