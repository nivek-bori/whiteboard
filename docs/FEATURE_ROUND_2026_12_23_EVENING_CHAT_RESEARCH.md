# Board chat orchestration research — 2026-12-23 evening

## Scope and status

- Research only; no source edits or tests run. No applicable filesystem AGENTS.md was found in the repository ancestry or source/tests tree.
- The working tree already contains extensive edits. Existing recursive subboard support uses root document tokens plus owner-ID paths; file serialization flattens subboards into a registry, runtime boards remain nested.
- The request is substantially more than a new shortcut: chat state currently belongs to the entire root document.

## Critical existing coupling

| Layer | Current behavior | Required change |
| --- | --- | --- |
| `renderer/documents.ts` | One `draft`, `hidden`, `savedChat`, `captureChat`, and context queue per root document; `toolId(token,'chat')` returns first chat | Own chat records by normalized board path within each root document |
| `renderer/App.tsx:beginPlacement` | Opening child chat retargets the one existing chat and reuses its conversation | Lookup exact `(token,path)`; never retarget another board's chat |
| `components/PaneWorkspace.tsx` | React chat key is `chat-` + token; hidden sidebar per root token preserves component state | Unique stable scope key; hidden sidebar for every retained scope, with exactly one mount per scope |
| `components/PaneTools.tsx:ChatPane` | Uses root draft/capture/queue; missing child target falls back to root board | Scope-owned state; missing target produces unavailable state, never root fallback |
| `components/CodexSidebar.tsx` | `send` passes `boardPath`; stop/apply/discard pass only root token | Every operation routes exact chat scope; scoped draft/history/current checks |
| `main/codex-chat.ts` | Thread map keyed only by token; history, pending, active, applying shared | Composite identity for thread map and handlers; reset(root token) aborts/removes every descendant thread |
| `main/codex-chat-provider.ts` | Serializes full root board; path is only a prompt hint explicitly permitting complete nested context | Serialize only selected board's immediate objects, with subboards stripped |
| `shared/workspace-session.ts` | Pane targetPath persists; chat transcript deliberately does not persist | Persist path binding; keep existing non-persistence of transcript unless explicitly expanding scope |

## Recommended identity and lifecycle

- Reuse owner-ID paths: root `[]`, child `['owner']`, grandchild `['owner','details']`.
- Stable key should use `JSON.stringify(path)`, or equivalent collision-free encoding; do not join with slash. Title text is display only and can change without replacing chat.
- Document owns `Map<pathKey, ChatRecord>`; each record owns transcript capture, draft, visibility and context queue. Pane binding references the same path. Multiple board views at the same path share a chat.
- `chatId(token,path)`, `chatSource(token,path)`, and `chatRecord(token,path)` avoid ambiguous first-chat lookups. Source lookup must require same scope; prefer current matching board, then remembered matching source, then another matching board. A source pane is a focus hint, never identity.
- Opening Ctrl+C from board/subboard finishes active edit, resolves its scope, focuses existing matching chat or enters existing placement flow for a new matching chat. From its chat, focus composer. Historical views should remain unavailable; graph views need explicitly resolved board source or no action.
- Closing chat hides its component or captures state by scope; reopening resumes its own conversation/draft. Closing source must not retarget surviving chat. Root document lifetime still follows all bound panes through existing native reference counting.
- Missing owner after delete/reload: keep association visible as unavailable or close scope deliberately; sending, applying, context insertion must fail closed. Never silently become root chat. Undo restoring owner can restore availability.
- Workspace restore already retains `targetPath`. `workspaceForBindings` currently repairs `source` to any board with same token: repair only to a board with matching owner path for chat. Source may remain undefined if no matching canvas remains.
- Existing `WorkspaceChatState` says in-memory; `tests/files/workspace-session.test.ts` explicitly checks old stored transcripts are ignored. No need to introduce transcript persistence for this request.

## Context and edit safety

