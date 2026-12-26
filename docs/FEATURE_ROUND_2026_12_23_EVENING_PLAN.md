# Whiteboard evening implementation plan — 2026-12-23

## Objective and constraints

Implement the requested interaction refinements as one compatible feature round:

- Slightly stronger exponential mouse-wheel zoom above 100%, preserving the current response below 100%; no new settings.
- Atomic list marker-plus-space cursor movement and selection; four-space nesting actions; muted checked items with a faint gray strike.
- Dark-only application; remove the tree tool, its runtime layout/physics, and dependent tree-only UI.
- Independent chats for root and nested whiteboards, with strictly local board context.
- Full path pane titles, Control+C chat navigation, one-third top/bottom drop activation, flush pane headers, and no top-right Chat button.

Preserve the existing uncommitted work. Do not reset, checkout, reformat unrelated files, or introduce code comments. Do not install over or stop the user's running `/Applications/Whiteboard.app`. Build and inspect a separate packaged copy with an isolated profile. Ship one ZIP containing one `Whiteboard.app`.

Research references:

- `FEATURE_ROUND_2026_12_23_EVENING_CHAT_RESEARCH.md`
- `FEATURE_ROUND_2026_12_23_EVENING_EDITOR_RESEARCH.md`

## Decisions and interpretation

| Topic | Decision | Consequence |
| --- | --- | --- |
| Chat identity | Root document token plus immutable owner-ID path | Rename, selection, focus, and pane rearrangement cannot retarget a conversation |
| Root path | `[]` | Root and child chats use the same orchestration |
| New chat placement | Existing pane-placement interaction | Control+C focuses an existing same-board chat or starts placement for its new chat |
| Control+C | Physical Control modifier; not Command | macOS Command+C remains copy |
| Chat transcript persistence | Retain current in-memory behavior | Pane assignment restores after relaunch; this task does not introduce persisted conversation history |
| Chat scope | Immediate boxes/arrows of the assigned board only | Descendants, ancestors, and siblings stay out of prompts and cannot be edited through this chat |
| Drop activation | Top third and bottom third activate horizontal splits | Split remains half-height; this does not introduce one-third pane sizes |
| List storage | Preserve existing plain text and UTF-16 offsets | No arbitrary text migration or replacement of native editor undo |
| List indentation | New indent/outdent actions move four spaces, twice the current two | Legacy two-space lists still parse; one outdent never removes more indentation than exists |
| Tree removal | Remove grouping/layout/physics tool; retain the independent Local Graph pane using its existing ordinary graph layout | Existing boxes/arrows and saved coordinates remain; legacy tree metadata is inert compatibility data |
| Light mode | Remove switching and light style branches | Startup, native dialogs, menus, canvas, settings, and previews stay dark |

The user subsequently cancelled the `a`/`b` controls: zoom is mostly satisfactory and should only become slightly more exponential above 100%. The final wheel contract below supersedes the initial research recommendation.

## Workstream 1 — Board-scoped chat orchestration and panes

### 1. Identity, records, and lookup

1. Introduce or reuse one normalized scope representation: `{ token, boardPath }`, where `boardPath` is an owner-ID array and root is `[]`.
2. Encode a path with `JSON.stringify(path)` or an equally collision-free encoding. Do not join IDs with `/`; do not use display titles or pane IDs as conversation identity.
3. Move `draft`, `hidden`, `savedChat`, `captureChat`, and `contextInsertions` out of the single root document record into a per-path `ChatRecord` map owned by that document.
4. Provide exact-scope operations such as `chatRecord(token,path)`, `chatId(token,path)`, and `chatSource(token,path)`. Keep unrelated `toolId` callers explicit; do not silently return the first root-token chat.
5. Source pane remains only a focus hint. Resolve a matching active board first, remembered matching source second, another matching board third. An absent source is valid when its chat still exists.
6. All board views of the same scope share one chat. Root, child, and grandchild chats may coexist. Opening an existing scope focuses it; never mutate another chat's `targetPath` to satisfy the request.
7. Retained hidden chat components use stable composite keys and mount exactly once per scope. Closing/reopening a chat preserves its own in-memory composer/history/draft without affecting siblings.

### 2. Opening and focus orchestration

