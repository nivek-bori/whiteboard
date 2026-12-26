# Object references in Chat — 2026-12-22

## User contract

Add selected board objects to the Chat composer using Edit → Add to Chat Context and Command+Control+Shift+C. Each object becomes a boxed inline token matching the reference screenshot: dark rounded rectangle, subtle border, small object icon, first ten grapheme characters of the object's title. Full title available accessibly/on hover. A token occupies one logical character: arrows cross it in one step; Backspace/Delete, selection, Cut/Copy/Paste and Undo/Redo treat it atomically. Normal prose and multiline editing remain available. The AI still receives the board, with an explicit instruction to pay special attention to the referenced object IDs; this adds focus, not permission to modify protected objects or a restriction to those objects.

Confirmed UX: insert one token per selected object. If Chat is closed, start the existing pane-placement flow and insert references only after successful placement. Capture the source document and selected IDs at invocation; cancellation drops that pending insertion, and later opening Chat must not insert cancelled references. Existing Chat receives all references immediately. Preserve the document association across pane focus changes; never insert into another board's Chat.

Final integration checks: multi-selected boxes and arrows produce one token each; closed Chat presents placement and receives the captured references after drop; Escape cancels without stale insertions; switching among two documents sends references only to the originating Chat. Parent runs these on the final packaged build, then verifies and publishes the ZIP.

## Shared contract and boundaries

- New `src/shared/chat-context.ts` exports `ChatContextMention { at:number; id:string; label:string; token:string }` and `ChatContextInsertion { key:number; mentions: Omit<ChatContextMention,'at'>[] }`. A reference is U+FFFC in composer text, with UTF-16 offset `at` metadata. No IDs inferred from visible labels.
- `CodexSendOptions.context?: string[]` identifies current-document object IDs; backend validates bounded distinct IDs against the effective board snapshot. Invalid/deleted references return a clear error and preserve the draft; never silently point to another object. No widening of AI editing authority/protection.
- `authoredText` carries the user's prose with object placeholders separately from expanded reference labels. For context-bearing requests, backend edit authorization checks only that prose; labels and generated reference-only instructions cannot authorize changes. Missing authored prose is read-only.
- `CodexSidebar` accepts `contextInsertion?: ChatContextInsertion` and `onContextInserted?(key:number):void`. It processes each insertion once, at last valid caret for this composer (otherwise end), focuses input and acknowledges. Parent holds request on document record until consumed, including while Chat opens.
- Reference metadata survives queue, failure/Stop restoration and in-window Chat remounting. Workspace reload keeps existing empty-chat policy. Copy to other apps produces readable text; a validated private clipboard representation can preserve tokens inside the same document. Pasting across documents must not silently bind IDs to unrelated objects.
- Top-level boxes and arrows supported; arrow label uses endpoint names. Object-owned subwindow contents are outside the current whole-board AI snapshot, so do not reference nested IDs as top-level IDs. Avoid changing subwindow AI scope.

## Composer worker

Own new shared/chat-context.ts, new editor/component helpers, CodexSidebar.tsx/CSS, codex-sidebar-model.ts, shared/workspace-session.ts chat-only metadata, and focused composer/model tests. Replace textarea with an accessible contenteditable composer containing contenteditable=false token spans. Preserve native IME, undo, multiline sizing, Enter-send/Shift+Enter newline, queued sends, focus behavior, length limit and responsive layout. Use logical read/write/selection helpers; don't rerender DOM per keystroke or clear native history for ordinary typing. Treat each token as one unit through input, selection and clipboard. Send expanded readable reference text plus validated `context` IDs; conversation/history retains identity. Reference-only prompt is valid. Add focused Electron scenarios, parent runs them. No package or Playwright by worker.

## Backend worker

Own shared/codex-chat.ts, main/codex-chat.ts, main/codex-chat-provider.ts and related unit tests. Add context option validation and resolve against the effective draft/live board used for generation; reject unknown/malformed/excess IDs. Add explicit plain instruction `Pay special attention to these objects` with trustworthy JSON IDs/labels from board data, keeping board text untrusted and protections intact. History, operation limits, quiet responses and preview conflict behavior remain compatible. Optional parameter at end of makeCodexPrompt preserves existing calls. Coordinate any provider invocation options with main send. No package or Playwright.

## Integration worker

Own shared/workspace-shell.ts, main/workspace-shell.ts, renderer/App.tsx, documents.ts (context request fields/methods), PaneTools.tsx, and focused shortcut/integration tests. Add configurable shortcut with macOS Command+Control+Shift+C and portable Control+Alt+Shift+C if CommandOrControl would collapse modifiers. Migrate old shortcut profiles safely, place action in Edit and AI shortcut category. Extract selected top-level boxes/arrows from active board (or Chat's source), finish active text safely, generate ten-grapheme labels and retain token/document identity. Deliver one pending insertion per invocation. Await parent for closed-Chat/multi-selection policy before dependent UX. Update focus selectors for contenteditable Message input. No package or Playwright.

## Parent acceptance and release

Review changes against ownership, resolve pending choices, and run only relevant checks: native token cursor/delete/selection/cut/paste/undo/IME, mixed prose and reference-only sends, queued/failure restoration, menu and actual accelerator, correct source on multiple boards, deleted/foreign references, and protected object behavior. Package/background Electron with isolated profiles only. Update README and release version; deliver one verified ZIP containing one Whiteboard.app in existing download item. No install, commit, unrelated cleanup or user-file changes.

Review corrections: retain failed-reference errors while queued sends continue; preserve identity metadata for all retained composer/queue text rather than applying the send limit during storage or clipboard decoding. Over-limit paste is rejected visibly without flattening references or altering current text. Verify reference-only label instructions cannot produce a draft even if the provider proposes one.
