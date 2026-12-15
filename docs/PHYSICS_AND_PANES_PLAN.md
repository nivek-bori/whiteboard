# Whiteboard · Physics, panes and navigation

Implementation handoff for Whiteboard 1.13.0, based on `c2dca6a`. This is a proposal. The installed app and the board format stay unchanged in this round.

## 1. What the user should experience

- **One window, many panes.** Split any pane left/right or above/below. Split either child again. Choose Whiteboard, Local graph, Files, Version history or Chat in any leaf. Open the same board at two zoom levels or work on independent boards side by side.
- **Fast navigation.** ⌘K opens Files over the whole workspace. ⌘⇧H opens History for the invoking board. Neither pushes the canvas aside. The user can also leave a searchable Files or History list open as an ordinary pane.
- **Settings above everything.** ⌘, opens the absolute pane over the whole client area, even over an open picker. Dismiss it to return exactly where you were.
- **Physics as an optional layout.** Connected nodes pull together, neighboring labels repel and each family settles near its center. Children stay below every parent. Keep the existing layout available and preserve all current documents and preferences.

### Terms and scope

| Term | Lifetime and responsibility |
| --- | --- |
| Window | One native macOS application window, its menu target, one renderer and one split tree. No Electron window per split. |
| Pane | A leaf with its own content type, view state, focus target and local controls. A split is the internal divider and its two child subtrees. |
| Document | One live board, file watcher, save queue, history and AI session. Any number of panes can reference it. |
| Navigator | One transient Files or History overlay per window. It remembers its invoking pane, target board and query. It never occupies a split. |
| Absolute pane | Full-window Settings. It is above the navigator and every pane. It does not consume a split or alter its ratios. |

**Proposed defaults to review.** Four levels means four split operations along any root-to-leaf path, starting at zero. Four wide and four tall are independent limits, giving at most sixteen visible leaves. The scope is multiple panes inside a window. The model keys state by window so a future second native window does not require a redesign. Physics starts opt-in. The first prototype uses Quick switch, with seven rows. These choices are reversible.

## 2. Split behavior and layout engine

### Commands

1. Show a small pane-type glyph, current name and an ellipsis in each pane header. Keep the current chrome for a lone board. Reveal the pane menu on hover or keyboard focus, with the same commands under View → Panes. Give dividers a neutral one-pixel line and an eight-pixel pointer target. Avoid bright borders around an entire pane.
2. **Split right** inserts a vertical divider. **Split below** inserts a horizontal divider. Show both with orientation icons. Each opens a type submenu for the new sibling, including **Same view**. Default to a second view of the same content, copying the current camera once. The original retains its selection. Focus the new pane.
3. **Change pane type** replaces one leaf in place. **Choose board** sets its document. **Link to pane** sets a specific selection or navigation source. The menu names source panes by type and filename, with a short position suffix when these match. Supply **Move to…** to swap two leaves without changing document identity or ratios.
4. **Focus pane** temporarily maximizes a leaf. The same command or Escape restores the exact split tree. **Close pane** promotes its sibling subtree intact. For the only remaining leaf, use the normal guarded window-close flow. Keep ⌘W on its existing native window action. Offer new pane commands in shortcut recording after collision checks, without taking assigned keys.
5. Drag a divider using pointer capture. Clamp to both descendants’ minima, handle cancellation, and save only at release. A keyboard separator exposes axis and value, arrows change eight pixels, Shift-arrows change 32. Tab and the next/previous pane commands visit leaves in visual reading order. Moving focus never changes another pane’s binding.

### Representation and exact limits

Use a pure reducer in proposed `src/shared/pane-layout.ts` and a recursive `SplitView`. Let horizontal coordinates grow right and vertical coordinates grow down. Type names below are proposed.

```ts
type View = 'board' | 'graph' | 'files' | 'history' | 'chat'
type Leaf = { kind: 'pane', id: string, view: View,
  documentId?: string, sourcePaneId?: string, targetPaneId?: string }
type Split = { kind: 'split', id: string, axis: 'x' | 'y',
  ratio: number, first: Layout, second: Layout }
type Layout = Leaf | Split
type Workspace = { version: 1, root: Layout, activePaneId: string }
```

For a leaf return **(columns, rows, depth) = (1, 1, 0)**. For each internal node compute the following from children A and B.

