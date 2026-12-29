# Phase 2: versioned model and writer integration

## Entry gate and scope

- **Status:** model and writer foundation implemented on `feat/tree-graph-model`; isolated activation and history integration are under packaged review. Normal launches remain v1. Live physics is not enabled.
- **Review boundary:** Phase 1 feasibility evidence supports implementing the versioned foundation behind isolated activation. The current prototype uses drag-start sibling thresholds with bounded local yielding. Its ordering interaction remains under user review; the foundation does not finalize that interaction policy or enable production migration.
- **Authority:** `TREE_GRAPH_EXECUTION.md` contains the latest decisions. Tree crossings below 30° are forbidden; Graph may retain shallow crossings. Crossing geometry belongs to later routing work, not persisted topology validation.
- **Deliverable:** version-preserving readers, strict v2 validation, explicit legacy activation, shared topology commands, all writer guards, immutable legacy history access, and protected first v2 writes.
- **Excluded:** live physics, pose-amendment IPC, new mode controls, crossing paint, and motion tuning. These are later phases.

## Resolved engineering contracts

### Versioned types and codecs

- Keep the existing containers and one public `Board` union: `LegacyBoard | ActiveBoard`, discriminated by `schemaVersion: 1 | 2`.
- Reuse common box/arrow fields. A box may reference `Board` recursively; validation requires all nested and detached-owner subboards to use their root's version. Avoid a generic type parameter propagated through the whole application.
- Legacy records keep the existing optional `layout`, `members`, inert `x/y`, and offsets. V2 component records form a second discriminated union:
  - Tree: `layout: 'tree'`, members, inert coordinates, optional inert offsets, and required `order: { roots, children }`.
  - Graph: `layout: 'graph'`, members and inert compatibility fields, with no `order`.
- `parseBoard`, `parseBoardFile`, and `validateBoard` preserve and validate the incoming version. They never migrate. `serializeBoard` preserves the version rather than selecting the current version through `emptyBoard()`.
- Keep the v1 schema and validator behavior unchanged, including acceptance of legacy reverse pairs and longer cycles. Add the closed v2 schema, generated validator/declaration, and version-aware error messages. Generate both validators through the existing script; do not add generated comments.
- `emptyBoard(version)` and missing-subboard fallbacks use their owner's version. A new editable document uses v2 only in the final activation commit; intermediate foundation commits retain the current default. `nullPrototypeBoard`, `canonicalBoard`, flatten/inflate, clipboard creation, and empty draft baselines must not reset a v2 board to v1.
- `validateActiveBoard` or equivalent narrowing checks the complete recursive v2 contract. V2 validation rejects malformed components, reverse pairs, and Tree cycles; it never repairs them.
- `migrateLegacyBoard` is a separate pure entry point, returning the active board plus removed-edge records containing scope path, arrow ID, and reason. It is called only at named activation boundaries.

### V2 topology and order

- Every weak component of at least two boxes has exactly one component record; no singleton record exists. Components derive from arrows, never old membership arrays.
- Tree roots are exactly its zero-indegree members. A child list contains exactly each immediate target once; shared children appear in each applicable parent list. Graph records have no ordering fields.
- Topology preflight returns either a complete immutable candidate or a structured failure with a real cycle witness. Callers may keep current no-op behavior for a rejected pointer preview, but accepted AI operations must surface the error rather than silently succeeding with the unchanged board.
- Preflight redirect as removal plus addition atomically. Source mode is determined from the pre-edit source component; an ordinary source connected to an existing component inherits that component's mode. Two ordinary boxes become Graph.
- Merge keeps the winning component ID. Split preserves the old ID on the surviving component containing the smallest member ID; allocate the other IDs in sorted component order. Keep untouched sibling order, filter deleted references, and seed newly exposed roots/children by saved x-coordinate then ID.
- Deletion removes only selected boxes/arrows and incident arrows. It must normalize remaining component records without deleting descendants or detached subboards.
- Migration first removes the larger-ID edge of each reverse pair, then deterministic DFS back edges. Use sorted node IDs and outgoing target/edge IDs with an explicit stack. Recompute components and Tree orders without moving any box.
- Deterministic migration IDs need no hashing dependency: process components in smallest-member order, reuse the smallest available relevant legacy component ID, then use a reserved checked prefix plus increasing integer for remaining groups. Existing keys are reserved. Reuse only representable inert metadata and restrict offsets to surviving members; these fields never become anchors.

### Native commands, clipboard, AI, and draft merge

