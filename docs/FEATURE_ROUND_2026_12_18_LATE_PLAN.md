# Whiteboard 1.19 feature plan

## Scope and contracts

This round follows the delivered 1.18.0 build. Existing uncommitted work must be preserved. No commits, branches, installed-app replacement, dependency installation, or edits to user boards. Deliver one updated ZIP through the existing Whiteboard App Download item after verification.

Use small `apply_patch` edits. Workers share the directory; each owns the files and sections below. Only the parent packages or runs Electron/Playwright. Workers run relevant unit tests, typecheck, and write E2E tests for parent execution. Scratch: `/tmp/whiteboard-bdcfad59-2866-46d1-854e-9bda1e2c80d1/round-2111/<worker>/`.

Confirmed choices: keep the wheel animation speed and optimize computation; autosave includes active typing. The user then cancelled both new arrow-key resizing shortcuts entirely. Do not add object height or Control-arrow / Control-Shift-arrow resizing. Existing navigation, divider resizing and text-selection shortcuts stay as before.

## A. Tree grouping follows graph connectivity

Owner: new `src/shared/tree-grouping.ts`, the `groupNodes` definition/re-export in `src/shared/trees.ts`, and grouping-specific tests. Parent integrates renderer Tree/Untree availability.

- Use weak connectivity: arrows connect their endpoints regardless of arrow direction. Only edges whose endpoints are in the grouping cohort count. A path through an unselected external box does not join groups.
- The cohort keeps the existing command's expansion of selected existing trees to their whole membership, plus selected ungrouped boxes.
- Build adjacency once and find components with iterative BFS/DFS, O(V+E), without recursion or per-component rescanning all arrows.
- Each component gets a distinct tree, including a singleton with no arrows. Connected components can merge previously distinct trees only when an arrow connects them inside the cohort.
- Reuse an existing tree ID/anchor/offsets unchanged when the component exactly matches that tree. Otherwise reuse at most one existing ID per component, and allocate deterministic collision-free IDs from the supplied new-tree ID for other components. Respect the ID constraints and collisions across boxes/arrows/trees; never silently overwrite an entity.
- New/split component anchors derive from that component's displayed bounds, not the union of unrelated components. Prune offsets to component members and preserve them as forces. Do not change box content, styles, subboards, protection or arrows.
- Existing boards are not silently migrated on load; grouping a legacy disconnected tree normalizes the touched cohort. Deleting an arrow alone does not trigger an unrelated file-wide regroup.
- Reject cycles atomically if a component would violate the tree DAG rule. Retain original inputs unchanged on failure.
- Renderer toggle integration: when every selected box is already in a tree, Tree/Untree offers Untree, including a selection spanning multiple trees. Otherwise grouping uses the connectivity rule. The same pure grouping function serves AI operations.
- Tests: two disjoint connected graphs -> two trees; singleton components; reverse arrow directions; path through unselected node; whole existing-tree expansion; already independent groups unchanged; offsets/subboards/protection preserved; ID collisions; cycle failure leaves input unchanged; copy/history serialize resulting tree records.

## B. Direct-parent alignment, independent trees, two spacing axes, faster tree motion

Owner: `src/shared/tree-layout*.ts`, `src/shared/tree-force-positions.ts`, `src/shared/tree-layout-mode.ts`, `src/main/layout-preference.ts`, tree-control portions of `WorkspaceSettings.tsx`, tree-motion hook, relevant unit/E2E tests. May edit ONLY layout imports/functions/cache in `trees.ts`; A owns grouping.

### Direct-parent centering

- Desired horizontal relation for each parent P is `mean(centerX(child) for child in directChildren(P)) = centerX(P)`; use node centers, not the bounding-box midpoint of the family or the mean of an entire rank/ancestor set.
- Unary chains align vertically. A parent with one child must not pull unrelated cousins toward itself. Never insert grandparent or global-rank centers as that child's parent constraint.
- Start by examining compact family packing, crossing/fan passes, the relaxed layout, and final offset-force solve. Apply the requirement to the final displayed equilibrium, not only an initial seed that another pass immediately destroys.
- For a true tree, center each packed family by the arithmetic mean of direct-child centers while preserving their separation and subtree contours. For DAG shared children, direct-parent constraints can conflict; combine only their incident direct-parent contributions with equal per-node mass, no ancestor-count amplification. Preserve deterministic ordering and safety against overlap/cycles. Record the chosen local least-squares/force compromise in the report.
- Parent attraction is a local layout constraint; dragging one node must still not translate the tree anchor or pull the entire graph to that node. Preserve stored offset-force semantics and the low-force deadband.

