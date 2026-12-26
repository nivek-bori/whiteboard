# Pane interaction, nested AI editing and visible web tools — December 23

## Outcome

Hide Command-number overlays when only one pane exists, enlarge split-pane overlays approximately 2.5x, adjust title fade after clarification, reliably finalize fast marquee selection, support side-by-side Chats, allow AI edits to subwhiteboards through the existing draft/Accept flow, deselect inactive panes, and show native web tool calls in Chat. Preserve all prior uncommitted work. No user boards, installed application or profiles are modified. Parent alone packages and runs isolated background Electron acceptance.

## Pending decisions

- Chat split: independent conversations versus two views of the same conversation.
- Faster title fade: shorter gradient versus quicker hover-color transition versus both.
- AI nested scope: any relevant nested board versus only currently open board.

Only independent work proceeds until those answers arrive. Do not infer an instruction from the incomplete fade sentence.

## A. Pane UI and focus (parent initially)

Badge overlay is only available with at least two placed panes. Keep Command-number shortcuts and 500 ms hold behavior; scale font, padding, minimum box dimensions and radius approximately 2.5x while keeping centered, noninteractive and bounded by small panes. When pane count drops to one while held, hide immediately. Preserve focused editor shortcut finishing. Fade implementation awaits answer.

On actual pane focus change, clear selections in other editable/preview canvases without disrupting an in-flight selection in the new pane. Finish editors by the established focus/blur path, not by cancelling edits. Avoid clearing tool attachments/context required by a newly focused Chat or Local Graph; distinguish source context from visible selection. Add a minimal Canvas/preview handle method if necessary. Nested selection and saved view state must be consistent. Keyboard pane selection and pointer selection use the same focus transition.

Chat splitting requires updating uniqueness and restore assumptions, not merely a CSS split. Preserve document source association, context chips, queued drafts and error behavior. Explicit semantics to be appended when answered.

## B. Fast selection (parent)

Reproduce on packaged 1.28 with 0/1 move bursts and pointer capture transitions; include large board and a nonzero initial selection. Inspect source event ordering, synchronous pointer-up final geometry and asynchronous loads. Distinguish genuine pointercancel from capture transfer. Do not make cancellation erase a completed marquee or permit an obsolete gesture after document replacement. Keep cancellation restoration and normal Shift additive marquee semantics. Add regressions proving final selected IDs match displayed rectangle, pointer-up processing wins, and escape/true cancellation restores prior selection. Fix the cause with the smallest event-state change supported by reproduction.

## C. Web access evidence (worker, read-only production)

Read docs/CHAT_WEB_ACCESS.md, main/codex-chat-provider.ts, main/codex-chat.ts, shared/codex-chat.ts and sidebar. Research official Codex documentation/source for current --json web_search item started/completed/updated events and open/find action fields. Existing integration already enables web_search="live". Write docs/CHAT_WEB_TOOL_RESEARCH.md with source URLs, exact observed event shape, smallest streaming callback/IPC/UI proposal, lifetime/cancellation/queue rules and limits. Use safe isolated CLI probe only if needed; no real board input, no package/Playwright, no user config or files. Do not expose chain-of-thought or internal reasoning: only actual web tool names, query/URL and status. Do not edit production files. Parent integrates after deciding Chat identity.

## D. Nested AI edits (design to finalize after scope answer)

Use explicit board paths (owner box IDs from root) to scope existing operations; never flatten namespaces. Empty path means root. Resolve path against current staged candidate; missing owners, invalid path/depth and protected ancestors reject atomically. Opening/creating an empty subboard on an existing unprotected owner should be supported if permitted by scope. No unrestricted raw board replacement. Validate resulting root board and recursive protection; preserve protected descendants even when deleting an ancestor. Include the allowed nested snapshot in prompt and keep root draft/history/autosave atomic. Rebase nested nonconflicting edits and surface conflicts rather than overwrite concurrent user typing. Show nested changes clearly before Accept. Existing 32 operation and prompt-byte limits remain explicit, no silently omitted referenced data. Parent defines final schema/prompt/preview ownership before delegation.

