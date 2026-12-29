# Tree/Graph transaction API

## Decision and compatibility

- **Scope:** concrete Phase 3/4 contract complementing `tree-graph-runtime-contract.md`; Phase 3 alone remains disabled. The Phase 4 main lane is available only to the isolated developer layout launch.
- **Transport:** add one acknowledged `boards:transaction` invoke and one `boards:durability` invoke. Keep `boards.update(EditorUpdate): void` for legacy documents and activity-only notifications. Managed v2 board/content/text-finish mutations all use the acknowledged lane; never mix their generations with fire-and-forget board writes.
- **Ownership:** Documents serializes mutations for a document, including all scopes; main independently validates that sequence. Main assigns the next generation. A runtime receives a scope-bound persistence port and never guesses document generations or reads root `historyFrame`.
- **Acceptance versus durability:** transaction acceptance establishes history/binding identity and immediately schedules saving. A separate durability request observes/retries that accepted write. Runtime may continue after acceptance; Save/close must await durability. Do not hold the mutation lane while awaiting file I/O.
- **No new text grouping:** preserve every existing text update as an action. Coalesce only pending position checkpoints.

## Shared IPC types

The main persistence worker owns these exported types centrally in `shared/ipc.ts`; the runtime imports them as types after that initial publication. Use existing `Board`, `EditorUpdate['textEdit']`, `DocumentState`, and legal-coordinate validation.

```ts
type ScopePath = readonly string[];
type PositionMap = Readonly<Record<string, { x: number; y: number }>>;
type DocumentHead = { revision: number; generation: number };
type LayoutIdentity = { epoch: string; transactionId: string };
type LayoutBinding = LayoutIdentity & {
  path: ScopePath;
  track: string;
  frame: number;
};
type SaveTarget = {
  token: string;
  checkpointId: string;
  head: DocumentHead;
};
type TransactionBase = {
  requestId: string;
  token: string;
  expected: DocumentHead;
  activityVersion: number;
  active: boolean;
};
type ActionRequest = TransactionBase & {
  kind: 'action';
  path: ScopePath;
  board: Board;
  textEdit?: EditorUpdate['textEdit'];
  layout?: LayoutIdentity;
  restore?: true;
};
type LayoutPoseRequest = TransactionBase & {
  kind: 'layoutPose';
  binding: LayoutBinding;
  sequence: number;
  positions: PositionMap;
};
type LayoutSealRequest = TransactionBase & {
  kind: 'layoutSeal';
  layout: LayoutIdentity;
  path: ScopePath;
  binding?: LayoutBinding;
  sequence: number;
};
type TextFinishRequest = TransactionBase & {
  kind: 'textFinish';
  path: ScopePath;
  session: string;
};
type ReloadResolutionRequest = TransactionBase & {
  kind: 'reloadResolution';
  acceptExternal: boolean;
};
type EditorTransactionRequest =
  | ActionRequest
  | LayoutPoseRequest
  | LayoutSealRequest
  | TextFinishRequest
  | ReloadResolutionRequest;

type AcceptedBase = {
  requestId: string;
  head: DocumentHead;
  save: SaveTarget;
};
type ActionAck = AcceptedBase & (
  | { status: 'accepted'; kind: 'action'; changed: true; binding?: LayoutBinding }
  | { status: 'accepted'; kind: 'action'; changed: false; binding?: never }
);
type PoseAck = AcceptedBase & {
  status: 'accepted';
  kind: 'layoutPose';
  binding: LayoutBinding;
  sequence: number;
  changed: boolean;
};
type SealAck = AcceptedBase & {
  status: 'accepted';
  kind: 'layoutSeal';
  layout: LayoutIdentity;
  path: ScopePath;
  sequence: number;
};
type ControlAck = AcceptedBase & {
  status: 'accepted';
  kind: 'textFinish' | 'reloadResolution';
};
type TransactionRejection = {
  status: 'rejected';
  requestId: string;
  code: 'invalid' | 'identity' | 'stale-head' | 'reload-pending'
    | 'stale-binding' | 'sequence' | 'request-mismatch' | 'history-failed';
  message: string;
  state?: DocumentState;
  retry: 'same-request' | 'resolve-head' | 'never';
};
type EditorTransactionAck = ActionAck | PoseAck | SealAck | ControlAck | TransactionRejection;
type DurabilityRequest = { requestId: string; target: SaveTarget };
type DurabilityAck =
  | { status: 'durable'; requestId: string; target: SaveTarget; receiptId: string;
      storage: 'named-file' | 'untitled-recovery' }
  | { status: 'pending' | 'failed'; requestId: string; target: SaveTarget;
      message: string; retryable: boolean }
  | { status: 'invalidated'; requestId: string; target: SaveTarget; message: string };
```