| Divider | Columns | Rows | Depth |
| --- | --- | --- | --- |
| Vertical, x | A.cols + B.cols | max(A.rows, B.rows) | 1 + max(A.depth, B.depth) |
| Horizontal, y | max(A.cols, B.cols) | A.rows + B.rows | 1 + max(A.depth, B.depth) |

- Build a candidate, then validate **the entire root**. Reject if any measure exceeds four. This reserves rectangular capacity even for staggered dividers. At worst there are 16 leaves and 15 split records. Validate finite ratios strictly inside (0,1), unique IDs, acyclic links, known types and valid targets. Reject malformed or excessively deep input before recursion.
- Disable only illegal directions. Show the reason in the pane menu, such as “Four panes across” or “Four split levels”. A split rejected for a limit leaves the live tree, focus and document references untouched.
- **Example.** Split right. Keep a board on the left. Split the right side below into Local graph and Chat. Split Chat right into Chat and History. Result is three columns, two rows and depth three. Two balanced x splits followed by two balanced y splits along every path give a 4 × 4 workspace. A fifth column, fifth row, or fifth nested divider fails even if another limit still has room.
- Layout recursively with one CSS pixel per divider. For an x split of available width W, allocate round((W − 1) × ratio) clamped to [minA.width, W − 1 − minB.width] and give B the remainder. Transpose for y. Compute subtree minima with the same sum/max rules including dividers. Round once at each split. Keep the requested ratios during temporary clamping.
- **Small windows.** Use a hard compact viewport of 208 × 144 CSS px per leaf. Give the pane area the larger of its computed minimum and the available client area. If even compact viewports cannot fit, scroll that workspace under fixed window controls. Reveal the focused pane on focus and offer Focus pane. Never silently discard a pane or shrink text to make a grid fit. The existing 580 px window minimum can stay.

### Fit every surface to its pane

Reserve the native window control strip once, using the actual header height (44 px today). Give each leaf one isolated, positioned container with `min-width:0`, `min-height:0`, clipped overflow, a content scroll owner and pane-local portals. Base breakpoints on **container** size. Recalculate from ResizeObserver, coalesced to one animation frame. A divider drag cannot cause a board edit or a physics solve.

| Surface | Regular view | Compact behavior below 360 px wide or 260 px tall |
| --- | --- | --- |
| Whiteboard | Independent center, scale, tool, selection and pointer capture. Inspector at upper right of usable rectangle. | Center the same world point during resize. Keep tools in one row, collapse styles into a swatch button, move secondary actions to overflow. Fit on first open or explicit Fit only. |
| Local graph | Show the linked selection’s one-hop subgraph. Its zoom and scroll center are independent. | Refit the base drawing, retain the user zoom multiplier and scroll. If empty keep the pane open. Replace the old global graph-width preference with the split ratio. |
| Files | Full filename and muted home-abbreviated path, search pinned. | One column, truncate path from the middle, preserve the distinguishing parent and expose full text on focus. Virtualize long lists. |
| Version history | Search, named and automatic versions, date, preview and guarded Restore Version. | List and read-only preview alternate within the leaf if no target board is linked. Keep Return and Restore reachable in a sticky footer. |
| Chat | Transcript, branch control, pinned scope, review card, bottom composer. | Wrap text, allow horizontal scrolling only in code, compress secondary controls to a menu and cap composer height. Short panes can scroll the transcript independently. |

At 520 px or wider use descriptive labels. At 360–519 px shorten labels before hiding controls. Keyboard access must match pointer access. Text editing, model chooser, menus, draft indicators and tooltips use the pane’s own rectangle. Flip or clamp popovers with an eight-pixel inset. If a popover cannot fit, replace that leaf’s body temporarily with a scrollable sheet. Only navigation and Settings cross pane boundaries.

## 3. Document ownership and safe transitions

**Current coupling.** `src/main/index.ts` keeps a single document, resets chat in `setDocument`, and sends one `WindowState`. `src/renderer/App.tsx` owns one canvas ref, local generation, selection, preview and draft. `Canvas.tsx` hosts LocalGraph. `src/main/codex-chat.ts` keeps one pending request and proposal. Cloning these components as-is would create competing saves and send commands to the wrong board.

### Ownership after extraction

