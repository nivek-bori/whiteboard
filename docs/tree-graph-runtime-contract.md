# Tree/Graph runtime and persistence contract

## Scope and gates

- **Authority:** `TREE_GRAPH_IMPLEMENTATION_PLAN.md` §§6, 8, 13, amended by `TREE_GRAPH_EXECUTION.md`. This document assigns the missing Phase 3/4 seams; it does not enable them.
- **Phase 3:** implement and test the runtime with synthetic fixtures and an injected persistence port. Keep live activation disabled. The Phase 2 developer flag `--tree-graph-v2` and isolated-profile requirement authorize model testing, not unacknowledged live physics.
- **Phase 4:** implement acknowledged ordinary actions, guarded position amendments, lifecycle barriers, and recovery. Enable runtime only after immediate release persistence and same-action settlement pass packaged tests.
- **Outstanding solver gates:** cold 300-node cost, settling latency, and single-tick contact jumps remain unresolved. The 37 focused prototype tests do not establish renderer performance.
- **Behavior:** local yielding; ordinary drops reflow locally; Tree parents carry descendants; unrelated branches stay nearby; far Graph drops return toward the Graph. Pins track accepted gesture coordinates exactly. Tree order changes only deliberately during a held drag, never during release settlement.

## Current call paths and required seams

| Existing path | Integration point |
| --- | --- |
| `BoardView` mounts `Canvas` through `Documents.mountBoard` / `mountSubwindow` | Register a view against one document/scope runtime; attach a pose-only sink and measured sizes. |
| `Canvas.advanceGesture` → `changeGesture`; `scene` derives move/resize previews | Retain gesture, snapping, modifier, and camera calculations; send their final accepted world coordinates as exact runtime pins. Do not apply both the old moved-board preview and a solver displacement. |
| `pointerUp` → `commit` → `Documents.updateScope` → `publish` → `boards.update` | Managed moves/resizes instead finish one runtime transaction; commit all affected scope positions and deliberate order once. Ordinary unrelated actions retain their existing semantics. |
| `refreshLayout` → `measure` → `measureBoxes` → `publishLayout` | Separate cached intrinsic size measurement from position overlay composition. Feed actual size changes into Documents; position frames never remeasure DOM. |
| `Documents.updateScope` / `syncSubwindow` call `Canvas.load` | Preserve these replacement paths for actual reloads; add a pose-only publication path that never calls `load`. |
| `Canvas.load` clears gesture, capture, draft, composition, layout and route memory | Prohibited for previews, pose acknowledgements, and neighbor motion while typing. |
| `Documents.receive` installs boards only on a newer revision | Handle transaction acknowledgements separately; neither a same-revision ack nor main state echo is an external replacement. |
| `BoardFile.applyEditorUpdate` → `HistorySession.record` → `scheduleSave` | Add explicit accepted/rejected/no-change results and transaction binding; current `void` send and save scheduling are not durability acknowledgements. |
| `HistorySession.scope(path)` → independent `BoardHistory` | Resolve the scoped frame explicitly. Root `WindowState.historyFrame` is not a subboard frame identifier. |

## Phase 3: state and ownership

### One runtime per editable scope

- **Key:** `(document token, stable owner-ID path)`, encoded as a tuple/JSON key, never pane ID, current selection, or display title. `[]` is the root. Resolve through `boardAtPath` / `setBoardAtPath`; preserve detached owners and existing `keepOwners` behavior.
- **Owner:** add a runtime map to `DocumentRecord` in `documents.ts`. Each entry owns measured sizes, engine, position/order overlay, subscribers, epoch, transaction and clock. Multiple root/subboard views of the same path share one engine.
- **Committed data:** `doc.local.board` remains the complete materialized document. Pre-release overlays never change it. Apply scoped patches to the latest compatible document, not a captured full-board snapshot.
- **Transaction state:** load epoch, transaction ID, baseline generation, input pane, pin IDs, all scope start positions and Tree lists, affected IDs, immutable released pose, accepted frame identity, latest cumulative pose, sequence, and `idle | held | release-pending | settling | sealing`.
- **Do not serialize:** velocities, local resistance references, contact state, counters, caches, scheduler times, or runtime epoch. Persist only approved model fields and position amendments.
- **Excluded views:** `VersionPreview`, history snapshots, LocalGraph, chat and AI draft overlays never create/wake engines or publish measured geometry. LocalGraph remains its own one-hop display. Ancestor panes retain their own scoped runtime when a nested board moves.

### Minimal proposed runtime surface

These names are new implementation contracts, not existing methods:

| Operation | Contract |
| --- | --- |
| `install(board, sizes, epoch)` | Construct exact saved top-left positions, zero velocities, asleep; may accept later size registration without waking. Used for open/reload/history/recovery. |
| `subscribe(view)` / unsubscribe | Publish `{epoch, positions, orderPreview}` to matching editable panes; no persistence or simulation per subscriber. |
| `measure(changes, cause)` | Accept measured `w/h` tagged with epoch, scope, and content/width/font measurement identity; reject stale reports. `restore` registers sizes asleep; `edit` uses the geometry activation below. |
| `begin(pane, selectedIds)` / `pin(points)` | Capture entire scope pose/order once; pin only directly held IDs. Preserve each selected node's offset; descendants remain free reciprocal bodies. |
| `cancel()` | Invalidate callbacks, discard all held movement/order, restore exact scope baseline asleep, release capture through originating Canvas; no history action. |
| `release()` | Freeze the ordinary action before unpinning, send to persistence port immediately, then continue same engine with order frozen. |
| `edit(before, after, cause, ids)` | Typed causes distinguish geometry, topology/mode, and restored snapshots; never infer wake intent from arbitrary React render or board reference changes. |
| `finish(reason)` | Freeze, flush newest released pose and seal through persistence port; resolve only when the requested barrier is complete. |
| `advance(elapsed)` | Fixed 120 Hz steps, at most 8 catch-up steps; discard suspended backlog. No DOM, IPC or file operations inside solver steps. |

- **Size ownership:** use the active editing pane for its draft/resize measurement; otherwise the first ready matching view supplies committed measurements. Reports with unchanged identity/size are no-ops. A second pane mounting, zooming, focusing, or finishing font loading cannot wake a restored board.
- **Frame publication:** update view geometry only when it changes; zero ongoing animation loop while asleep. Pose sink merges x/y into cached measured rectangles and updates `layoutRef` plus rendered layout together, so hit testing, routes, selection and visuals agree in that frame.
- **Native editing:** preserve the existing draft, rich-editor element and selection/composition state. Overlay coordinates may reposition its container; neither acknowledgement nor neighbor movement rewrites its text DOM.
- **Content rebasing:** Canvas command construction must read the latest materialized coordinates through a non-resetting committed-board synchronization path. Never build the next command from stale pre-settlement x/y or overwrite text from a pose echo.

### Geometry versus topology activation

`LayoutPhysics` currently has constructor-fixed nodes/edges/groups, `beginDrag`, `pin`, `release`, `wakeForEdit`, `tick`, and pose/order readers. It lacks topology replacement, passive measurement replacement, and a restore/reset API.

1. **Geometry-only edit:** call `wakeForEdit(editedIds)` on the old measured arrangement **before** changing sizes or positions. It captures pre-edit layout forces and origins, then activates only affected components plus discovered contacts/Graph shafts. Update dimensions while preserving the intended top-left anchor; text remains pinned while typing. Batch changed dimensions behind one capture. Existing `pin(id, point, size)` follows this ordering, but a passive measurement is not a pin/wake operation.
2. **Topology/mode edit:** seal the prior released transaction; validate the complete structural command atomically; sample the old relationship/order forces at the current measured positions; install the new topology; retain that **old** force baseline by stable node ID. New nodes have zero prior force, deleted nodes are dropped. Activate surviving members of affected old components plus affected new components, including both sides of joins/splits and contact discovery.
3. **Required solver extension:** expose an ID-keyed pre-edit baseline and an optional constructor/edit initializer that maps it into new bodies/groups, or an equivalent atomic `replaceTopology(before, after)` inside the solver. Keep private `Body` identities out of Documents. Force sampling must cover the old scene independently of a previous edit's active-group filter; discard prior drag references after sealing.
4. **Resulting force rule:** new relationship force minus the retained old baseline preserves the new-link/mode/order delta while stabilizing unrelated pre-existing strain. Retain an old unilateral order-pair contribution only when that directed accepted pair survives. After remapping, balance the baseline over surviving IDs in each new force-connected component; new IDs retain zero prior force. Otherwise a deleted strained bridge can impart perpetual component translation, or a reversed order constraint can leave a one-sided force that never stops. Keep collision and shaft forces outside that baseline. Do not capture the new topology's force as its own cancellation baseline.
5. **Forbidden shortcuts:** rebuilding the new engine then calling `wakeForEdit` cancels newly added force; a general `wake()` reawakens unrelated strain. Neither satisfies topology activation. Preserve the baseline until this edit settles; do not recapture every frame.
6. **Restoration:** no force activation at all. Reconstruct from accepted snapshot and measured sizes asleep. The first later genuine edit captures its own baseline from that restored pose.

### Gesture and lifecycle rules

