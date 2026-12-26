# Guided Tree / Graph overhaul — implementation and acceptance

Date: 2026-12-21. Reference: `.tree-reference-cpje63wdtehi2pdy/plan.md`, overridden by all four answer sets in `TREE_OVERHAUL_DISCOVERY.md`.

## Scope and release contract

Replace the competing Physics target passes and independent glides with a coherent, bounded guided Tree / free Graph solver and motion policy. Retain Ranked, ordinary board/text interactions, autosave, native text undo, subwindows, AI protections and existing workspace restoration. No installation, Git commit, unrelated cleanup or user-file migration on open. Deliver one ZIP containing one Whiteboard.app after relevant validation. Only the parent runs packaging and isolated background Electron checks.

## Locked interaction contract

- All text members selected → whole-object translation, arrows follow; otherwise only selected nodes track the pointer. No new tree handle, branch action or drag reparenting.
- Selected nodes track the pointer exactly; unselected neighbors react and make room while the group anchor stays fixed. Other groups exert no forces on this group.
- Release carries recent pointer momentum, capped coherently with physics limits. Remove all pointer pins and transient force. Never retain per-node manual offset/force bias.
- Allow a new left-to-right sibling order after drag. Parent relationships remain entirely arrow-defined. Center each parent toward the arithmetic mean of its direct children's centers; normalize shared-child reactions for equal node masses.
- Tab from one selected node adds a child; Control+Tab adds a sibling. Multiple incoming parents → choose one. Cancel → no mutation. Enter edits existing text. Immediately edit the newly created node. Active text editors retain existing list and paragraph keys. No global arrow-key resizing shortcuts.
- A root has no sibling parent to select: Control+Tab reports that a parent is needed, without changing the board. Multi-node selection does not guess a parent: creation requires exactly one selected text node. Tab on a loose node creates a two-node tree when the new text is committed.
- New-node editing uses the existing draft editor. Empty or cancelled new text creates no node/arrow/tree. First valid autosaved content creates node, connector and membership together; finishing editing is one text-history transaction.
- Adding an arrow from a grouped node to a loose connected node enrolls the new connected component; connecting existing trees merges them. Loose-to-loose arrows alone preserve ordinary ungrouped behavior until Tree is explicitly invoked.
- Removing a node/arrow splits remaining disconnected pieces into trees. Singleton pieces become loose objects at their displayed positions. Only selected nodes and incident arrows are removed; descendants survive. Explicit Ungroup is still available and retains arrows.
- Multiple parents in both modes; cycles only through Graph-mode editing. A global Tree/Ranked switch is blocked if any open document or nested board contains grouped cycles, with named nodes/connections in the error. No arrows silently removed or reversed.
- Persist actual settled positions, resume from them on reopening, and never reinterpret saved positions as permanent offset targets.

## Compatibility and mode contract

- Add `TreePhysicsLayout = 'tree' | 'graph'`, an optional `layout` property to `TreeLayoutOptions`, and `treePhysicsLayout(mode)`. Missing legacy value → Tree; explicit Ranked stays Ranked.
- Keep settings global. Add accessible Tree / Graph segmented choice in Tree physics, disabled under Ranked with an explanation. Preserve axis spacing, hierarchy/position pull, node/arrow repulsion and minimum-force controls. Remove the obsolete Offset force control; accept its stored legacy value only for compatibility, never use it as a force in the new solver.
- Persisted graph validity is independent of UI preference. Permit grouped directed cycles in the board parser; retain endpoint, duplicate-edge, ID, membership, bounded coordinates, format and nested-board validation. Do not add per-object mode fields. Document that older builds reject grouped cycles.
- Tree-mode connection/group operations preflight the proposed final group topology. Graph allows cycles. File parsing and history reconstruction never depend on the current preference.
- Opening/restoring a cyclic saved board with Tree/Ranked already selected keeps its saved finite geometry and shows an actionable circular-connections message. It does not silently switch global preferences or drop content. Graph can be selected explicitly. The ordinary Graph→Tree switch remains blocked.
- Legacy offsets remain readable but ignored by all layout and drag paths. New groups/edits do not create offsets. Remove them when reconstructing a touched group; do not rewrite untouched disk files merely by opening them.

