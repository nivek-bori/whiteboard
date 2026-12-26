# Independent Recursive Subboards — December 23

## Goal

Make each subboard a complete whiteboard document/view linked to its parent object, rather than data embedded in that object. Keep an open subboard pane bound to its original subboard when selection changes elsewhere. Support recursion, independent pane state, persistence in the owning `.whiteboard` file, and chats that can target any whiteboard pane.

## Product model

- **Whiteboard document**: one primary board plus a registry of subboard data stored beside the primary board data in the same `.whiteboard` file.
- **Parent connection**: an object stores a stable subboard reference; the reference is the connection. Subboard contents and view state do not live inside or inherit identity from the owner object.
- **Subboard view**: a first-class workspace pane bound to `(document, subboard reference)`. Selecting another object never retargets an existing pane.
- **Recursion**: every subboard is itself a whiteboard scope and can open a child subboard pane; repeat without a product-imposed shallow nesting limit. Validation still rejects invalid references and cycles.
- **Chat targeting**: a chat pane can bind to any board/subboard pane and follow that specific target until the user changes the chat target. Selection changes do not silently change it. A chat can be moved/rebound explicitly through the existing pane-targeting interaction.

## Data and file format

1. Replace recursive inline `Box.subboard?: Board` with a stable reference field; place board payloads in a sibling subboard registry in the `.whiteboard` document.
2. Define canonical ID/reference rules, reachability, duplicate/reference validation, cycle handling, deletion behavior, and serialization ordering before implementation.
3. Keep schema version 1 compatibility if the validator can unambiguously migrate legacy inline subboards during parse and serialize them in the new canonical shape. Otherwise introduce an explicit format version and a lossless migration path.
4. Ensure legacy files load without data loss; first save writes the canonical new form. External reload, conflict detection, board history, clipboard, import/export, and undo must include changes to subboard records.
5. Deleting an owning object must not silently erase independent subboard data if another valid link or open pane references it. Define orphan cleanup only when no references and no open workspace pane remain; preserve recoverability through undo/history.
6. `.whiteboard` remains a self-contained file; no sidecar directory or separate files unless a hard constraint in the existing file layer requires one.

## Workspace and interaction

- Promote subboard panes from a special one-per-document tool to normal workspace panes with stable board identity, their own camera and selection, open/close, split/move/replace, and persistence across selection changes and relaunch.
- Permit nesting: a subboard pane can open a child reference in another pane, and the child can open its own child.
- Remove implicit retargeting in selection paths. The parent owner ID stays associated with the opened link only.
- Support explicit parent navigation from a subboard without losing its data or silently changing another pane.
- Make chat target identity explicit at board scope (document plus optional subboard reference), and ensure context mentions/edits resolve in that exact board.
- Preserve pane-count limits, pane validation, stale-owner messaging, current splitting conventions, accessible keyboard/empty states, and close/replace safeguards.

## Implementation seams to inspect

- Data/schema: `src/shared/board.ts`, `src/shared/subboard.ts`, `schema/whiteboard-v1.schema.json`, generated validator, clipboard and history helpers.
- Persistence: `src/main/board-file.ts`, `src/main/history-session.ts`, external-file watcher/reload, board tests.
- Workspace state: `src/shared/workspace-session.ts`, `src/shared/pane-layout.ts`, `src/main/workspace-shell.ts`, `src/main/pane-documents.ts`.
- Renderer/editor: `src/renderer/documents.ts`, `src/renderer/App.tsx`, `PaneWorkspace.tsx`, `PaneTools.tsx`, `Canvas.tsx`, `ChatPane` and relevant placement/command handlers.
- Chat context: chat state serialization, context insertion, scoped edit validation, draft preview/apply, and AI protection.
- Tests: board validation/migration, file round-trip/history/conflicts, workspace restoration, pane interactions, nested subboard edits, chat targeting, deletion/orphan safety.

## Phases

1. **Contract and migration** — settle canonical shape, reference identity, legacy normalization, cycles/orphans, history semantics; add parser/schema tests before changing renderer assumptions.
2. **Document access layer** — add scoped board lookup/update operations so editor, history, AI protection and persistence can address main or subboard data by identity.
3. **First-class panes** — bind pane records to board identity and remove selection-based singleton/retarget behavior; preserve independent camera/selection and workspace restoration.
4. **Recursive opening and parent navigation** — make subboard panes use the standard open/split/move/close model; allow child links recursively.
5. **Chat target binding** — target a board pane by stable identity, preserve the target while selection changes, and scope mentions/edits correctly.
6. **Compatibility and edge cases** — test deletion, dangling references, close/reopen, relaunch, external reload/conflict, history undo/redo, clipboard and AI edits.

## Acceptance criteria

- Selecting a different parent object leaves an already-open subboard pane on its existing subboard.
- A subboard can open a child; child and parent data, cameras, and selections remain independent.
- Multiple subboard panes can coexist when workspace layout permits, including panes at different nesting depths.
- Chat can explicitly target the primary board or any open subboard and keeps that target through unrelated selection changes.
- Save/reopen and workspace relaunch preserve all subboard data and open-pane identities.
- Legacy inline files migrate losslessly and remain valid; new canonical files use references plus sibling registry data.
- Invalid, dangling, duplicate, or cyclic references fail safely with a useful error, never silently losing board content.
- Relevant unit, file, and packaged Electron tests pass; run only tests covering touched behavior, plus typecheck.

## Risks and explicit constraints

- Existing code assumes recursively embedded board payloads in many traversal paths. A scoped accessor must avoid half-migrated code interpreting references as inline boards.
- History and AI-protection boundaries currently compare nested payloads recursively; both must observe subboard-only edits under the new identity model.
- The user asked for independent subboards in the same `.whiteboard` file; external sidecars are out of scope.
- No unrelated feature cleanup, dependency addition, package/release action, or changes to pre-existing user work.

## Implementation result

- `.whiteboard` persistence now stores a top-level `subboards` registry with stable owner-path references. The parser still accepts legacy inline files and inflates them to the editor's existing runtime board shape; serialization writes the referenced sibling-record form.
- Workspace pane state stores the nested owner path. Selection changes do not retarget an open pane; child subboards can open recursively, and each chat stores its target board path.
- Typecheck and 8 focused Vitest files passed (243 tests). Packaged subboard/chat scenarios and file round-trip passed after updating the file-read helper to parse the canonical file format.
- Two packaged pane-placement scenarios remain unverified: center drop-zone classification reported `left`, and a split preview's bounds (442×1315) differed from the committed pane (480×1400). These are isolated to placement preview geometry; no subboard data loss was observed in the passing file/history scenarios.