- `commands.ts` routes every v2 add/remove/redirect through the shared topology preflight. Legacy command behavior remains available only for compatibility tests/readers while activation is staged.
- Clipboard envelope version can stay 1 because it already encloses a separately versioned board. V2 fragments retain mode/order on each connected copied piece, remap every node/arrow/component/order identity, and remove singleton metadata. Nested boards need independent deep identity remapping as well as the outer fragment; no reference may reconnect to the source board implicitly.
- Decode old fragments without conversion, then migrate them explicitly at paste into an active v2 destination. Never migrate the destination to normalize a paste.
- `applyCodexProposal` already executes an indexed operation array. Make that order an explicit proposal contract: stage the entire ordered sequence on a private candidate and publish only after all operations pass. Merge winners follow that documented sequence, not map iteration. Unknown or unordered batch representations must be rejected.
- `codex-chat-edits.ts` must consume the shared preflight result. Its current duplicate endpoint validator must not remain an inconsistent second policy.
- `draft-merge.ts` currently merges boxes/arrows and only prunes legacy membership. For v2, preserve live order unless the proposal explicitly changed it, rebase topology changes through shared normalization, and fail conflicting mode/order decisions. Reject version mismatches before the field merge. Preserve existing AI-protection checks before and after merge.
- An active v2 editor/AI payload cannot replace the document with v1. Unknown versions fail before normalization. Missing nested-board construction must match the active root's version.

### History namespace and legacy previews

Use the existing SQLite file with **versioned v2 track keys**, not a second history database or new global timeline. This is a smaller boundary than changing all marker identities.

- Preserve existing v1 root and scope path keys byte-for-byte. Use a distinct v2 key such as `v2:<JSON [canonicalFile, boardPath]>` for both root and nested tracks. Scope discovery and rename/Save As use that same version-aware encoding.
- Frame and marker IDs remain globally unique SQLite integers, so existing IPC/workspace `{id, frame}` references need no second-store discriminator.
- Store the track's board version on the `BoardHistory` instance and reject mismatched ordinary records/traversals. Include version in equality decisions; current `difference`/`sameFrame` omit it.
- The first v2 frame is a full baseline with `parent = NULL`. Never append a v2 delta to a v1 chain, and never let ordinary Undo cross the format boundary.
- Keep v1 frames, pose BLOBs, markers, and redo chains unchanged. On v2 track creation, copy legacy marker metadata into the v2 track while referencing the original immutable frame IDs and frozen marker pose BLOBs. Copy aliases so already-open legacy version panes still resolve. A migration checkpoint may reference the exact effective v1 cursor without changing its original track.
- Reuse the marker-copy/alias pattern already used by `bind`; do not instantiate the mutating v1 constructor merely to preview/import old history. Read the relevant legacy track/marker rows directly. Current constructor appends an external frame and can create automatic checkpoints.
- A copied legacy marker is still a v1 snapshot. `preview`, workspace version views, and exports decode it with v1 validation and show the recorded cycles unchanged. `applyHistory(..., 'restore')` explicitly migrates that snapshot before it becomes editable, then records one ordinary v2 restore action.
- Undo/Redo remain per scoped track. Root and nested scopes share a document generation/file save, not one cursor. Retain `HistorySession.scope`, stripping of subboards, and current scope restoration semantics.
- Save As copies legacy marker aliases together with v2 markers; rename changes only versioned path keys. Source legacy rows remain untouched. When destination history is retained, test both its legacy and v2 checkpoints.
- Untitled recovery uses existing UUID identities. Validate the recovered board's version before selecting its track. Migrating a recovered v1 document creates a separate v2 track; do not invoke the old untitled track's pruning close path. Preserve its source recovery rows/frame ownership and snapshot until the v2 workspace replacement succeeds.
- A test must run the frozen old v1 reader against the shared store after v2 writes: it should select only the original v1 path keys and reconstruct its old frames, never interpret v2 data. This is the compatibility proof for the namespace choice.

### Legacy disk activation and backups

- `readBoardFile` remains a raw, version-preserving read. Its digest/canonical/image-tail cache describes disk bytes, not the migrated in-memory document.
- At explicit file open/import or legacy-history restore, create the v2 editable candidate and migration report. Keep the accepted disk revision separately. Opening alone must not mark the generation dirty, start layout, or rewrite the file; explicit Save or the first real edit writes v2.
- `BoardFile` reload fencing must preserve the previous **active board** as well as the previous raw `Revision`. Assigning `pending.previous.board` directly can otherwise reinstall v1 after an active v2 edit.
- Ordinary editor/AI updates and external replacements of an already persisted v2 file reject downgrade before repair. A pending legacy conversion may re-read a changed v1 source only through its explicit reload/activation boundary, with a new source digest and report.
- Before the first in-place v2 write, retain exact original bytes, including images, using a nonclobbering sibling backup name and source digest. Do not reconstruct the backup from canonical JSON or copy a source that no longer matches the accepted revision.
- Retain a WAL-consistent history snapshot with Node's existing `node:sqlite.backup` API; it is declared by the installed Node types. Do not copy only the live `.sqlite` file. The database contains every document's history, so store its full snapshot in app-private migration backup storage, never beside an individual board where it could be shared as that board's companion. A migration receipt links the private history snapshot to the exact original-byte board backup, source digest, and affected track identities. Record the separate backup locations in the migration report; selective history export is unnecessary for this phase.
- Create backups before replacing the source. Backup failure leaves the source intact and save dirty/retryable. Retry verifies and reuses the completed backup for the same source digest instead of multiplying files. A fresh source digest requires a distinct backup.
- Save As to a new destination leaves the original source untouched; ensure its existing history is retained and carry the new v2 baseline/markers into the destination track. Do not require an extra user confirmation for the already-authorized legacy cycle deletions.
- Backup completion and the initial v2-history baseline are not a claim of Phase 4 release durability. JSON/history reconciliation after crash, pose bindings, and durable acknowledgements remain separate gates.