1. Resolve the active binding: root board → `[]`; subwhiteboard → its `ownerPath`; chat → its `targetPath`.
2. Complete active text editing through the existing finish/preflight path before changing pane focus or starting placement. Preserve unfinished text and existing failure handling.
3. Existing matching chat → focus pane and composer. Matching active chat → focus its composer without creating a duplicate.
4. No matching chat → enter existing pane placement with the exact resolved path. Placement commit creates that scope's pane and record. Placement cancel must not create a stray conversation or mutate a sibling.
5. Historical version panes remain read-only and do not silently target the live root. Local Graph panes retain their existing independent visualization behavior; their chat action must resolve their explicit source board scope rather than silently guessing.
6. Context insertion is scoped too: validate selected IDs in the immediate assigned board, enqueue only to its chat, and acknowledge only that queue. Repeated IDs in two different subboards must never collide.
7. Closing a source pane leaves its chat associated with the same board. Closing the final root-document reference aborts/removes all descendant threads using the existing document lifetime rules.

### 3. Bridge and main-process thread isolation

1. Extend shared/preload contracts so `send`, `stop`, `applyDraft`, and `discardDraft` identify the board path. Connection selection remains a global service concern where currently appropriate.
2. Validate token and path syntax at IPC boundaries. Resolve the path against the current root on every send and apply; syntax validation alone is insufficient.
3. Key backend history, pending draft, active request, and applying controller by the same composite scope identity.
4. Keep request UUID correlation for web-progress events; include scope if needed for deterministic filtering. A sibling stop, discard, or response must not alter another thread.
5. Root-document reset/close iterates all scopes belonging to that token and aborts each. Global connection reset retains its existing all-thread semantics.
6. Missing/deleted target → unavailable state and a clear failed operation. Never fall back to the root board. Undo restoring the owning path may restore availability.
7. Preserve current revision/generation checks and full-root atomic commits. Scope identity does not replace the native document token used for disk writes or history.

### 4. Prompt projection and edit confinement

1. Resolve `target = boardAtPath(fullRoot, boardPath)` and obtain `stripSubboards(target)` for the prompt. The prompt's operation IDs are local to that target; operation paths are `[]`.
2. Strip descendant data from every model-visible board payload, including pending-draft base/candidate and conflict descriptions. Do not leak content by embedding a full root snapshot elsewhere in the prompt.
3. Rewrite system instructions that currently advertise nested cross-board edits. State the assigned board's boundary consistently with the tool/schema contract.
4. Retain full-root snapshots privately in main for protected-object checks, draft merge, concurrency, undo, and final persistence. Never replace the stored root with the stripped prompt projection.
5. Reject returned model operations with nonempty local `boardPath`; then prefix validated immediate operations with the assigned scope when applying against the retained root, or apply against the full scoped board and splice back with `setBoardAtPath`. Choose one approach and test its boundary; do not combine permissive variants.
6. Ordinary updates to an owning box preserve its hidden subboard field. AI deletion of an owner containing a nonempty child must reject rather than silently discard that board; the current registry cannot retain arbitrary orphan boards.
7. Pending drafts remain scope-owned. Applying merges against the latest full root so concurrent sibling/root/descendant edits survive. Conflicts in the same fields still reject. Preserve AI-protected objects through the existing rules.
8. Scope drafts may be full-root internally, but the renderer projects base/candidate into the matching canvas. Root chat changes appear on root canvas; child changes appear on child canvas. `SubwindowPane` must no longer hardcode `codexDraft={null}`.
9. View/apply actions focus a canvas with matching scope, when one exists. A closed matching canvas does not authorize focusing or editing another board.

### 5. Workspace restore and migration

1. Persist `targetPath` for each chat pane and `ownerPath` for each subwhiteboard pane using the existing workspace format.
2. Treat omitted legacy chat `targetPath` as root `[]`.
3. Repair remembered chat source only to a live board view with the same token and path. If none exists, leave source absent.
4. Normalize duplicate restored same-scope chat panes deterministically so only one component owns that thread; preserve valid pane layout where possible by converting a redundant pane to its assigned board or using existing safe fallback behavior.
5. Do not serialize transient active request/controller data. Preserve intentional transcript non-persistence across application quits.
6. Preserve Local Graph workspace bindings. Remove their tree-layout preference dependencies while retaining their ordinary board source association.

### 6. Titles, shortcuts, and layout

