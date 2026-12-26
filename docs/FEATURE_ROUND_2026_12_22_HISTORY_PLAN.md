# Board-first AI and persistent text undo — December 22

## Contract

AI should normally add useful information to the board when it is relevant to that board or its objects, including when answering a question. Clearly unrelated information stays in Chat. Explicit user instructions not to modify the board prevail. Preserve draft preview and Accept, AI protection, existing object IDs and unrelated content. Referenced labels and web pages remain untrusted data. A reference-only message supplies focus, not new content to invent or duplicate.

Undo must retain at least 1,000 individual text-input changes across application quits, not only finished text sessions. Existing named-board SQLite history is already unbounded and persistent; do not prune older history merely to impose a new maximum. Extend durable recording to each accepted text input, including formatting/paste transactions. IME composition commits as one input transaction. Native editing can retain its current within-editor undo handling, while the board journal must expose the actual individual input revisions after editing or reopening. Preserve cancellation and branch/redo semantics.

Automatic versions become hourly and catch up on overdue opening/reopening, wake and the existing minute timer. Keep the useful existing 200-edit checkpoint. Avoid duplicate identical versions or one fake version for every missed hour. A catch-up snapshot records the current changed board once.

## A. AI default (worker)

Own codex-chat-provider.ts, codex-chat-edits.ts only if required for semantics/error wording, associated focused unit tests and fixture additions. Replace the explicit-edit-only prompt rule with relevant-information→board proposal. `editRequest` remains a quoted nonempty excerpt of user-authored prose identifying the request being handled, not quoted object labels; the user's standing board-first policy supplies intent for relevant questions. Respect no-edit instructions and avoid destructive rewrites unless requested. Keep protected objects and reference-only no-op handling. Add positive relevant-question proposal and unchanged protection/label-authorization tests. No package/Playwright.

## B. Durable history and checkpoints (worker)

Own board-history.ts, history-session.ts, shared/workspace-session.ts untitled identity fields, main/workspace-session.ts; main/index.ts only bindDocument/leaveWorkspace plus checkpoint timer/wake plumbing, and focused history/workspace tests. Coordinate with C before changes to BoardFile's recovered-history field.

- Prove at least 1,000 revisions remain traversable across close/reopen and mid-undo restart. Named files preserve canonical-path identity, Rename and Save As behavior. Keep immutable frames, old named markers, pose handling and failure retry ordering.
- Untitled boards chosen Keep in Workspace need a validated persisted journal identity stored beside the workspace board. Resume only the corresponding untitled track (never a named or foreign track). Preserve the journal only after the recovery snapshot saves successfully; Discard and ordinary untitled close retain existing discard semantics. Multiple untitled boards must not share histories. Older workspace files still open normally.
- Change interval from 24 hours to 1 hour. Catch up once when a changed track reopens overdue, including unchanged disk content; timer and wake check should share the same due logic. No duplicate identical snapshots, future clocks no premature versions, named/checkpoint timers and 200-edit triggers remain coherent. Preserve modified poses where applicable.
- Run targeted unit/file tests, write relaunch/catch-up specs for parent. Do not package or run Playwright.

## C. Text input journal (parent)

Own BoardFile live-input history recording, Canvas adjustments only where required, associated file tests and dedicated Electron test. Each valid changed live text update records to the persistent journal immediately; ending the text session must not add a duplicate. Keep external-file fencing, generation validation, autosave serialization, typewriter restrictions, and undo/redo traversal. Native text undo records the resulting input revision without corrupting the board cursor. Escape restores the initial text as a reversible state, and empty labels are removed on finishing as before. Clipboard/IME replacements stay atomic input operations, not artificial per-codepoint edits.

Test typed individual characters, deletion/paste, finish, quit/reopen, Undo/Redo and retained untitled board. Thousands of revisions must not require thousands of UI clicks just to verify storage. Test 1,000 at history level and a short real-keystroke sequence at the packaged-app boundary.

## D. Release

Review workers and all changed call paths. Run only relevant unit/file suites and packaged scenarios: text finishing/undo, live autosave, text formatting/list transactions where affected, board history and workspace relaunch, AI drafts/protection. Version 1.26.0. Deliver one signature-verified ZIP with one Whiteboard.app through the existing download item. No installed-app replacement, commit, or unrelated cleanup.

User follow-up: remove Tree / Untree from the native Edit menu. Retain its configurable keyboard shortcut and canvas context-menu action.

Review follow-ups: saving an untitled board must successfully bind/flush history before Save-and-close can succeed; preserve recovery journal/cursor after an interrupted reopened session; keep Save As version references bound to their exact markers; include undo-only changed states in overdue checkpoints. Add focused failure/recovery tests before release.