### Separate trees

- Solvers and collision forces must operate independently for each persisted tree ID. Moving, resizing, adding or changing the force offsets of tree B must not alter tree A's positions.
- Existing layout loops already solve tree IDs separately: retain that isolation and prove it with regression tests, including overlapping trees and arrows between their members. Arrow routing may avoid obstacles without moving either tree.

### Independent spacing controls

- Add optional `horizontalSpacing` and `verticalSpacing` to structured layout preferences, with helpers resolving each axis to the old `spacing` value when absent. Keep old numeric/string modes readable.
- Keep the existing factor range 0.5–1.5 and step 0.01 unless a concrete existing constraint requires otherwise. Defaults are 1 on each axis. A legacy `spacing` update continues to set both axes; a new per-axis update changes that axis alone.
- Persist both axes in `tree-layout.json`, validate finite numeric ranges, and migrate older preferences without losing blend, engine, force sliders or old spacing.
- Replace the single Node spacing slider in Tree physics with Horizontal node spacing and Vertical node spacing. Preserve save/error feedback and existing searchable category behavior. No reset buttons.
- Horizontal spacing controls horizontal gaps/branch separation; vertical spacing controls inter-rank gaps, including wide-rank shelves. Do not scale label dimensions. All layout caches and non-DOM estimated layout paths must include both axes.
- Physics must honor the axis spacing rather than relaxing both back to a single isotropic gap. Preserve bounds, connector clearance and the existing large-tree fallback/budget.

### Jerk and acceleration

- Increase the live-motion maximum jerk by 20× (0.095 -> 1.9 in existing frame units).
- Remove the explicit acceleration ceiling and its duration term. Retain finite jerk and the existing maximum speed so trajectories stay finite and arrive without overshoot. Keep zero velocity at segment endpoints and reduced-motion behavior.
- Update tests that encoded the former acceleration bound; assert the new jerk bound, finite trajectories, monotonic arrival, no bounce, and much shorter small/medium transitions when the old acceleration limit dominated.

### Acceptance

- Local centering fixtures: unequal-width siblings, asymmetric grandchildren, two unrelated families on one rank, unary chain, and shared-child DAG.
- Axis independence: varying vertical spacing changes vertical gaps without changing horizontal order/label sizes; horizontal spacing changes horizontal gaps without changing rank order/label sizes. Compare each direction against default and cover persistence/relaunch.
- Separate-tree invariance under changes to another tree. Run large supplied-tree layout and routing regressions.

## C. Pane titles

Owner: `PaneWorkspace.tsx`, `PanePlacement.tsx`, `WorkspaceShell.tsx/.css`, `pane-workspace.css`, `App.tsx` header wiring, and pane title E2E tests.

- A split pane always displays its actual title in its own caption. Remove the tiny placeholder bar and the special promotion of the sole board title to the global header when tools sit beside it.
- A genuinely single-pane workspace keeps its title at the top of the application. Titles retain 15% truncation, rename, dragging and Zen hiding. Once split, titles move with their pane regardless of pane kinds.
- Test titles in board+chat and board+subwindow splits, including Zen behavior.

## D. Quiet chat chrome and composer spacing

Owner: `CodexSidebar.tsx/.css`, ChatPane portion of `PaneTools.tsx`, related chat tests. C owns pane captions; do not remove those here.

- Remove the top chat header, Undo button, eye button and dividing line entirely. Remove unused Undo props and wiring.
- Retain draft visibility from the Drafts row. Its View changes/Hide changes action must reflect whether the layer is actually visible, including immediately after a draft arrives. View shows and fits; Hide hides. Keep Discard/Accept and resolved outcomes.
- Increase bottom space under the composer from 8px to 20px. Preserve responsiveness, minimum-pane layout, no horizontal overflow, Enter queueing and stop behavior.
- Tests: no header Undo or separator; 20px bottom padding; draft view/hide works without the old eye icon; update affected selectors. Retain the pane's own caption and no card within transcript.

## E. Smart em dash

Parent initially owns Canvas integration. A worker may implement a new pure `src/shared/text-substitution.ts` and its tests without touching Canvas.

- Convert each non-overlapping `--` pair to `—` for newly typed/pasted label text. Leave saved board content unchanged until the user edits it; do not scan or rewrite unrelated files, identifiers, arrows, chat prompts or filenames.
- Preserve UTF-16 format runs and map caret/selection offsets through substitutions. Cover multiple pairs, emoji, newlines, bold/italic/underline, and `---` -> `—-`.
- Typing conversion must retain native undo: perform a small native editor replacement, not a whole DOM rewrite. Guard reentrant input events and defer substitution until IME composition finishes.
- Pasted text converts as part of the existing paste transaction, after supported Markdown parsing or private-rich decoding, preserving source formatting. Structured object copy/paste retains exact existing object data.
- Pure helper should return transformed text/formats, replacement intervals and offset mapping; parent handles DOM edits and composing state.