- Start the runtime gesture only when `advanceGesture` crosses its existing drag threshold. Plain click, unchanged multi-selection, and unchanged pins must preserve pose/order/sleep exactly.
- Apply snapping/axis constraints once in `gestures`/Canvas, then pin the resulting top-left coordinates. Tree descendants follow through solver forces; do not pretranslate them in Canvas.
- During held movement, publish reordered per-parent/root lists as a preview; on release freeze them with the ordinary action. A shared child remains one physical body with independent parent lists.
- Escape/pointercancel before release restores every affected neighbor and list; after release it freezes/seals the recorded action. Board Undo while held cancels the preview and then performs existing board Undo.
- Increment epoch before accepted external replacement, history checkout, document disposal, or incompatible scope removal. Ignore late measurement, rAF and acknowledgement callbacks from older epochs. A rejected/conflicting reload must not discard local work.
- Closing the input pane cancels its held gesture; closing a non-input pane does not. Released settling survives while another view uses that scope. Last visible view/background freezes and flushes rather than depending on background rAF.

## Phase 4: acknowledged actions and pose amendments

### IPC and document sequencing

- Add a typed transaction descriptor to the ordinary update path and a narrow `layoutPose` variant, with preload promise/ack transport. Keep existing v1 non-layout calls compatible. A release request has a stable request/transaction identity; retries reuse it.
- **Release response:** `rejected`, `unchanged` with no amendable frame, or `accepted` with token/path/epoch/transaction, scoped track/frame, and accepted document generation. Distinguish accepted history identity from completed durable receipt; save errors remain dirty/retryable.
- `HistorySession.record` currently returns no result and `BoardHistory.append` skips identical boards. Return whether the scoped frame changed; never infer success from the previous `history.frame` after a no-op.
- **No-op release:** keep no binding. If already-active dynamics later first change the pose, send that changed state as this transaction's ordinary action immediately and await its new frame; do not amend the previous unrelated action or wait for sleep.
- **Document lane:** serialize root/scoped ordinary updates, text updates and pose acceptance against one document generation/file lane. Scope history tips remain independent. Materialize each queued action against latest accepted coordinates before assigning its next generation; do not queue stale full-document snapshots.
- **No invented text coalescing:** preserve every existing native content update as an ordered ordinary action. Only pose updates may replace a latest pending pose. Local draft editing remains synchronous while persistence proceeds.
- Do not put renderer-completion IPC behind `index.ts`'s `actionQueue`: Save/history actions already hold that queue while awaiting `requestEditor`, which would deadlock the acknowledgement needed to finish. Use the per-document mutation/save ordering and let completion IPC run during the request.

### Pose storage, bounds and durability

- Request identity: token, stable scope, load epoch, transaction, scoped frame, expected committed generation, increasing pose sequence. Payload: complete cumulative changed x/y positions relative to the immutable release frame, existing IDs only, legal finite coordinates. No dimensions, content, arrows, mode, order, or version changes.
- Validate the open binding, matching current scoped tip and document generation before mutation. Wrong scope/epoch/frame, stale sequence, Undo/reload/finished binding → reject without reopening. Identical sequence and payload → idempotent acknowledgement; conflicting retry → reject.
- Add the versioned binding record and atomically write it with `pose(track, frame, data)` in `BoardHistory`; update effective `lastBoard` and `HistorySession`/`BoardFile` materialized board without `record`/append. Return the next generation. Do not call the old ordinary update path for each tick.
- Keep **one amendment in flight plus one latest pending pose**. While release ack is pending retain only latest pose. After acknowledgement dispatch an eligible latest pose at most every 100 ms; sleep/Save/close/conflicting edit bypass the interval for final flush. This is periodic checkpointing, not a trailing debounce.
- Preserve `append`'s immutable-parent difference when a pose exists. Carry settled coordinates into later frames; never rewrite a parent or apply its pose globally. Markers retain copied pose BLOBs; automatic/named checkpoints must freeze the applicable pose before marking, not reference mutable live head data.
- Existing `scheduleSave` queues immediately and already follows a write with the newest dirty generation. Add receipt identity and pending-save recovery metadata to that path; do not describe scheduling as successful durable save.
- Receipt identifies the effective scoped frame/pose set and whole-file generation/digest. SQLite binding/pose atomicity does not include JSON replacement. Retain pending-save identity until the file replacement succeeds; reconcile predecessor digest on startup and preserve external conflicts. Open recovered bindings seal asleep.
- Named boards acknowledge file durability only after verified history/file completion. Untitled boards need durable history/workspace recovery identity, not a false claim of a named JSON write. Save/close final receipt must match the frozen latest pose.