## Workstream A — topology and shared edit operations

Owner: data worker. Files: new `src/shared/tree-editing.ts` / topology helpers, `tree-grouping.ts`, `commands.ts`, board validation in `board.ts`, related unit tests; AI edit/provider and draft merge updates as required. Parent owns `trees.ts` and will re-export editing helpers to preserve imports.

- Centralize connected-component membership normalization so canvas/AI add, delete and redirect cannot diverge. Operate only on touched grouped components plus newly connected loose members; preserve unrelated groups by identity.
- Normalize final transactions, not half an arrow redirect. Preserve IDs where possible, deterministically allocate collision-safe IDs for splits, and never collide with arbitrary opaque IDs.
- Compute new anchors from current effective geometry, preserving a single existing anchor when merely adding a node. Split anchors follow the existing component's current geometry; membership changes must not teleport surviving nodes.
- Export compatible `moveNodes`, `ungroupNodes`, `canTreeConnect`; subset moves update actual box positions only, whole-group moves translate boxes and group anchor. Respect coordinate limits with one common delta. Ignore/remove legacy offset bias.
- Extend `canConnect(board,from,to,mode?)` / `connect(board,id,from,to,color?,mode?,bounds?)` and `groupNodes(...,bounds,mode?)` with optional global policy. Default stays Tree. Existing unrelated loose graphs remain legal.
- Export cycle diagnostics with actual cycle nodes/arrow IDs, including nested-board paths, for settings and Canvas. Distinguish cycle members from merely downstream nodes.
- Provide atomic child/sibling creation helper accepting supplied IDs, parent and valid new box text. Use the same shared topology transaction.
- AI edits use supplied layout preference and final normalization; adjust obsolete member-movement prompt text. AI protections still veto indirect changes to protected groups/arrows. New group flags are not needed, but existing clipboard/history/draft merge preservation remains tested.

## Workstream B — pure solver and motion core

Owner: solver worker. Files: new `src/shared/guided-tree.ts`, focused solver tests. No React, scheduling, board mutation, schema or preference-file edits.

Contract exported from `guided-tree.ts`:

- `GuidedTreeInput`: `nodes: readonly { id:string; rect:Rect }[]`, `edges: readonly (readonly [string,string])[]`, `anchor:Point`, `layout:'tree'|'graph'`, `horizontalSpacing:number`, `verticalSpacing:number`, `settings:TreePhysicsSettings`.
- `solveGuidedTree(input)` returns `{positions:Map<string,Rect>, status:'settled'|'budget'|'cyclic', iterations:number}`. Input rect positions are warm initial conditions, never permanent per-node targets. Return deterministic safe fallback when the bounded solve cannot finish. Tree cycles return saved positions with cyclic status.
- `createGuidedMotion(input, previous?)` returns a motion object with `update(input)`, `pin(ReadonlyMap<string,Point>)`, `release(ReadonlyMap<string,Point>)` (world-units/second velocities), `step(seconds):boolean` (true while awake), `positions():Map<string,Rect>`, `settled:boolean`, and diagnostics including constraint errors/work. Updating dimensions/topology preserves surviving nodes' displayed p/v/a. No static-target jumps on retarget.

Implementation:

1. Reuse DAG longest paths and compact contour geometry for a deterministic first seed when saved positions are unusable/coincident. Graph has a distinct deterministic distributed seed; no hidden depth constraints.
2. Tree forces: one-sided downward clearance, quiet preferred-gap interval, weak anchor/root reference, arithmetic direct-child centering, normalized branch/local collision response. Derive sibling order from warm displayed positions and let explicit crossing drags update it. No persisted force offsets and no arbitrary distant all-pairs tree force.
3. Graph forces: symmetric degree-normalized springs, bounded nearby repulsion, weak component anchoring; no downward, depth, or sibling-order term. Equal mass everywhere.
4. Rectangle-aware spatial neighborhood/sweep with bounded work. Stable separation direction for coincidence. Node repulsion and optional edge repulsion obey their sliders; structural clearance remains distinct from optional force strength.
5. Use seconds and explicit world-unit limits. Strong damping, bounded speed/acceleration/jerk, fixed steps and bounded catch-up. Keep p/v/a continuous through ordinary retargets. Clamp release momentum, prevent repeated ringing, and stop at a valid quiet neighborhood rather than a compulsory exact point.
6. Exact pointer pins take precedence. During infeasible pins, keep remaining geometry finite; on release resolve overlap/hierarchy without a new random layout. Prefer coordinated collision-aware displacement over large hard projections. Report budget/collision fallback honestly.
7. Sleep only after multiple quiet, valid steps. Separate force deadband from collision/hierarchy tolerance. Bounded static iterations and large-input fallback must not omit nodes. Keep Ranked out of this module.

## Workstream C — Canvas and creation interactions

Owner: interaction worker. Files: `Canvas.tsx`, `gestures.ts`, new small parent-choice component/CSS if needed, focused interaction tests/specs. Parent owns `editor/tree-motion.ts`.

Runtime hook interface remains `.display(board,next,prior,mode,pins)` / `.stop()`, extended with `.release(velocities)` and optional settlement callback passed to `useTreeMotion(publish,onSettled)`; callback receives `(positions, sourceBoard)`.

- Replace offset-based drag delta calculations with actual coordinates. Track recent pointer movement in world units using event timestamps; release one vector per selected member. Never derive unbounded velocity from zero-duration events.
- Partial drag pins only selected members; unselected peers must remain simulated. Whole-tree translation shifts anchor and all nodes consistently; do not fling the entire group anchor after dropping.
- Use measured current displayed geometry when beginning edits/deletion/merge/split. Do not materialize a different offline pose over a live gesture. Prevent stale RAF output from overwriting history, a changed document or a newer drag.
- New Tab/Control+Tab logic before generic command-modifier exits. Parent chooser keyboard accessible, anchored near selected node, Escape cancels, focus returns correctly. New-node deferred structural creation participates in the existing text-edit autosave session and respects Typewriter behavior.
- Pass current layout mode to all arrow/group guards and final edit operations. Surface a cycle notice when saved cyclic groups are shown in Tree mode.
- Add optional `onPoseCommit(board)` prop; when settlement callback matches the current board, no active draft/gesture and positions differ, create a geometry-only board and publish via this path, not ordinary commit. Flush latest coherent geometry on finish/close if motion is active. Parent/persistence worker wires the callback through Documents.

## Workstream D — settings and preference guards

Owner: settings worker. Files: `tree-layout-mode.ts`, `main/layout-preference.ts`, `WorkspaceSettings.tsx/.css`, `main/index.ts` layout preference handler, focused preference tests.

- Add global layout selector/default/validation/persistence/cache semantics above.
- Add coherent speed/acceleration/jerk constants in seconds for the new solver; leave legacy exports temporarily for Ranked/old tests until parent removes unused code.
- Preflight all open document/subboard cycles before saving a requested Tree/Ranked mode. Reject atomically with useful node/arrow names, retain the last mode. Guard before preference disk write.
- Remove Offset force from UI/search, preserve meaningful sliders and user settings. No reset button. Avoid changing unrelated settings layout.

## Workstream E — settled geometry, autosave and history

Owner: persistence worker. Files: shared pose helper, `ipc.ts`, `BoardFile`, `BoardHistory`, `HistorySession`, `Documents`, `PaneWorkspace`, `PaneTools` callback wiring, focused unit/file tests.