- `ActionRequest.board` is the complete **edited scope**, not the document root unless `path=[]`. Main materializes it into its latest document with `setBoardAtPath`; retain existing child/detached-owner semantics. Validate every path owner; `boardAtPath` alone silently returns empty boards for missing owners and is not authorization to create arbitrary scopes.
- An action carrying `layout` is a release/content/topology action eligible for position settlement. `restore` cannot carry `layout`; it uses the existing prepared history traversal or validated restore path, seals bindings and invalidates runtime epochs. `textEdit`, when present on `action`, must have `phase:'update'`; finish uses the separate control request.
- `epoch` is a fresh renderer lifetime identifier for an installed scope; transaction IDs are fresh within it. They are binding fences, not main-issued authority: token, revision, generation, path, current track/tip and binding state are also validated. Never reuse them after restore/disposal.
- `SaveTarget.checkpointId` is an opaque persisted main identity for an exact accepted effective state. Its record contains canonical file identity/digest and the applicable scoped track/frame/pose identities. A renderer cannot manufacture a target from a generation number.
- A no-op action still returns a usable target for the already accepted state, but no binding and no redundant frame/file write. A root action that legally changes only nested content can advance the document head without creating a root frame or binding. Pose/finish/seal and an Undo across equal visible boards may update metadata without changing board generation. Their returned targets cover that metadata.
- Restrict pose keys to existing live boxes in the binding scope and finite legal x/y. Reconstruct a complete cumulative overlay against the immutable frame; omitted keys return to immutable coordinates. An empty map removes previous positional differences. Existing `withPose` expects whole Box values: build those from immutable boxes in main, never accept whole Box payloads from the renderer.

```ts
interface BoardBridge {
  transact(request: EditorTransactionRequest): Promise<EditorTransactionAck>;
  awaitDurability(request: DurabilityRequest): Promise<DurabilityAck>;
}
```

Preload implements each with `ipcRenderer.invoke`. Main checks `trusted(event)` and looks up `documents.document(token)`. Neither handler enters the global `index.ts` action queue, whose Save/history work can already be waiting for renderer completion.

## Scope-bound runtime persistence port

- **Solver adapter agreement:** capture `oldEngine.captureTopologyEdit(affectedIds)` before structural mutation, then construct `new LayoutPhysics(boxes, edges, orders, capturedEdit)`. Include both edited endpoints and added/removed IDs; unknown old IDs remain activation seeds. Sampling covers old forces independently of active-group filtering.
- **Sizes:** `registerSizes(ReadonlyMap<string, LayoutSize>)` preserves exact top-left positions without waking. For a genuine geometry edit, call `wakeForEdit(ids)` before `registerSizes`; default construction and restored measurement registration stay asleep.

Documents constructs this port for one `(token,path,epoch)`. The runtime owns transaction identity, position sequence and its one-in-flight/latest-pending pose policy; Documents injects the current acknowledged document head **when dispatching**, not when the runtime queues work.

```ts
type ReleaseInput = {
  requestId: string;
  transactionId: string;
  board: Board;
  textEdit?: { id: string; phase: 'update' };
};
type PoseInput = {
  requestId: string;
  binding: LayoutBinding;
  sequence: number;
  positions: PositionMap;
};
type SealInput = {
  requestId: string;
  transactionId: string;
  binding?: LayoutBinding;
  sequence: number;
};
interface LayoutPersistencePort {
  release(input: ReleaseInput): Promise<ActionAck | TransactionRejection>;
  pose(input: PoseInput): Promise<PoseAck | TransactionRejection>;
  seal(input: SealInput): Promise<SealAck | TransactionRejection>;
  durable(target: SaveTarget): Promise<DurabilityAck>;
}
```