| Owner | State and implementation boundary |
| --- | --- |
| Main document registry | One `BoardFile`, `HistorySession`, watcher, serialized mutation queue, revision, generation, conflict and chat controller per live document. Keep `board-file.ts`, `board-history.ts`, `history-session.ts` and `draft-merge.ts` as authorities. |
| Window controller | Layout tree, active leaf, focus return stack, overlays, native menu and renderer subscriptions. Settings, catalog and model preferences remain profile-wide. |
| Renderer document store | One committed snapshot per token and generation, shared text measurement and derived geometry, one pending proposal per document. Broadcast commits to all its views. |
| Pane controller | Local camera, selection, tool, edit buffer, scroll, query, selected version, target/source links, chat scroll and draft visibility. Key by stable pane ID, never child index. |

### Opening, closing and saving

1. Resolve aliases with the existing `isSameFile` logic and canonical paths. Coalesce concurrent opens while resolution is pending. Untitled boards get separate IDs. Duplicate views reuse the document, undo journal and file watcher. After an atomic file replacement, refresh identity without spawning a second copy.
2. Replace singleton `WindowState` ownership with a window descriptor plus document-scoped snapshots and deltas in `src/shared/ipc.ts`. Every command captures window ID, pane ID, document token, expected revision and generation, plus a request ID. Validate the sender, current binding and request lifetime in main. Reject stale work even when a pane ID is reused. Deliver updates only to subscribers and discard old sequences per document.
3. Give each document one edit owner during a drag, text composition or other live transaction. Finish it before starting another edit of that document. If IME composition, validation or a file conflict blocks the handoff, keep the draft and previous focus. Other views can still pan. Editing an unrelated file remains independent. Batch document activity from all panes for reload and autosave guards.
4. Route undo, redo, Save, Save As, history restore, external reload and Apply through one document mutation queue. Preserve 350 ms autosave, digest checks, conflict recovery and history checkpoint rules. Run the existing checkpoint timer across all open documents. Save As rebinds all views of that document to its new path. Block a destination already owned by another live document.
5. Prepare a replacement document before changing the leaf. Run the normal leave guard only when releasing the last reference to the old document. On cancellation or failed open, keep the original layout, query, selection and board. Closing a leaf drops only its subscription. Final release cancels active background tasks and disposes watchers after save/discard decisions. Window close gathers decisions once per distinct document before dismantling any pane. Cancel keeps the workspace open.
6. Finder open focuses an existing view of that file when possible. Otherwise open into the last focused board pane through its guards. If there is no board pane, ask which leaf to replace. Fresh launch with an explicit file gives it priority over restored focus.
7. Persist a versioned `workspace.json` in userData via the existing atomic preference writer. Save split ratios, leaf kinds, stable links, active ID, saved-board locators and cameras. Restore links in a second pass after reopening documents with new tokens. Never store board content, pending edits, chat text or credentials in workspace preferences. Missing paths offer Locate or Choose board. Untitled layouts restore as empty untitled views after guarded close. Malformed state falls back to one empty board and leaves board files intact.

### Pane relationships and input

- **Graph.** Link to a particular board pane rather than whichever pane was focused last. Clicking a graph item changes only the linked view’s selection. A graph without a board view can use its own document binding and a searchable starting node. If a source disappears, keep its document and last valid node, show a relink action and never silently follow a different file.
- **Files and History.** A pinned Files pane has a named opening target. Without one, offer Open here, Split right or Split below. A History pane binds to a document and can preview in a linked board or locally. A detached preview cannot replace another document’s board. History list entries are metadata. Fetch the selected snapshot on demand and ignore late responses.
- **Chat.** One conversation tree, operation queue and draft authority per document. Multiple Chat panes may read the same transcript and have separate scroll positions. Serialize sends for the same document. Pin scope to stable object IDs or a text range and its source generation. Revalidate at send and Apply. A stale scope blocks the operation. A reply to board A never targets board B after a focus change. Preview replaces originals only in the intended live view. Keep history views immutable. The last reference guard must account for pending proposals before discarding them.
- **No visible board required.** A headless document controller must handle validation, history, measurement and AI Apply when only Chat, History or Graph remains. Move command preparation out of the sole `CanvasHandle`. Use one offscreen text mirror per renderer and the same document commit path for every view.
- **Dispatch priority.** Native system dialog → absolute pane → navigator → pane-local dialog or editable input → active pane → window command. Input fields own native text undo, selection, clipboard and IME. Use focus-in and pointer-down capture to select the pane. Wheel/pinch target the surface under the pointer. ⌘± changes only the focused board or graph. No zoom leaks from Chat, Files or History.
- Keep ⌘L and ⌘⇧J as explicit toggles for linked graph and chat views. Reuse a matching pane first. Otherwise create a right split when legal or show a destination chooser. Never close an unrelated view to make space. ⌘I pins a selection to Chat. ⌘/ stays local to the invoking board or Chat pane. ⌘⌥N names the bound board’s version.