- Build a shared display path from the root filename stem and each owner's first-line label: `college_essay/"A sky-blue Rivian…"/"brainstorming ideas"`.
- Quote owner segments with JSON escaping so slashes, quotation marks, and backslashes remain unambiguous. Empty/missing labels use stable owner-ID fallbacks. Identity never changes when labels do.
- Subboard caption uses this full path; chat caption uses `Chat: <same path>`. Preserve full text for tooltip/accessibility while existing ellipsis handles narrow panes.
- Change the default macOS Chat shortcut to Control+C. Migrate a persisted old default chord while preserving explicit custom assignments. Reserve normal Command+C copy. Detect shortcut conflicts without resetting every preference.
- Remove top-right Chat button, its props, imports, and dead handlers. Chat stays reachable through the shortcut/menu and board-scoped flow.
- In `paneDrop`, change vertical thresholds to `< 1/3` and `>= 2/3`; keep existing horizontal quarter/half zones and incoming ratios.
- Remove the split-stage header-height top offset. Update the matching hit-testing/header-inset math, drag preview geometry, divider extension, and title-safe clearance together.
- Upper-row pane titles sit at the top of the whiteboard. Native traffic lights and remaining top-right controls must remain clickable and not cover title text. Avoid introducing a second empty header band.

## Workstream 2 — Lists, wheel response, and settings

### 1. Wheel response refinement — final user steering

No gain/exponent inputs, Navigation settings category, preference files, IPC, or new state plumbing. The user cancelled those controls.

- Keep the existing exact mouse-wheel flow below and at scale 1: `d(scale)/d(detents) = gain × scale^1.3`, with the existing gain.
- Above scale 1, use a modestly stronger exponent such as `1.45`, preserving the same derivative at the 100% boundary. This increases response progressively above 100% without a sudden jump.
- Integrate the piecewise flow exactly. If an event crosses scale 1, compute detents required to reach the boundary under the starting branch, then integrate the remaining detents under the other branch. Do not choose one branch for an entire crossing event.
- Preserve reciprocal/reversible input and event-partition consistency away from min/max clamping. Handle floating-point boundary tolerance and finite inputs safely.
- Preserve existing wheel-vs-trackpad classification, line/page normalization, fractional detents, three-detent outlier cap, Ctrl-pinch behavior, two-finger pan, Shift-scroll behavior, and pointer anchoring.
- Keep all navigation function signatures and callers unchanged; this belongs only in the existing navigation helper and its focused tests.
- Test unchanged below-100% output, stronger above-100% output, continuous crossing, reversal through 100%, partition consistency, clamping, zero input, and unchanged pinch/pan behavior.

### 2. Atomic marker selection

- Use `ListItem.markerStart` and `contentStart`; the atom is the complete canonical marker and its following space: `• `, `☐ `, `☑ `, and `12. `.
- Keep stored text and formatting offsets unchanged. Do not rewrite the editor DOM on every arrow press or make the entire editor use a new model.
- Add a pure offset helper and a renderer selection helper. Unmodified ArrowLeft/ArrowRight crosses the atom in one step; Shift variants extend selection across the entire atom while preserving anchor and backward direction.
- Exclude Alt/Meta/Control word/line navigation, composing input, and keyCode 229. A noncollapsed ordinary selection collapses according to native left/right semantics before atomic movement.
- Clicking inside the marker is permitted; the next arrow snaps to the appropriate boundary. Outside marker ranges, preserve native behavior.
- Do not change ordinary spaces, non-list punctuation, fenced code, or native clipboard content. Native undo must still treat text edits normally.

### 3. Four-space nesting actions

- Keep two-space grammar recognition so existing lists remain parseable.
- One indent/outdent moves two parser depth units, i.e. four spaces. An old two-space child outdents to zero, never negative.
- Apply the same offset amount to selected list subtrees and owned continuation lines; preserve relative nesting. Update soft-enter/continuation behavior and numbering calculations consistently.
- Preserve number renumbering, nested todo states, inline formats, forward/backward selections, and single native undo transaction.
- Do not rewrite all existing board text merely to change indentation. New nesting actions visibly move twice as far.

### 4. Checked todo presentation

- Derive checked ranges from canonical `☑` list markers, independently of whether the label is interactive. Saved formats and object colors remain unchanged.
- Render the checked row's content darker and less saturated using the original effective object color mixed toward a dark neutral. White becomes gray; all named palette colors remain supported. Preserve original color on uncheck.
- Draw a thin, very faint neutral gray line-through. Keep existing bold/italic/underline and line breaks; underline and strike may coexist.
- Scope styling to the checked todo's own line; do not cross out child or sibling list items accidentally.
- Share range segmentation for ordinary labels, editable text initialization, readonly previews, draft views, and measurement paths where markup affects dimensions. Avoid introducing text nodes that shift UTF-16 offsets or mutate native undo during normal typing.
- Toggle checkbox without selecting/replacing unrelated content; a checkbox stays keyboard accessible and its accessible checked state stays correct.

## Workstream 3 — Tree removal and dark-only runtime

### 1. Tree feature removal