- Existing `shared/subboard.ts` provides `boardAtPath`, `setBoardAtPath`, and `stripSubboards`; reuse them.
- Main process must resolve and validate requested path against current root on every send/apply. Send options currently validate syntax only.
- Current mention existence check runs against root `working.boxes/arrows`; change to scoped immediate board before prompt construction. Repeated object IDs across levels are allowed and must remain distinct.
- Main must retain full root snapshots for optimistic revision/generation checks, protected-object checks, mergeDraft, and final atomic root commit. Do not replace stored board with the stripped prompt projection.
- Safest narrow operation contract: prompt sees immediate scoped board with operation paths `[]`; reject nonempty operation paths returned for this chat, then prefix each validated operation with chat target path before `applyCodexProposal` on full root. This prevents cross-board writes and preserves descendants on ordinary updates.
- Alternative is apply to full scoped board, reject nested operation paths, then `setBoardAtPath` into full root. Either approach needs the same scope validation and root merge checks.
- `makeCodexPrompt` must strip descendants from current snapshot AND pending-conflict base/candidate payloads. Removing only the normal snapshot leaves descendant content exposed in conflict prompts.
- Preamble currently documents cross-level operations and full nested context. Revise it consistently with isolated chat. Pending draft follow-ups keep the same scope.
- Owner deletion is a consequential edge: deleting a box that owns a nonempty child currently removes that subtree. To promise descendant preservation, reject such AI deletion with an actionable error or explicitly preserve via a supported orphan mechanism; current file format rejects orphan registry entries. Do not silently drop child data.
- Distinct pending drafts can be root-shaped internally. Each scope has its own pending record; apply merges against latest root so sibling edits are preserved and conflicting edits reject.
- `SubwindowPane` currently passes `codexDraft={null}`. Root `BoardView` shows root record's draft only. Project scoped draft base/candidate into the matching canvas and show its own preview there; remove use of whole-root draft counts/review for a child scope.
- Applying has root editor preflight through `Documents.handleRequest`. Keep that atomic all-view protection; current preferred source uses first chat only, so add explicit request scope/source routing or avoid that ambiguous preference. Current open-child preflight is valuable and should remain.
- Web progress already has request UUID plus token; UUID is sufficient for per-sidebar filtering if kept unique. Stop needs path so stopping one chat never stops its sibling.

## Shortcut and visual adjustments

- `shared/workspace-shell.ts`: current chat default is `CommandOrControl+Shift+J`; set macOS default to `Control+C`, preserve normal Command+C copy. Non-Mac fallback should avoid collision with Ctrl+C copy.
- `main/workspace-shell.ts:readShortcuts`: migrate the old default chat chord if persisted, preserving an explicit custom chord; handle an existing user assignment on Control+C without resetting all preferences. Settings/action menu already uses centralized shortcut metadata.
- `documents.ts:paneTitle`: currently child title is only last owning box's first line. Build `rootStem/"owner first line"/"descendant first line"`; quote each segment with JSON string escaping. Walk progressively through boardAtPath; empty/missing labels need stable fallback, e.g. owner ID. Use identical target path for chat title (`Chat: <path>`).
- `shared/pane-layout.ts:paneDrop`: top/bottom activation currently `vertical < .25` and `vertical >= .75`. Change to `< 1/3` and `>= 2/3`; preserve half-height split ratio and existing horizontal quarter/half width zones. This is activation geometry, not new one-third pane size.
- `components/pane-workspace.css`: split stage currently starts at `--wb-header-height` (40px) and each pane caption adds 32px. This is the top gap. Making stage top 0 needs matching changes in `PanePlacement.targetAt` headerInset math, header divider extension, header overlap/traffic-light clearance, and screenshot checks. Do not change CSS alone and leave preview geometry 40px off.
- `components/WorkspaceShell.tsx` owns top-right chat button and props `chatOpen/chatDisabled/onChat`; remove these and caller props in App. Keep settings/switcher controls. Pane titles need safe clearance from native traffic lights/remaining controls when flush.

## Focused coverage to update or add when authorized

- Unit: documents-subwindow, documents-ai-target, documents-workspace, workspace-title, pane-layout/pane drop zones, workspace-shell shortcuts, codex-chat, codex-chat-nested-edits, codex-sidebar-model.
- Files: workspace-session and shortcut preference migration.
- E2E: simultaneous root/child/grandchild chat panes; independent composer/history/draft/stop; same-scope duplicate open focuses; rename retains chat; close/reopen source/chat; restore exact targets; deleted target never sends root; nested duplicate IDs; context payload contains no descendant sentinel; parent edit preserves child sentinel; child edit preserves sibling/root; Ctrl+C vs Command+C; title path and no top-right chat; top/bottom one-third boundaries; preview/committed pane geometry.
- Existing `chat-subboards.spec.ts` and nested fake provider expect one root chat to edit grandchildren. Their expected behavior conflicts with this request and must be rewritten, not merely rerun.