## 4. Physics that preserves the tree

**Design choice.** Relax horizontally on shared depth rows. The vertical hierarchy acts as a constraint with a restoring force. A free-floating simulation would let long labels push children above parents. Only members of the same tree affect one another. An arrow to an outside object remains visible and follows its endpoints without dragging another tree into the simulation.

### Existing integration points

- Keep `TreeNode<T>`, `treeDepths`, `layoutTree` and `layoutTrees` in `src/shared/trees.ts` and `board.ts`. Reuse the existing cycle rejection, stable member ordering, component separation, anchor, measured sizes and outgoing edge lists. Arrows are springs, never nodes.
- Extend `tree-layout-mode.ts` and `src/main/layout-preference.ts` with an optional `engine: 'ranked' | 'physics'` field in the profile. Normalize legacy strings, numeric blends and existing objects. Preserve the other two settings on every single-field update. Expose **Ranked / Physics** in Settings → Tree layout. Keep both the Compact branches ↔ Fewer crossings slider and the − / + node spacing slider. A layout preference alone never changes board bytes, undo or checkpoints.
- Extract a pure `tree-layout-physics.ts` function operating on plain arrays of measured nodes, edges, component memberships and stable indices. Pass measurements from `renderer/editor/layout.ts` after fonts load. Use the same placement service for the canvas, AI preview, version preview and local graph subset. Cache by engine and solver version, blend, spacing, ordered members, dimensions and canonical sorted internal edges. Leave absolute tree translation out of the cache key.

### Solver recipe

Use world units and unit mass. The constants below are **initial tuning values**, not measured results. Solve at spacing 1 so changing spacing cannot change sibling order. Apply the existing `spaceComponent` and `rankTopsOf` spacing pass once after solving.

1. Compute depth in topological order. Roots have depth 0. All other nodes use 1 + maximum parent depth. Share a top coordinate across each depth, including disconnected components. Keep the current distance to the next row equal to the tallest label on this row plus `1.10 × (72 + min(24, 4 × max(0, maxChildren − 1))) × spacing`. The first row starts at tree.y.
2. Seed with today’s compact/crossing blend, measured widths and fan distribution. Sort ties by stable member index. Solve each connected component separately. Keep the seed’s legal row order for continuous motion. Use adjacent-order proposals only in the bounded discrete improvement pass. Bypass the solver for singleton and chain components.
3. Each tick accumulate the four forces below from a frozen snapshot. Use equal and opposite pair forces and deterministic order. Avoid randomness, wall-clock-dependent stopping, simulation on idle canvases and forces computed from screen pixels.
4. Integrate with damped velocity, cap displacement and enforce constraints. Score the admissible results against the seed. Publish a single settled set of placements. Pack the components left to right with the current `162 × spacing` gap and center the union of their bounds on tree.x.

| Force | Calculation and intent |
| --- | --- |
| Label repulsion | For nearby rectangles, get the shortest edge-to-edge vector using half widths and heights. With distance d, push apart along its unit direction by `12 × max(0, 1 − d/150)²`. If overlapping or coincident use the seeded left/right order for a stable horizontal sign. Project actual collisions out after the tick. |
| Centering | In component coordinates apply horizontal acceleration `−0.0015 × (x − centerX)`. Multiply by `1 + 0.15 × min(outdegree, 5)` so busy parents tend toward the center. Keep this weak so independent families do not collapse together. |
| Arrow spring | For every internal edge use the center vector from parent to child and its length L. Let preferred length be the larger of the vertical center distance and the sum of the two rectangle radii along this ray plus 72. Use `0.022 × (L − preferred) × unitVector / sqrt(max(1, parentOutdegree, childIndegree))` on the parent, with the opposite force on the child. Clamp division away from zero. This shortens long lateral edges without giving hubs unlimited leverage. |
| Hierarchy | Pull each node’s top toward its assigned row with `0.2 × (rowTop − y)`. If a child is above its legal minimum, apply an extra one-sided correction to that row and its descendants. Enforce exact depth alignment at publication. Never use average parent depth. |