## F. Object keyboard resizing, autosave, faster wheel

### F1. Resizing cancelled

Do not implement either new arrow-key resizing shortcut or a height field.

### F2. Wheel computation only

- Preserve the exact motion functions, durations, swipe-strength destination selection, curvature and reduced-motion behavior.
- Profile the current UI work: it repaints the whole navigator React tree every RAF, including frames where its visible state does not change during a wheel burst.
- Keep simulation state in a ref; skip visually identical frames and limit rendering to the mounted row window. Prefer small imperative updates of the visible rows' transform/opacity/emphasis while React updates only structural changes (visible window, active result, phase, query/catalog/resize).
- Keep pointer hit-testing, aria-activedescendant, row identities, click/drag targets, input IME and keyboard selection correct at every frame. No React reset of styles during asynchronous catalog refresh.
- Cache invariant geometry/metadata and avoid layout reads or catalog scans during a frame. At most seven mounted row updates, independent of total results. Preserve the final selected entry and stop RAF when idle or unmounted.
- Benchmark before/after honestly. The user's 100× target is a goal, not a result to assert without evidence. Report timing/work-count changes and exact workload; do not change animation speed to manufacture a speedup.

### F3. Live autosave

- Named documents save every valid editor update without the 350ms debounce. Serialize atomic writes, coalesce only updates that arrive during a write, and immediately drain the newest generation afterward. Retain disk-digest conflict checks and Save/Save As/pause/error behavior.
- Active label typing and formatting publish valid current text to the enclosing board, including subwindows, while native text undo remains local to the mounted editor. New empty labels and invalid overlength text do not serialize invalid boards; retain the last valid state until text becomes valid or the edit is cancelled.
- Preserve one document-history transaction per text editing session. Add an explicit transient edit session marker to the renderer update protocol; persist the live board on every transient update, but defer its history record until session finish/cancel (or a different committed transaction). A crash/relaunch reconciles the saved live board against history as one recovered edit.
- Session finish must explicitly flush history even if the final board equals the most recently autosaved text. Preserve existing Escape behavior: it finishes editing and keeps the changes. Explicit Cancel Edit reverts only that session's object fields (or removes its new object), preserves unrelated live fields/subboards, and saves the reverted state. A no-op/cancelled session does not add history or clear Redo.
- Idle activity updates, read/Save requests, external replacement and process/window close must not leave a transient session unflushed or incorrectly mark the wrong generation saved. A stale session marker must never clear a newer session. Flush pending history before leaving/changing paths.
- Untitled boards still require their first chosen path; do not invent files in user folders or open a save dialog on each keystroke.
- Tests: file changes before leaving a text editor; typing plus native undo/redo updates disk; finish yields one global undo step; explicit Cancel Edit restores; subwindow typing saves on owner; newest generation wins during an in-flight write; external writes produce conflicts; invalid draft never corrupts the saved board; crash-style reopen retains the saved text and correct history.

Backend/renderer contract: `EditorUpdate.textEdit?: { id: string; phase: 'update' | 'finish' }`. An update phase accompanies a newer valid board generation. A finish phase can be sent without a board at the current generation; only the matching pending session is finalized. Normal board updates without this marker finalize any pending session before recording their own transaction. Activity-only updates do not finalize text sessions. The marker is sent per message, never retained implicitly in `Documents.local` for unrelated updates. `BoardFile` owns deferred history state; do not add per-keystroke history frames. Preserve serialized-save and conflict protection. Parent owns renderer integration; backend worker owns `ipc.ts`, `board-file.ts`, persistence tests and any narrowly required history plumbing.

## Integration and delivery

1. Preserve a round-start source snapshot with a separate temporary git index (no change to the user's index).
2. Review helpers' changes against this plan; resolve any ownership conflicts before packaging.
3. Run only changed-area unit/file tests and typecheck. Test disjoint grouping, parent centering, two-axis spacing, shortcuts, dash undo, save ordering/conflicts and wheel latency with meaningful assertions.
4. Build one packaged app, run background Electron E2E with isolated profiles, inspect screenshots for pane titles and chat chrome. Recheck affected regressions after fixes.
5. Bump to 1.19.0, verify archive contents and extracted-app signature/launch, and update the existing single Whiteboard ZIP item.