- `release` captures the release board once. It goes through the same Documents ordinary-action queue as text/topology edits; it is not delayed until sleep. On accepted `changed:true`, bind only the returned scoped frame. Unpin after freezing the release action; local settlement can proceed while its acknowledgement is pending.
- After accepted `changed:false`, retain the transaction identity but no binding. If residual motion first changes its scope, call `release` again with a **new request ID** and the first changed pose, keeping that transaction identity. Main permits this unbound transaction until sealed; it must not attach it to the preceding frame.
- Start sequence at 1 after binding. Same sequence means the identical checkpoint; sequences may skip because superseded pending poses are never sent. Main requires a strictly higher sequence or an exact idempotent retry.
- `seal` follows the final pose acknowledgement and names that exact last accepted sequence. With no binding, sequence is 0 and sealing simply retires the no-op transaction. Do not invent a frame to seal. No more poses after seal.
- Release acceptance immediately starts its save; Documents also tracks `durable(ack.save)` for status/recovery evidence without blocking subsequent pose acceptance. Failure does not resend an ordinary action or create another history entry.

## Documents generation lane and rebasing

### Managed document state

Keep existing `doc.local.board` as immediate optimistic content, and add authoritative accepted state plus queued intents:

```ts
type ScopeActionIntent = {
  requestId: string;
  path: ScopePath;
  apply(currentScope: Board): Board;
  textEdit?: { id: string; phase: 'update' };
  layout?: LayoutIdentity;
  restore?: true;
};
type ManagedDocumentLane = {
  accepted: { head: DocumentHead; board: Board };
  pendingActions: ScopeActionIntent[];
  inFlight?: EditorTransactionRequest;
  latestSave?: SaveTarget;
};
```

- `apply` is an in-process reducer, never IPC. Build it from the actual changed fields/command when Canvas commits. Unchanged x/y are read from `currentScope` at dispatch; explicitly dragged/resized positions are intentional writes. Preserve each native text value as its own reducer. A whole stale Box replacement would overwrite acknowledged neighbor geometry and is forbidden.
- Preserve intentional structural changes, including nested-board creation/deletion, when building these reducers. Do not infer user intent from the newest physics overlay: a pose-only rebase cannot silently erase a pending structural edit or promote preview movement into an authored position change.
- Keep accepted generation distinct from local edit count. Existing `publish` increments `doc.local.generation` optimistically; the managed branch must instead use the lane's accepted head for wire requests and a separate pending/dirty indicator. Existing v1 behavior stays unchanged.
- Dispatch exactly one mutation at a time per document. Form the scope board from accepted document plus the next intent; attach latest activity fields and accepted head. On acceptance install the main-returned head, materialize the accepted scope/pose locally, then replay remaining reducers for optimistic display. A late acknowledgement never rolls back later draft content or replaces its DOM. If a newer revision notification precedes the acknowledgement, retain the accepted result but resolve that revision before further dispatch; never lower revision or blindly overwrite the replacement.
- Before another ordinary action, flush/seal released bindings that are incompatible with it. For a first implementation, serially seal all released bindings in that document before an ordinary action; this preserves independent scope history without a second compatibility algorithm. Held previews remain local and cannot publish an obsolete root board.
- Compatible pose mutations from different scopes can interleave: scope A pose at generation 10 returns 11; scope B uses expected 11 and returns 12; A's next checkpoint uses expected 12 with its unchanged A frame binding. A binding's original release generation is not a permanent equality requirement.
- Main accepts only the **current** expected head, then increments generation exactly once for a changed effective document. Metadata-only seal, text finish, or no-op returns the existing generation. Acknowledged generation is monotonic within the document; history tips remain per scope.
- Activity-only notifications continue through `update` using acknowledged generation and their independent activityVersion. For managed v2 documents, reject fire-and-forget `board` or `textEdit` mutation payloads so no second writer bypasses the lane.