**Keeping the forces meaningful.** X and Y above refer to a node center except for the explicitly named top coordinate. Internally simulate one shared vertical offset per rank, aggregating vertical impulses by mean. Allow a bounded slack of at most eight units while settling, with the first row pinned. Project adjacent rows back to at least the preceding label height plus 80% of their normal gap each tick. Before scoring any candidate use the exact final row tops, including skip-level and shared-child edges. No transient positions are interactive or saved.

### Stability, routing and scaling

- Start with zero velocities. Once per fixed tick set velocity to `0.78 × (velocity + acceleration)`, cap the vector length at 12 and integrate once. Project each row via the existing ordered least-squares `placeRow` with a 63-unit open gap at spacing 1. Remove velocity along any blocked direction. Recentering is a rigid translation. Track maximum projected motion. Stop after eight consecutive ticks under 0.05 units or a fixed 160 ticks. Round only the final coordinates and recheck gaps. On non-finite output or failed validation use the ranked seed.
- For each candidate evaluate the actual smooth routes, including chevrons, using `createArrowRouter` in `arrow-routing.ts`. Keep nine-unit tree endpoint clearance, four-unit obstacle padding plus the current stroke allowance, and the existing short-edge cap. Check every routed segment and curve envelope. Do not depict an impossible path through a label. Preserve the graph record and blocked count. Never accept more blocked arrows than the baseline.
- Compare the seed, settled result and up to two deterministic passes of adjacent sibling swaps or free-slot shifts. Keep the legal candidate minimizing `(1 − b) × compactCost + b × routingCost`. Normalize width, average sibling gap imbalance, total routed length, crossings and bends against the seed with denominators at least one. Start with compactCost = 0.65 width + 0.35 imbalance and routingCost = 0.60 crossings + 0.25 length + 0.15 bends. Use energy then stable member order to break ties. At the crossings endpoint, do not increase measured crossings versus the seed. Reuse the route budget and `spreadFans` for wide families. At final spacing reroute and check safety again. Never reorder on a spacing-only change.
- For up to 96 nodes use exact repulsion. For larger trees index expanded rectangles in a spatial grid, deduplicate pairs and traverse in stable ID order. If a long label would span many cells, keep it in a separate large-rectangle list. Apply a deterministic pair/work budget and fall back to the ranked seed for pathological graphs. Do not run an all-pairs force on the 12,000-node chain fixture.
- **Performance gate.** Measure the synchronous path first. Target under 16 ms for a normal edit on the sample tree and under 100 ms to settle after a larger structural change on the reference Mac. If over budget, move pure calculation into a bundled worker. No DOM or Node access in it. Key jobs by document token, generation, geometry signature, mode and preview ID. Share one result between views. Supersede old jobs, ignore late replies and never commit from a worker. Keep the current valid layout or synchronous ranked seed while pending. Test the packaged worker under the existing CSP before enabling it.
- **Edits.** Rerun on membership, edge, label size, font or layout-mode changes. Cache measurements and skip solving on pan, zoom, pane resize, hover and selection. During a group drag translate the saved relative layout rigidly. Freeze the pointer target until release. On structural commit use the same deterministic settled geometry for `materializeTreePositions`, clipboard and Untree. Retain coordinate clamps and relative placement. If asynchronous, await the matching calculation before materializing and revalidate the generation. Interpolate only safe transitions, disabling animation under Reduce Motion. Use a direct swap if the transition would overlap labels or detach arrows.

## 5. Files and History above the workspace

### One controller, two presentations

Extract filename filtering, catalog refresh, version filtering and async preview state from `BoardSwitcher.tsx`, `HistorySidebar.tsx` and `WorkspaceNavigation.tsx`. Use the same data and operations for ordinary pinned panes and the transient navigator. Keep list scrolling and queries independent per view. The navigator lives at the window root, outside every clipped pane. Opening it does not resize, remount or pan any underlying view.