### Barriers and text/resize

| Trigger | Required sequence |
| --- | --- |
| New drag, structural command, mode switch, paste or AI edit | Freeze and flush/seal previous binding; rebase new command onto latest materialized pose; capture old forces before applying structural change. |
| Resize release | Commit final dimensions and all moved positions once; unpin and amend positions only thereafter. |
| Enter text editing | Seal prior layout; retain native draft DOM; capture old geometry forces before applying measured text changes. |
| Each text content update | Seal/flush preceding frame's geometry; publish this content action with latest coordinates; bind neighbor motion to its actual acknowledged frame. No extra layout undo action. |
| Native text Undo/Redo | Preserve native command; its resulting content enters the same ordered text path. Never translate it into Board Undo. |
| Text finish | Flush and seal latest geometry on that text frame; retain `textEdit` update/finish identity and current native undo behavior. |
| Explicit Save while held | Complete current accepted gesture exactly once, stop capture, commit and flush/seal; later pointer input cannot recommit it. Current `Canvas.finish()` rejects gestures and needs a reason-aware extension. |
| Save/close/quit/history step | `Documents.handleRequest` becomes async; finish drafts/held gestures as appropriate, await release/pose receipts, then `editorResult`. Honor expiry and document identity after awaits. Failure keeps dirty/open state. |
| Undo/Redo or history checkout | Finish/cancel as specified, invalidate epoch before installing recorded geometry, install asleep. Never replay solver dynamics. |
| Other scope mutation | Serialize generation updates; seal incompatible bindings before the mutation. Never reuse root frame for nested path or discard nested boards from a scope pose. |

## Worker boundaries and order

1. **Solver worker:** `src/shared/layout-physics.ts` and focused solver tests only. Implement passive restore/size registration and old-force topology activation; keep known contact/latency gates visible. No Canvas or persistence changes.
2. **Runtime worker:** new `src/renderer/editor/layout-runtime.ts` and `tests/unit/layout-runtime.test.ts`; inject clock and persistence port, test full state machine with fakes. May proceed alongside main persistence work once IPC shapes are agreed.
3. **Main persistence worker:** `shared/ipc.ts`, `preload.ts`, `main/board-history.ts`, `history-session.ts`, `board-file.ts`, `index.ts`, and relevant file/history tests. Wait until Phase 2 C3 releases these files; preserve its isolated flag and activation notice behavior. Own protocol definitions centrally.
4. **Renderer integration worker:** `documents.ts`, `components/Canvas.tsx`, `PaneWorkspace.tsx`, `editor/layout.ts`, `gestures.ts`, and `App.tsx` request handling, plus renderer tests. One owner across Phases 3/4; integrate disabled runtime first, acknowledgements/barriers second. Coordinate with routing before touching Canvas; routing geometry modules can proceed independently.
5. **Coordinator:** review APIs before integration, package serially, run focused packaged tests and activation gates. Phase 3 alone remains disabled; no merge or feature enable implied by this contract.

## Regression contracts

- **Pure runtime:** one engine for two panes; exact multiselect pins; no-op click stays asleep; shared-child order freeze; cancel restores full scope; stale epochs ignored; eight-step cap; no pending rAF after sleep; no DOM calls; topology join/split/mode force delta survives while distant components stay exact.
- **Measurements:** late font/mount/zoom cannot move restored poses; content/width change measures once; top-left text anchor preserved; stale second-pane size rejected; ordinary obstacle resize activates intersecting Graph shafts, including chained contacts; unrelated resize retains settled drops before/after reopen.
- **Renderer:** previews shared across root duplicates and subwindow duplicates with independent cameras; dragging one pane keeps capture; neighbor motion preserves contenteditable element, composition and native Undo; hit tests/routes use displayed geometry; history/LocalGraph create no runtimes; no Canvas.load on pose frames.
- **Protocol/history:** release plus many poses = one action; cumulative overlay replacement including return-to-baseline; identical retries; wrong-scope/stale/out-of-order rejection; no-op then residual movement; nested/root interleaving; next immutable delta carries settled coordinates; frozen markers remain frozen; Undo/Redo restores exact final poses asleep.
- **Lifecycle/recovery:** Save while held commits once; close/background freezes latest; request expiry does not authorize stale work; failures retain dirty state; crash between history, pose, file replacement and receipt recovers at least acknowledged release and exact acknowledged final save; conflicting external JSON is preserved.
- **Packaged proof:** two-pane drag/cancel/release, native typing/Undo with moving neighbors, scoped Undo, release-before-sleep relaunch, final Save/relaunch, and actual renderer performance on cold/settled workloads. Solver replay screenshots alone do not satisfy these checks.