### Pending external revisions

1. If main has an unresolved `pendingReload`, return `reload-pending` before mutating the transaction; include current state. If revision/generation differs without such a pending reload, return `stale-head`.
2. Pause dispatch; decide using existing conflict rules, plus **pending intents, held previews and open layout bindings**, not only optimistic generation comparison. A tentative external notification does not itself erase local drafts.
3. Send `reloadResolution` against the notified current head. It carries no board payload. On rejection of the external revision, main restores its accepted pre-reload board using `pendingReload.board`/`fenceReload`, preserving already accepted local transactions and marking the file conflict. It does not record queued renderer content. On acceptance, install external content, close bindings, clear incompatible intents and epochs, and restore asleep.
4. Resume retained intents against the accepted head after resolution. A request rejected before acceptance may be rebuilt with a new request ID after this explicit rebase. Never alter an already-sent request under its old ID or blindly replay it against unrelated replacement content.
5. Existing `acknowledgeReload({...current, board})` may record the entire optimistic renderer board; **do not use it for managed v2 reload resolution**, or queued native text/actions can collapse into one unintended frame. Keep the old path for v1.

## Main and history entry points

```ts
class BoardFile {
  applyTransaction(request: EditorTransactionRequest): Promise<EditorTransactionAck>;
  awaitDurability(request: DurabilityRequest): Promise<DurabilityAck>;
}
type HistoryActionResult = {
  changed: boolean;
  track: string;
  frame: number;
  binding?: LayoutBinding;
};
class HistorySession {
  recordAction(request: ActionRequest, materializedDocument: Board): HistoryActionResult;
  amendLayout(request: LayoutPoseRequest): { board: Board; changed: boolean };
  sealLayout(request: LayoutSealRequest): void;
}
```

- `recordAction` operates through the scoped history resolved from `request.path`; it must return actual changed/no-change, not infer it from `frame` after `record`. Preserve existing prepared traversal handling for restore; restore acknowledgement is not a newly appended layout action.
- `amendLayout` returns the updated **complete materialized document** after replacing only the target scope's positions. Update HistorySession's internal board as well as BoardFile.board, so subsequent record/recovery/prepare paths see the effective pose.
- BoardHistory owns transaction identity/result storage and atomic frame/binding or pose/binding changes. Persist a canonical request fingerprint with its result; the request ID is the idempotency key. Pose sequence and binding are a second independent fence.
- Existing `HistorySession.queue` catches storage errors and retains pending operations. `recordAction` cannot treat return from `record` as durable acceptance. Flush the exact operation and obtain its recorded result; on failure retain identity for retry rather than enqueue a second record.
- An action can initialize nested scopes when inserting content. Root and scoped history stores for one document share a SQLite connection. One transaction commits each touched scope, binding, exact effective checkpoint and accepted result. A failed transaction rolls back every touched scope and its cursor cache. A separate request claim preserves the fingerprint for an exact retry. Restart sees either every scope completion or none.
- Use a per-document mutation queue for acceptance, separate from `BoardFile.io`. Acceptance validates, commits history/binding/result, applies the new effective board/head and enqueues save before resolving. File writing stays on existing `serialize`/`scheduleSave`; do not await that I/O from inside the mutation queue.
- `awaitDurability` validates its opaque target, awaits or retries that target's save/recovery record, and resolves a durable receipt only once recorded history and file/recovery state meet it. A newer durable pose can satisfy an earlier released-state target only through recorded same-action ancestry/sequence coverage, not merely `savedGeneration >= target.generation`.
- Each named checkpoint records the verified predecessor and staged file digest before replacing the file. It records a durable receipt after replacement and parent-directory sync. Reopen compares raw bytes against the pending write chain rooted at the last durable digest for that document revision. Earlier historical digests do not authorize replacement. Recovery reconciles before history initialization, seals old bindings, and retains unrelated disk replacements as conflicts. Untitled checkpoints store exact board and scoped recovery identities in SQLite and verify retained image payloads before acknowledging durable recovery.
- Save As seals and commits held edits without waiting on the old destination, then saves the selected destination. Its journal snapshots the source scopes, frame poses, redo stacks, markers and aliases before replacement. Recovery can fork that snapshot without changing the origin's cursor or including its later edits. For an untitled origin, the transfer gives its captured frame dependencies durable ownership before writing the destination. Discarding the origin can still prune its later unshared frames. The new destination receipt retires only the original checkpoint IDs covered by the transfer. A developer launch without live layout enabled leaves pending managed recovery evidence untouched. Legacy activation backups remain separate.
- Node's filesystem digest check and rename remain separate operations; this protocol is not cross-process compare-and-swap. Preserve predecessor/recovery evidence and external conflicts, and report the remaining replacement race accurately rather than claiming an atomic transaction spanning SQLite and JSON.