- Geometry-only pose update is explicit in IPC and accepted only when non-position content, arrows, memberships, anchors, formatting and protection metadata match the current board, recursively for subboards. Grouped box x/y may differ; arbitrary new content is rejected.
- Renderer generation/revision fencing and source board identity prevent stale completion overwrites. Only one pane owns settlement persistence for a given document/group; duplicate panes must not race or create save loops.
- Pose saves use normal conflict-aware atomic board save but do not append a normal undo record. Retain a track/frame-specific settled-pose overlay, keeping immutable named versions and existing history frames intact. Ordinary next edits must diff against the actual immutable parent when storing deltas so a pose-only update cannot disappear on reconstruction. Undo/redo uses the settled pose associated with each frame; pose-only updates preserve redo and do not create false external-edit markers on reopen.
- User drag still creates one ordinary edit before subsequent settlement updates. Text sessions continue to own native text undo and one global text transaction; delay pose persistence during active text sessions.
- Subwindow settlement is a geometry-only nested update. Application close captures latest coherent positions after active input is finished; no per-frame IPC/disk writes.
- Verify named preview immutability, Save As/rename behavior, reopening and disk conflict fences. If an implementation alternative is materially smaller, report it before changing this contract.

## Parent integration

- Own `trees.ts`, `editor/tree-motion.ts`, static adapters, routing retention, benchmark harness and release/docs.
- Physics `layoutTrees` dispatches into the new solver; remove the old two-pass pipeline from active Physics paths. Ranked retains deterministic layout and ignores legacy manual offsets. Cyclic groups under Tree/Ranked retain their saved pose until Graph is chosen.
- Use one live motion object per group, retain surviving p/v/a, bound fixed-step accumulation and cancel on disposal. Publish one geometry snapshot for hit testing/painting/routes. Budget 384 animated members; larger groups get safe whole-group static placement, never partial omission. No RAF when all settled.
- Live Canvas uses saved/displayed positions as the warm start; previews and headless operations use the same pure solve. Cache keys include dimensions/topology/layout/spacing/settings and actual positions where they seed the solve.
- Retain valid connector topology while endpoints move, reattach endpoints from displayed bounds and revalidate obstacles; replace retained routes only when invalid or materially improved. Leave routing geometry shared with existing arrow protections.
- Review each worker diff against baseline snapshot, run relevant tests once integrated, package once, then run background E2E. Fix product failures before packaging the final single app.

## Validation matrix

- Topology: merge two groups; enroll loose chain; bridge deletion; parent deletion preserving descendants; split singletons; arbitrary opaque IDs; Graph 2-node cycle; Tree cycle creation blocked; mode switch reports real cycle; nested groups; undo/redo/copy/duplicate/AI protection.
- Creation: Tab child and Ctrl+Tab sibling single parent; multiple-parent choice and cancel; immediate text focus; empty/Escape rollback; list Tab unaffected; Enter preserved; new-node autosave/reopen.
- Motion: equal masses; only selected pins; anchored neighbor reaction; reordered siblings; drag momentum; no remembered offset; arithmetic child-center target; inverted pair returns in Tree but remains legal in Graph; isolated groups unchanged.
- Geometry: chains, stars, balanced/uneven trees, multi-parent diamonds, long/wrapped labels, 104-node user fixture, coincidence, huge/limit coordinates, disconnected legacy input. Sample intermediate bounds and endpoint attachment as well as final targets.
- Persistence: settle-save/reopen; one gesture undo; pose-only update retains redo; stale generation rejected; text undo preserved; duplicate panes do not race; close during motion; external conflicts; subwindow and named-version immutability.
- Performance: fixed 30/60/120 Hz input, long-frame gap, 384/385/1024+ boundaries, all nodes finite and present. Measure physics frame p95/work and settling time; proposed budgets are p95 <4ms physics at ordinary sizes and no >50ms task, not claims until measured. Record any limits/fallback instead of hiding failures.
- App: existing relevant physics/tree/clipboard/selection/AI tests plus new integrated scenarios; accessible settings and chooser; reduced motion; no browser zoom changes. Always WHITEBOARD_E2E_BACKGROUND=1 with isolated profiles.

## Completion gate

Typecheck and relevant checks pass; reviewed artifact demonstrates the selected behavior; known limits documented; one verified ZIP with one Whiteboard.app; no install or Git commit. Report the implemented interactions, concise test evidence and material limitations.
