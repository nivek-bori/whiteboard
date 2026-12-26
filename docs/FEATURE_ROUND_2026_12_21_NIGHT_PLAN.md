# Text, pane chrome and reload polish — 2026-12-21

## Scope

Complete the already-authorized guided Tree overhaul and add the user's 23:32 requests. Preserve shared uncommitted work. Do not install, commit, reset user files or change unrelated processes. Only the parent packages and runs isolated background Electron checks. Publish one updated ZIP containing one Whiteboard.app.

## A — text finishing (text worker)

Own Canvas text-edit lifecycle, rich-text serialization/helpers and focused text tests. Read the current tree-creation, live autosave, native undo and Typewriter paths first.

- Reproduce the unwanted terminal blank line in plain and rich editors. Fix synthetic DOM/measurement newlines at their source. Preserve deliberate user-entered line breaks, list paragraphs, formatting and clipboard semantics.
- Finishing/deselecting an existing text object whose text is empty or whitespace-only deletes the object and incident arrows through the shared topology-aware delete transaction. Empty new drafts create nothing. Escape cancels/reverts rather than deleting. Ensure live autosave/text-history finish is coherent and one undo restores an existing deleted object.
- Test plain/rich/new/existing/linked-node cases, typing then blur, explicit final newline, undo, and tree member cleanup. Do not change physics or layout behavior.

## B — titles, dividers and zoom chip (visual worker)

Own WorkspaceShell.tsx/CSS, PanePlacement.tsx, PaneWorkspace.tsx, pane-workspace.css, canvas.css, title helper/tests and appearance specs. In documents.ts edit only paneTitle (coordinate with reload worker).

- Display filenames without a final .whiteboard suffix, case-insensitively. Keep actual paths and rename behavior intact. Chat panes read `Chat: {display title}`. Existing Local graph/version naming stays recognizable.
- Minimum displayed title is 25 grapheme clusters instead of 20; the minimum wins over the 20% width target unless available space is smaller. Keep single-pane app-header title versus split-pane captions and accessible tooltips.
- Remove the Edited/unsaved dot, not dirty state or unsaved close checks.
- Extend vertical pane divider visuals through the application header to the window top. Keep hitboxes, native traffic lights and independent nested pane boundaries correct; a visual extension must not intercept header buttons.
- Make pane/header fade visibly more gradual (about 24px, same animated fill with eased alpha stops). Preserve hover continuity, pointer transparency and reduced motion.
- Zoom chip: increase padding from 6x11px to 8x14px; reduce radius from 11px to 8px, keeping responsive bottom spacing.
- Update relevant title/appearance assertions; parent reviews real rendered screenshots.

## C — chat pane survival across renderer reload (reload worker)

Own main/index.ts, shared IPC/preload, Documents workspace restoration (except paneTitle), App persistence wiring and focused workspace tests. Preserve the new tree pause/pose-flush close code.

- Reproduce adding chat panes then reloading the existing BrowserWindow. Current cached startup response may restore only launch-time layout.
- Preserve the latest pane topology, ratios, active pane, source attachments and supported view state through renderer reload using the existing validated workspace snapshot model. Do not recreate duplicate document bindings, lose edits, or restore stale board snapshots.
- Chat history/composer/drafts remain session-only, per the user's previous explicit choice. Keep chat panes attached to their correct source document. No new history persistence requirement.
- Prefer a small explicit current-layout IPC snapshot/update path over relying only on beforeunload. Validate renderer input and return current main-process board state on reload. Keep graceful application close/reopen behavior unchanged.
- Add isolated reload regression covering chat alongside board and a split layout, no duplicate bindings, and current file contents. Relevant unit tests first; parent runs packaged spec.

## Parent — integration and remaining Tree release gate

- Inspect latest guided-tree.ts rewrite before modifying it. Recreate bounded settling benchmarks for 26- and 104-node real fixtures, Tree and Graph, cold/warm and pin-release with momentum. Routine drags must settle rather than repeatedly reaching the old 12-second budget fallback.
- Review close-freeze/retry integration and geometry-only history/autosave. Run relevant solver/topology/pose tests and packaged creation, momentum, cycle switching, saved pose and large fixture scenarios.
- Require AI `answer` text to be plain text/newlines, with spaces for hierarchy; no Markdown/code fences/tables/decorative formatting. Retain the structured JSON editing protocol and existing board style support. Add a focused prompt assertion.
- Display ponytail:gain's published 39-task x5-run benchmark scoreboard. Explicitly label it as benchmark averages, never repository-measured savings. Gain itself changes no files or flags.
- Typecheck, targeted tests, background package checks, visual review, updated acceptance notes, verified single-app ZIP and existing download artifact update.

## Assumptions and edge cases

- The unwanted Enter is synthetic editor padding/serialization, not authorization to remove intentional final newlines from existing files.
- Empty-object deletion applies on finishing an edit; Typewriter continues blocking destructive typing while active, and Escape preserves cancellation semantics.
- Reload persistence preserves chat panes, not conversation history.
- Nested vertical dividers remain scoped to their own split; only dividers reaching the stage top extend through the application header.