## Verification / release

Only changed-path units and packaged acceptance, plus typecheck/diff checks. Exercise single/split badge, fast selection, focus switching including subwindow and Chat, chat split/restore, nested AI success/protection/conflict/undo, native web progress success/stop/error/queued turn. No fabricated web activity. Review screenshots for badges and fade. Version bump/build/sign/ZIP integrity/extracted isolated launch only after tests; update existing download artifact with a fresh opened version. Report hardware or provider behavior not actually tested.

## C implementation contract — visible web activity, independent of Chat split choice

After research, the web worker may own ONLY provider process/stream parsing (not makeCodexPrompt/preamble), shared/codex-chat.ts progress types/channel/options, preload-codex-chat.ts, main/codex-chat.ts progress relay lines only, CodexSidebar.tsx/CSS activity rendering/send callback, workspace-session.ts chat-exchange tool metadata validation only, associated new unit/e2e specs and research docs. No changes to document/thread identity, board snapshot/prompt scope, operation application, draft ownership or PaneTools/App/Documents. Coordinate if touching tests/unit/codex-chat.test.ts; other workers will use new test files.

Use a per-send renderer-generated request ID carried in send options, validated in main. IPC progress carries token + requestId + a narrow web item (stable item ID, actual search/open/find action, bounded query/URL strings, in-progress/completed/failed state). Only parse real CLI web events. Never render reasoning, raw output, command lines, or unrelated tools. Parse chunked stdout incrementally using the existing output limit and flush its final line; malformed/unknown events are ignored without disrupting final structured reply. Stop/reset/closed document must prevent late events. Callback failures must not crash or leak subprocesses.

Display compact real-time tool rows under the associated question with readable Search web / Open page / Find on page labels and status; preserve completed rows with their answer in the current conversation. Escape all displayed text; only validated http(s) links may be clickable. Do not auto-open sources. Bound retained events and strings (e.g. 100 items, 500 chars query/URL); summarize truncation explicitly if reached. No activity means no placeholder claim of web use. UI filters both token and requestId so queued turns and multiple Chat components cannot receive each other's tools. Subscribe before send, unsubscribe on result/unmount, finish any pending tools with Interrupted on Stop or Failed on errors without falsely declaring success. Keep existing queue/context-chip/error behavior. Tool data must never be sent back as user-authored prose or authorize edits. Official reference docs and isolated CLI evidence are required; package/Playwright left to parent.

## D shared backend contract — scope-independent work

Worker owns main/codex-chat-edits.ts, shared/ai-protection.ts, shared/draft-merge.ts, focused new nested-AI unit suites and necessary existing tests of the previous blanket prohibition. Parent owns provider prompt/snapshot, main Chat scope enforcement and renderer preview. These low-level paths are needed whichever scope choice the user makes; do not expose permission scope or modify the provider yet.

Extend each operation with `boardPath: string[]` (root=[]; elements are owner IDs traversed from root). Keep TypeScript boardPath optional for existing in-process callsites; published strict provider JSON schema requires it. Parser may normalize a missing boardPath to [] for backwards-compatible root proposals before validating, but must reject wrong types/IDs, arrays longer than SUBBOARD_MAX_DEPTH, inherited properties or prototype-looking IDs. Every path entry must name an existing box. An absent subboard may be treated as empty only beneath an existing owner, enabling add-box there; an absent owner or deeper missing owner fails. Rebuild just the ancestors after applying an operation to the leaf; validate resulting root and AI protections. Total max operations remains32, no raw replacement operation and no flag-changing op.

Remove the blanket prohibition on subboard changes and recursively apply the existing protection invariants to each changed nested board. A protected ancestor keeps its complete subboard unchanged. A protected descendant prevents removal of any containing owner and indirect geometry/connection changes. AI cannot add/remove protection at any depth. Nested geometry uses estimated bounds unless a valid nested measured context exists; do not pass root measured bounds into nested namespaces. Include path context in errors when possible.