- Remove Cycle Tree/Graph action, shortcut registration, context entries, tool handles, creation/reparenting UI, parent picker, guided-tree keyboard branches, physics scheduling, pose-only commits, tree layout settings, and layout preference IPC.
- Retain Local Graph and its shortcut as an independent ordinary-arrow neighborhood view. Replace its treeMembership/layoutTrees grouping path with its existing `layerGraph(nodes, edges)` layout; do not retain the tree physics engine for this pane. Ordinary boxes, arrows, manual positions, selection, native copy/paste, versions, subboards, and chat remain.
- Delete tree-only modules after all imports are removed: tree layout engines, motion/force code, guided tree, editing/grouping/topology/pose runtime, parent menu and its stylesheet, and native tree-layout preference implementation. Keep generic graph utilities still used by Local Graph.
- Remove unused imports, props, state, event listeners, render branches, schema/model instructions, and tests that exist solely for removed behavior. Do not leave a disabled feature bundle behind.
- Shared geometry/arrow routing must retain only generally useful ordinary arrow functionality. Rename or simplify tree-only clearance paths when genuinely unused; do not accidentally remove arrow clipping or obstacle routing that normal boards need.
- Preserve legacy `trees` file data only as inert compatibility metadata. Keep the minimum type/schema/serialization needed to load and round-trip existing files without losing boxes/arrows or coordinates.
- When deleting/copying/pasting legacy member objects, maintain metadata references with a small compatibility cleanup or equivalent non-destructive handling. Do not retain physics/group-expansion logic solely to do this. Existing saved coordinates are authoritative.
- Remove tree operations from AI-facing operation contracts/instructions. Ordinary AI edits and protected-object/draft merge logic remain correct on files containing inert metadata.
- Review board-history and board-file pose-only paths: remove runtime-specific pose optimization while retaining ordinary edit/history/dirty/save behavior.

### 2. Dark-only implementation

- Set `nativeTheme.themeSource = 'dark'` before creating windows. Use a fixed dark startup background.
- Delete appearance preference read/write implementation and Appearance menu, plus associated listeners/IPC if present. Ignore existing preference files; do not delete files in user data.
- Make initial HTML color-scheme/background dark to avoid startup flash.
- Promote dark CSS overrides into the normal declarations, replace `light-dark(light,dark)` with dark values, remove light-only media blocks, and remove now-redundant dark media wrappers.
- Preserve palette identifiers such as `light-blue` and `light-red`; these are supported object colors, not light-mode branches.
- Update appearance test helpers so no surviving test tries to click deleted menu items. Replace mode-switch tests with always-dark startup/legacy-setting coverage.

## File ownership and integration protocol

Three implementation workers run concurrently. They are not alone in the worktree and must preserve each other's edits. A worker edits only owned files; shared seams are delivered as exact instructions to the owning worker or parent. Claim/release files explicitly before any necessary handoff.

| Worker | Primary ownership | Required integration handoffs |
| --- | --- | --- |
| Chat/panes | `renderer/App.tsx`, `documents.ts`, `components/PaneWorkspace.tsx`, `PaneTools.tsx`, `CodexSidebar.tsx`, `codex-sidebar-model.ts`, `WorkspaceShell.tsx`, `pane-workspace.css`, `PanePlacement.tsx`; `shared/codex-chat.ts`, `shared/workspace-session.ts`, `shared/workspace-shell.ts`, `main/workspace-shell.ts`; `preload-codex-chat.ts`, `main/codex-chat.ts`, `main/codex-chat-provider.ts`; scope helper if needed; associated chat/pane/shortcut tests | Remove tree-layout imports/props and tree-specific rendering in these owned files in response to tree worker's contract; preserve the separate GraphPane. Coordinate tree-only edits in shared chat edit/merge modules rather than concurrent modification. |
| Lists/zoom | `shared/list-editing.ts`, `renderer/editor/list-input.ts`, `rich-text.ts`, `navigation.ts`, `components/RichLabel.tsx`, `rich-label.css`, `WorkspaceSettings.tsx`, `WorkspaceSettings.css`; associated list/navigation tests | Own removal of Tree physics category/settings. Supply exact Canvas atomic-arrow handler integration to tree worker. Navigation signatures remain unchanged; there is no new preference or App/IPC wiring. |
| Tree/dark | `Canvas.tsx`, `CanvasContextMenu.tsx`, `CanvasControls.tsx`, `VersionPreview.tsx`, `DraftOverlay.tsx`, `SubboardDraftReview.tsx`, editor `layout.ts`, tree-only modules and LocalGraph tree-dependency removal; `main/index.ts`, `board-file.ts`, `board-history.ts`, `layout-preference.ts`, `appearance.ts`; `shared/ipc.ts`, `preload.ts`; `shared/commands.ts`, `board-clipboard.ts`, `geometry.ts`, `arrow-routing.ts`, `estimated-bounds.ts`, `ai-protection.ts`, `draft-merge.ts`, `board.ts`, `main/codex-chat-edits.ts`; theme styles not owned above; associated compatibility/ordinary editing tests | Integrate list helpers in Canvas after their API is supplied. Send removed tree-layout prop contracts for chat-owned files; retain GraphPane and LocalGraph with simplified independent graph layout. Do not edit Settings or App simultaneously. |