## Ownership and commit sequence

Three implementers can work with these nonoverlapping file boundaries. Foundation contracts land first; do not parallelize final activation with writers that are still v1-only.

| Owner | Exclusive files | Commit-sized work |
| --- | --- | --- |
| **A: model/topology** | `src/shared/board.ts`, new `board-topology.ts`, `subboard.ts`; v2 schema/validators and generator; CLI validator; board/topology/subboard unit tests; `docs/AGENT_EDITING.md` | **A1:** discriminated model plus version-preserving recursive codecs, v1 behavior unchanged. **A2:** strict topology, deterministic migration/report, component normalization and order. Publish the pure preflight/migration interfaces for B/C. **A3:** versioned nested fallback fixes, CLI fixtures and writer-format documentation. |
| **B: edit writers** | `src/shared/commands.ts`, `board-clipboard.ts`, `draft-merge.ts`; `src/main/codex-chat-edits.ts`, agent-format prompt in `codex-chat.ts`; `src/renderer/documents.ts`; their focused unit tests | **B1:** shared preflight at arrow/deletion commands and atomic ordered AI operations. **B2:** complete/partial/nested clipboard identity and mode/order preservation. **B3:** version-aware accepted draft merge and renderer replacement guards; no new Tree/Graph control UI. |
| **C: persistence/activation** | `src/main/board-history.ts`, `history-session.ts`, `board-file.ts`, `index.ts`, `workspace-session.ts`; shared history/workspace/IPC metadata only if needed; focused file/history tests | **C1:** v2 track namespace, immutable v1 previews, full v2 baselines and copied marker aliases. **C2:** raw-vs-active revision boundary, backup protocol and explicit legacy activation. **C3:** Save As/rename/untitled/external replacement/history-restore paths, then activate new editable v2 documents only after all writer checks pass. |

- **A/B dependency:** B may inspect and prepare tests in parallel, but commits B1–B3 compile against A1/A2. A does not edit commands or clipboard to fix their compiler errors; report the required adaptation to B.
- **A/C dependency:** C may implement/test namespace mechanics independently, but activation uses A's version-preserving decode and pure migration result. C owns the entire `main/index.ts` integration seam.
- **B/C dependency:** C3 is last. The coordinator checks the writer inventory before enabling production v2 activation. Any renderer/UI file outside these ownership lists requires reassignment rather than concurrent edits.
- **Coordinator:** review commits, run relevant checks, package serially, update branch variation app/zip, and keep unrelated baseline fixes. No merge into main without the user's request.

## Focused acceptance and merge gates

| Boundary | Required regression evidence |
| --- | --- |
| Codec | V1 round-trips unchanged; v2 Tree/Graph/nested/detached round-trips preserve all metadata; mixed/unknown versions reject; canonicalization never downgrades. |
| Migration | Same output under box/edge input permutations; deterministic reverse/back-edge removal; exact positions/formats/images/subboards; no repair on v2; second conversion is not reachable. |
| Commands | Ordinary connect Graph; source-wins merges; Tree-cycle witness; Graph long-cycle survival; reverse rejection; redirects atomic; component split/singleton behavior. |
| Clipboard/AI | Whole/partial/nested copies independently remap references; ordered batch modes deterministic; invalid final operation publishes nothing; accepted-draft rebase retains unrelated live order; downgrade rejected. |
| History | Full v2 baseline has no v1 parent; original v1 rows unchanged; old-reader proof; raw legacy preview with cycle; migrated restore and one v2 Undo; root/nested Undo independence; marker aliases across Save As and reopen. |
| Backup/file | Open makes no write; first Save preserves exact v1 bytes and readable SQLite backup; failure before backup completion leaves source intact; retry reuses verified backup; external source change cannot be overwritten; image-tail save preserves image data. |
| Recovery | Recovered legacy untitled document migrates without pruning its source frames; v2 workspace reload selects correct tracks; stale v1 updates cannot reactivate migration. |

Run only the suites covering these changes: board/topology/commands/clipboard/draft-merge/Codex/subboard unit tests and history-session/board-file/workspace file tests, plus typecheck and explicit v1/v2 CLI fixtures. Packaged UI regression belongs to the final integrated revision; passing a Node codec test does not close live persistence gates.

## User decisions still required

- **Ordering threshold policy:** the current question is whether deliberate reorder uses sibling positions captured at drag start or their moving positions. This supersedes the earlier replay approval request because fallback movement influenced that replay's order result. Keep the v2 order contract provisional until the current answer and corrected prototype evidence are reviewed.
- **No other Phase 2 product choice is required by this inspection.** Version namespaces, backup names, deterministic ID allocation, and explicit array-order semantics are implementation details under the accepted plan.
- **Later routing gate:** exceptional missing-shaft display remains unapproved. It does not block the v2 file contract and must not be invented while implementing it.