## Barriers and retry semantics

```ts
type LayoutBarrierReason = 'next-action' | 'save' | 'close' | 'background'
  | 'history' | 'text-start' | 'text-finish' | 'escape';
type LayoutBarrierResult =
  | { status: 'complete'; target?: SaveTarget }
  | { status: 'blocked'; message: string };
interface DocumentLayoutBarrier {
  finish(token: string, reason: LayoutBarrierReason, expiresAt?: number): Promise<LayoutBarrierResult>;
}
```

- Barrier is renderer orchestration, not another wire mutation: freeze relevant runtimes; finish/cancel held gestures according to the runtime contract; drain action/pose acceptance; send final cumulative pose; seal; await file/recovery durability for Save/close/background. New-action/text/history barriers require accepted final pose and seal, with saving already scheduled, but do not hold every following keystroke behind a JSON write. Text updates remain locally immediate while this ordered work runs.
- `Documents.handleRequest` becomes async. Send `editorResult.allowed=true` only after the required barrier, checking token/epoch/expiry again. Main's existing five-second request timeout does not cancel accepted writes; timeout returns false and keeps the board open/dirty. A later retry observes existing identities, never repeats the action.
- **Lost transport result:** resend byte-identical request with the same request ID, including its original expected head. Main checks idempotency **before** current-head rejection; return the original acceptance even if later generations exist. Renderer never moves its acknowledged head backward on that replay.
- **Same ID, different payload:** `request-mismatch`, no mutation. **History failure before complete acceptance:** `same-request`, keep operation pending and preserve identity. **Save failure after acceptance:** retry durability only; the ordinary action remains accepted and dirty. **Stale binding/finished epoch:** terminal for that binding, never reopen it through retry.
- A rejected request with `resolve-head` may be replaced only after the explicit reload/state reconciliation above; changed expected head requires a new request ID. Main caches/persists accepted results, but transient history failure may later become accepted under the identical request after its pending journal completes.
- Runtime keeps one pose request in flight and one latest unsent pose. An accepted final seal retires the binding even if file saving fails; durability retry must still succeed without accepting more poses or creating another action.

## Required cross-worker contract tests

- Release no-op → no binding; residual motion → first changed action; repeated release/pose/seal → identical result with no extra frame.
- Root and subboard checkpoints interleave against current document generation; roots do not receive nested frame IDs; stale generation does not partially mutate history.
- External notification between dispatch and ack; local queued typing survives rejected reload as separate frames; accepted replacement rejects stale poses and installs asleep.
- Text input while pose/save is in flight; immediate native draft preserved; next action carries settled coordinates through immutable-parent delta reconstruction.
- Final pose returns a node to release coordinates using an empty/removal cumulative entry; text/size/style never change through pose storage.
- History failure after some scopes record; process/retry does not duplicate completed frames; release result arrives only after the complete operation is established.
- Save/history request awaiting renderer completion can receive transaction acks without global-action-queue deadlock; request timeout never reports successful Save/close.
- Lost acceptance versus failed file write produce different retries; acknowledged final receipt restores exact poses asleep; an unrelated newer generation cannot falsely satisfy an older target.