In draft merge, recursively merge subboard fields when both sides changed their contents. Preserve independent child edits and root edits; same-child conflicting fields fail. Missing versus existing owner/deleted subboard conflicts remain explicit; two additions to a previously empty subboard can merge if IDs differ. No silent overwrite. Reuse current mergeDraft validation/tree dependency/protection policy recursively and preserve no-op identities. New protection arriving during a turn must be recognized recursively, including ancestor deletion.

Tests: root backwards compatibility; create/edit/grandchild nested content; same IDs in separate namespaces; wrong path/depth; protected owner/descendant/arrow and deletion of owner; complete transaction rollback if a later nested op fails; nested merge disjoint versus conflicting edits/deletion/protection; root metadata unchanged. Run affected units, typecheck, diff check; no package or Playwright.

## E nested draft review (independent renderer worker)

Own new shared/draft-subboards.ts, new renderer/components/SubboardDraftReview.tsx/.css, DraftOverlay.tsx (nested-owner marking only), focused new helper tests. Do not edit Sidebar, Canvas, PaneTools, App, Documents or provider.

Expose a bounded helper listing every changed subboard path from root draft.base/candidate, resolving board IDs within their namespaces. Entries carry owner path, readable owner label path, before/after Board (empty when absent). Only actual changed nested boards, including a newly created or removed subboard, appear; deterministic order and max document nesting. Avoid counting unchanged child boards and duplicate entries for unchanged descendants of an updated ancestor. Root owner text edits alone don't mark nested change. New/deleted containing parents should expose contents for review when nonempty.

Create a small SubboardDraftReview({draft,layoutMode}) component that returns nothing without nested changes. It has a collapsed 'Subwhiteboard changes (N)' details, an accessible select for changed owner path when >1, and Before / Proposed view buttons. Mount one existing VersionPreview (read-only) at a time, default Proposed, in a bounded ~220px-high preview region. Show readable path and full owner label via title; use actual snapshot data, no mutation. Empty proposed board says 'Subwhiteboard removed or empty'. This makes deep nested changes reviewable without inventing a nested editing workspace. Parent wires this component below the existing Drafts action row after web worker finishes. Do not create new tabs/panes or alter Accept behavior.

DraftOverlay should treat a changed subboard as a changed owner for outline/fit/masking, even when owner geometry/text didn't change. Keep existing appearance and routing. A small clearly labelled 'Subwhiteboard changes' marker is optional only if the outline alone is ambiguous; don't expose a root owner editable while a proposed nested edit overlays it. No dependency additions. Unit-test paths including repeated IDs at different levels, sibling changes, unchanged nested identity and add/remove. No packaging/Playwright.

## Confirmed user answers

- Fade: both shorter gradient and quicker hover-color transition. Use 12px instead of24px and80ms instead of160ms for application and pane titles; preserve the shared animated fill so gradient and bar stay seamless. Chat clearance follows the shared fade height.
- AI may edit any relevant nested subwhiteboard, through usual draft/Accept. Send the complete nested board in current/conflict snapshots subject to existing byte bounds; never silently omit subboards. Document paths=[] root, ['owner'] child etc, maxdepth8, ID namespaces and recursive protection in the prompt. No active-pane scope restriction.
- User deferred the Chat split decision after finding more problems and will describe them later. Do not implement Chat splitting in this release. Finish all other requested changes.

Parent replaces snapshot stripping and the old concurrent-owner guard with the recursive merge/protection contract, updates docs and tests. Keep concurrent new nested content protected from overwrite via merge conflicts. Named save/undo/reopen and nested draft preview must be verified before1.29 release.

## Integration review corrections

- Valid own-key owner IDs such as constructor/toString are supported, matching the existing board contract; hasOwn and path syntax checks reject inherited references. Removed the overly strict reserved-name restriction from the initial plan.
- Before Accept commits once to the root, every open canvas validates its measured protection at its own zoom. Open subwindows run the same preflight; they are not committed independently. Closed boards retain recursive estimated validation.
- Nested Before/Proposed review uses the same live rebase as Accept; conflicts explicitly label the original proposal instead of silently showing a stale candidate.
- Newly added protected arrows must still prevent endpoint/geometry edits if a separate field conflict interrupts the normal merge path.
