# Selection mode cycle and physics tuning — December 22

## User goal

Cycle selected objects from ungrouped to Tree to Graph to ungrouped. Tune motion for intuitive direct manipulation: exact dragging, responsive neighboring nodes, bounded release momentum, smooth settling, and clear stable layouts. Earlier instructions still apply: move only selected nodes; selecting every text member moves the group; no saved manual offsets; direct-child arithmetic centering; no force between distinct groups; arrows define relationships.

Confirmed: modes are saved per group, allowing Tree and Graph together. Selecting any member cycles its entire containing group. Distinct selected groups advance independently; selected loose nodes are grouped into Tree components, preserving the existing singleton exception. Unselected groups do not change.

## Reference

https://forum.obsidian.md/t/graph-view-physics-and-force-directed-graphs/72586 — the author describes spring links, many-body repulsion, central attraction and damping. It is a community discussion/hypothesis, not Obsidian's published implementation. Apply the design principles, not its speculative equations as authoritative constants. Whiteboard uses finite text rectangles and hierarchy constraints, which point-node force graphs do not cover.

## Independent tuning study

- Benchmark current constants first using the existing 26/104-node fixtures, small fork/shared-parent/cycle graphs and pinned node releases. Include ordinary drag and momentum release, graph-to-tree switches, and new/changed labels.
- Measure settle time, travel, max speed/acceleration/jerk, overlaps/hierarchy violations, frame costs and fallback. Warm retained layouts must remain stable. Fixed-time steps should behave alike at 30/60/120Hz and across one delayed frame.
- Compare a small set of moderate speed/acceleration/jerk/damping settings against baseline; do not randomly sweep or weaken collision guarantees to report a faster time. Prefer responsive small moves and readable longer rearrangements. Keep bounds and work budgets.
- Deliver a recommendation with measured deltas. Parent selects and applies the final constants, then verifies the actual app.

## Mode integration after answers

- One shared transaction determines the cycle stage and changes membership or layout. Keep keyboard and canvas context-menu behavior consistent. Tree stays removed from native menu.
- If per-object modes are chosen, store an optional layout field with backwards-compatible interpretation, update closed schema/generated validator/canonical serializer and every rebuild (copy/paste/duplicate, regroup/split, draft merge, local graph, history). Per-group layout resolution must be shared by static layout, live motion, measured previews and headless AI validation. Spacing and physical constants remain globally configurable.
- Preserve all arrows on cycle/ungroup. Cyclic input cannot become a valid Tree: report the circular connections, preserve content, and allow the user to choose Graph. Do not silently delete edges or flatten relationships.
- Selection may contain several groups/loose nodes; define deterministic behavior using the user's partial-selection choice. Existing connected-component grouping and automatic merge/split rules must remain valid.
- Tests cover cycles, mixed/partial selections, save/reopen, clipboard, Undo/Redo, isolated group forces and live transitions. Run relevant unit and packaged tests only.

## Integration with current history work

The 1.26 history/board-first AI round remains active. Keep physics changes separate from its worker-owned main/history/workspace files. No worker runs package or Playwright. Parent reviews, packages and releases after both scopes are complete.

## Confirmed implementation contract and ownership

Use optional `Tree.layout?: 'tree' | 'graph'`. Legacy records without the field keep their global preference behavior. New cycle-created groups explicitly save Tree; Graph-to-ungroup materializes current displayed positions and preserves every arrow. Retain global spacing and physics-strength settings. The Settings layout chooser is labelled Default layout and applies to legacy/unassigned groups; explicit group modes override it. Explicit Graph always uses the guided physics engine; explicit Tree resolves layout tree while preserving the global ranked/physics engine selection.

Shared resolver: `treeGroupMode(tree: Pick<Tree, 'layout'>, defaults: TreeLayoutMode): TreeLayoutMode` in tree-layout-mode.ts. Shared cycle transaction: `cycleTreeGroups(board, selectedIds, freshId, bounds, defaults): Board` in tree-editing.ts. Existing group records are processed once even with several selected members. Existing Tree→Graph, Graph→ungroup; selected loose cohort→Tree. Snapshot starting membership before changing anything. Do not merge groups merely because several were selected. New connector merges choose Graph if any merged group effectively uses Graph; otherwise Tree. Splits inherit the parent layout; loose nodes joining a group inherit its layout. Preserve modes across unchanged structural edits and sibling/child creation.

Cycles: explicit Tree records must be acyclic; explicit Graph can contain cycles; legacy validation stays compatible with existing cycle-containing files. The cycle transaction rejects a cyclic loose Tree creation atomically with clear offending objects/arrows; the context menu may offer Group as Graph for that case so the user can retain all connections. It must never silently turn a cyclic Graph into a Tree or remove arrows.

Worker 1 (data): board.ts, schema+generated validator, board-clipboard.ts, draft-merge.ts, local-graph.ts, focused schema/clipboard/merge tests. Preserve layout through canonical serialization, nested boards, duplication and projection. Add schema rules and cross-check explicit Tree cycles. No edits to tree-editing or runtime layout.

Worker 2 (shared behavior): tree-layout-mode.ts resolver (preserve newly tuned constants), trees.ts static dispatch/cache, tree-editing.ts cycle and structural inheritance, main/layout-preference.ts per-group preflight, focused tree tests. Export cycleTreeGroups and treeGroupMode; coordinate contract with worker 3. Legacy groupNodes stays usable for AI but resolves/preserves modes. No Canvas edits.

Worker 3 (renderer): editor/tree-motion.ts per-group live dispatch, Canvas.tsx cycle and per-group branches (including cycle warning, drag/ranked/momentum paths), CanvasContextMenu.tsx action labels, WorkspaceSettings.tsx Default layout label, focused E2E specs. Ensure explicit Graph animates even under Ranked defaults and explicit Tree ignores Graph defaults. Keep unchanged groups' simulation state stable; group identity, geometry and layout form cache keys. Reuse shared resolver. Main native menu remains without Tree; retain existing shortcut.

Parent: tuning constants chosen as speed 930, acceleration 2700, jerk 21000, damping 17; targeted 23-unit solver suite passes. Review all data-rebuilding and mode-dependent callers, document compatibility and UX, verify actual mixed-mode/cycle/drag/reopen flows plus outstanding history fixes, then package 1.26.