| Layer | Behavior |
| --- | --- |
| Panes, dividers, pane-local controls | A local stacking context per pane. Menus and tooltips clip to the owning pane. |
| Window controls | The single floating filename, workspace actions and native drag region. Reserve the native traffic lights. |
| Navigator | One dimming surface and one Files or History picker across the client area. It receives pointer and keyboard input. Underlying panes, dividers and nonnative header controls are inert. |
| Absolute pane | Settings covers the client area, including the navigator. Suspend the navigator and retain its selection, query, scroll and origin until Settings closes. Use one modal host to prevent a native HTML dialog from unexpectedly outranking it. |

### Four alternatives to evaluate

| Concept | What is emphasized | Cost |
| --- | --- | --- |
| 01 · Quick switch | Seven horizontal filenames on a shallow left arc, a bright active label and its full path. The board remains visible on the right. | Large lists still depend on search. Recommended default for both modes. |
| 02 · Time dial | A right-side history arc with seven checkpoints and a large read-only snapshot on the left. | More room for comparison, less room for long names. Load only the focused version. |
| 03 · Open in a pane | Eight file marks across a low arc, one full filename and path above, with explicit current, right and below destinations. | Best when managing splits. Short labels need disambiguation on focus. |
| 04 · Compact navigator | A compact seven-entry arc floats across a board, graph and chat layout. Show the source board so the user knows which history is being inspected. | Leaves more context visible but has less space per item. |

Use one interaction model regardless of the chosen art direction. Keep the native window buttons, near-black canvas, restrained gray separators, white active text and neutral gray paths. Keep text horizontal even at the arc ends. Use a small dot or change of weight to indicate selection. The folder and clock icons have no persistent filled tile. Give keyboard focus a visible outline. Maintain the existing light appearance with inverted contrast.

### Geometry and interaction specification

- In the recommended view reserve a header for the two mode controls, search and close, and a slim footer for count and primary action. Let H be the available item-center span. For seven entries set radius R = H / (2 sin 36°). At slot i use angle `−36° + i × 12°`. With the middle marker at (X,Y), place each marker at `(X + R × (cos θ − 1), Y + R × sin θ)`. Mirror for the right side or rotate the track for the bottom. Keep the total sweep at 72° or less. The lower arc has eight slots and seven equal angular intervals. The labels themselves stay level.
- At sufficient height show seven distinct results or eight on the bottom version. Clamp the first visible index to `[0, max(0, count − slots)]` around the active index. No wrapped duplicates or invented items. If fewer results exist center them. Never show empty placeholders for missing rows. On a short window first drop secondary paths on inactive rows, then flatten the arc and allow scrolling with 36 px minimum targets. Prevent text collisions. For narrow widths use the seven-row vertical variant.
- Open focused on the current file or latest version. Search filenames using existing Unicode normalization. History matches names and local dates. Preserve full filenames, home-abbreviated paths, duplicate-name distinctions and permission errors. Prune only confirmed missing entries. Keep folders opt-in. Show a clear empty state with search still active.
- Scroll or ↑/↓ moves one item per step. In the bottom layout also use ←/→ outside search. Keep natural cursor movement in editable fields. Accumulate small trackpad deltas and avoid skipping on momentum. A pointer click selects. Activate a selected entry with another click or Return. Type from the list to search, including the first character and IME composition. Escape closes without committing. Keep the query and selected ID when switching between Files and History. Restore focus to the origin or its surviving neighbor when dismissed.
- **File activation** opens in the captured board target through its normal dirty-file guards. Default to the invoking board when possible. Expose Open here, Split right and Split below as explicit choices, disabling illegal splits. If an origin disappeared, require a new target. Do not silently replace the currently focused pane.
- **Version activation** opens a read-only preview in the captured target while retaining its live camera and selection. An explicit rounded Restore Version action rechecks the token, snapshot and current revision. Commit through the existing undoable restore path. Enter on a version never restores it. Escape from preview returns to browsing, then Escape closes. Preserve live edits and offer a fresh preview if the document changed.
- **Motion.** Dim all panes together over 150 ms. Bring the foreground from 98% scale, eight pixels toward the arc edge and zero opacity to its final position in 180 ms with ease-out. Reverse in 120 ms. Retain the scrim when switching modes. Interrupt from the current visual state if reopened quickly. Reduce Motion removes movement and uses an immediate transition. Never change the board camera or reflow panes to simulate the effect.
- **Accessibility.** One labelled modal dialog, search combobox, listbox with stable option IDs, active descendant, selection, total count and position. Keep focus inside the topmost layer. Announce errors and the selected destination. Maintain 4.5:1 contrast for small text against the brightest part of the dimmed screenshot. Visible focus, active marker and labels must work independently of color.