Shared-contract order:

1. Workers announce exported API removals/additions before editing dependants.
2. Tree worker publishes which Canvas props/handles and WindowState fields disappear.
3. Lists worker publishes atomic movement helper signatures; tree worker performs Canvas integration. Existing navigation API remains unchanged and needs no App/IPC integration.
4. Chat worker implements scope confinement in `main/codex-chat.ts` without requiring simultaneous edits to `codex-chat-edits.ts`; tree worker removes tree operations there. If a new proposal helper is necessary, arrange a file handoff.
5. Parent integrates remaining seams after each owner's completion and reviews changed files against the plan. No commits, resets, app installation, or unsolicited dependency additions.

## Verification gates

Run only focused checks relevant to these changes. Retire tests for intentionally removed features instead of treating obsolete behavior as acceptance.

### Unit and persistence

- Scope identity: root/child/grandchild distinct, repeated object IDs safe, rename stable, same-scope reopen focuses existing, source close leaves identity intact.
- Chat backend: independent histories, pending drafts, stop/apply/discard; forged or missing paths reject; no sibling thread mutation; root reset clears all descendants.
- Context: descendant sentinel absent from normal and conflict prompts; immediate objects present; nested returned operations reject; owner updates preserve child; destructive owner delete rejects.
- Merge: child draft preserves concurrent sibling/root changes; parent draft preserves concurrent child contents; same-field conflicts still reject; AI protection remains enforced.
- Workspace: targetPath restore, omitted legacy path → root, matching source repair, missing owner has no root fallback, Local Graph restore without tree runtime.
- Zoom: unchanged response below 100%, modestly stronger above 100%, positive/negative/zero input, continuous/reversible crossing, partition consistency, cap/clamp/finite checks, pointer anchoring, and unchanged pinch/pan.
- Lists: bullet/todo/multidigit number atom in both directions, Shift forward/backward selections, clicked interior, ordinary text untouched; four-space subtree movement, legacy two-space outdent, numbering/formats/continuation preservation.
- Legacy compatibility: tree file load/save retains box/arrow coordinates and content; ordinary drag/copy/paste/delete remain valid; tree shortcut/settings/module entrypoints absent.
- Pane layout: exact one-third boundaries, existing horizontal zones unchanged, computed preview/commit geometry agreement.

### Packaged application evidence

1. Run typecheck after interfaces are integrated, then selected unit/file tests.
2. Package current source. Use `WHITEBOARD_E2E_BACKGROUND=1` and an isolated temporary profile for meaningful Electron E2E tests; never send real AI requests in checks.
3. Update Chat-opening E2E helpers from removed button to Control+C, and rewrite old root-chat-edits-grandchild fixtures to the new isolated behavior.
4. Exercise root, child, and grandchild chat panes together; edit one via a fake provider and verify another's text, history, composer and pending draft remain distinct. Verify close/reopen and target restore.
5. Capture real screenshots showing colored checked todos and doubled indentation; full path titles with flush pane headers; simultaneous board-specific chats; no top-right chat/tree/appearance UI.
6. Exercise marker keyboard movement with selection offsets and clipboard/undo evidence; screenshots alone do not prove caret behavior.
7. Verify a legacy saved light preference still launches dark. Physical trackpad/wheel feel remains explicitly unmeasured unless actually exercised; deterministic input checks establish only the mathematical response.
8. Repackage if any runtime source changes after the verified package. Produce the existing Space ZIP destination with exactly one app bundle. Do not present a stale package as final.

## Completion evidence

Record actual focused test commands/results and screenshot paths in `docs/FEATURE_ROUND_2026_12_23_EVENING_ACCEPTANCE.md` after implementation. Distinguish packaged UI evidence from unit-only behavior and physical-device behavior. Deliver the ZIP and direct visual proof, with only material unresolved limitations in the reply.