## 6. Build order and acceptance gates

| Step | Implementation boundary | Acceptance gate |
| --- | --- | --- |
| 1. Preserve the baseline | Capture existing one-board behavior, file round trip, undo, selection chat, graph zoom and tree geometry. Start with a synthetic board. | No feature work until document ownership and tests have explicit boundaries. No private board in source control. |
| 2. Pure layout work in parallel | One owner builds tree physics and preference parsing. A separate owner builds pane reducer, minima, migration and table-driven boundary cases. A third can work on the navigator with sample data. | Pure modules have no dependency on one another or on Electron. No concurrent edits to App.tsx, main/index.ts or IPC contracts. |
| 3. Document registry | Extract the main registry and token-based renderer store behind the existing single-view interface. Move editor-independent commit work out of Canvas. | Existing single-view flows still pass. Two references to one file yield one watcher, one autosave and one undo step. |
| 4. Pane adapters | Render split tree, move graph and Chat out of fixed sidebar ownership, adapt Files and History and implement container rules, pointer and command routing. | Each type works alone, as the only remaining pane, nested and adjacent to another instance of itself. |
| 5. Navigator and absolute pane | Connect the chosen design to real catalog and version sources. Unify layer and focus behavior. Retire the old permanent navigation strip after parity. | Switching or canceling cannot change unrelated panes. Opening Settings over a search preserves its exact state. |
| 6. Integration and performance | Wire the selected solver through document geometry, previews and editing. Restore layouts on startup, test packaged behavior and compare captures. | Document bytes unchanged on view-only actions. No cross-document writes. No stale solver, history or chat result can appear in a different board. |

### Targeted verification for the implementation

- **Reducer.** Generate legal binary layouts through depth four. Split every leaf both ways, validate ancestors, then close it and recover its prior topology. Check 4 × 1, 1 × 4, 4 × 4, asymmetric layouts, illegal fifth splits, divider rounding, invalid ratios, duplicate IDs and missing links. Check restoration at 580 × 400, 1080 × 760 and 1440 × 900.
- **Document safety.** In isolated profiles use two different files, one file through aliases, and two independent untitled boards. Exercise canceled opens, save conflicts, external replacement, closing a pane with an active IME draft, Finder open, Save As, drag cancellation and relaunch. Test delayed chat and history replies while focus moves, including the last live view closing. Run only the relevant cases in `tests/files/board-file.test.ts`, `board-history.test.ts`, `draft-merge.test.ts` and the corresponding desktop specs.
- **Physics.** Extend `tests/unit/trees.test.ts`, `layout-preference.test.ts` and `arrow-routing.test.ts`. Include equal centers, wide formatted multiline labels, multiple roots, isolated members, skip edges, shared children, cycles, a wide fan, dense graph and the existing long-chain case. Repeat runs with shuffled arrow insertion order. Verify finite deterministic geometry, centered bounds, depth equality, positive parent gaps, no box overlap, no unsafe routes, one-step undo and unchanged saved bytes on engine switches.
- **Visual comparison.** Compare ranked and physics at blend 0%, 50% and 100%, at spacing 0.5, 1 and 1.5. Use `examples/field-study.whiteboard` and a read-only copy of the example board when available. Review fit and 100% zoom for label clearance, shared children, long diagonals, uneven fan gaps, blocked connectors, crossings and relative movement after adding one child. The supplied screenshot alone is a visual reference, not numerical benchmark data. Record before/after counts and p95 settle time. Only enable physics by default after review.
- **Desktop interaction.** Add focused specs for pane routing, overlays and physics preferences. Use the relevant cases from `workspace`, `sidebar-layout`, `local-graph`, `region-chat`, `draft-replacement`, `board-history`, `layout-appearance` and `tree-clipboard`. Run packaged focus-sensitive tests serially. Use a fake CLI and temporary boards. Test reduced motion, high contrast, keyboard-only and trackpad use, canceled restore, long paths, duplicate filenames, 0/1/7/8/1000 results and a slow preview returning after dismissal.
- **Release boundary.** Typecheck changed interfaces and inspect the final packaged app in both appearances. Preserve legacy board JSON. A user can go back to Ranked with one setting. Corrupt workspace preferences recover independently of saved boards. Do not ship changes to the native app as part of this planning round.
