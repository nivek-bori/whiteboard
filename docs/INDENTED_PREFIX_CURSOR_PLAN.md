# Atomic indented list prefixes

## Request
Treat a list line's entire prefix (leading indentation, bullet/number/checkbox, and trailing separator space) as one cursor and selection unit. The user confirmed all list types. Left/Right crosses it in one press; Shift+Left/Right selects it in one press. Cursor placement must not rest between line start and content start.

## Scope
- Existing shared list parser and selection helper: src/shared/list-editing.ts.
- Existing DOM bridge: src/renderer/editor/list-input.ts.
- Existing editor selection subscription: src/renderer/components/Canvas.tsx.
- Relevant unit tests and tests/e2e/lists.spec.ts.
- No schema, serialized text, formatting, dependency, deletion, or list command changes.

## Implementation
1. Reuse the isolated fix in commit 870d1a1 (inspect its diff; do not merge its parent branch or unrelated shortcuts): base listMarkerSelection on item.start rather than markerStart. Update relevant existing tests for indented prefixes.
2. Ensure collapsed cursor placement inside any recognized prefix resolves to an outer boundary, including mouse clicks and Up/Down movement. Prefer the nearest boundary, ties toward content. Keep the two outer boundaries valid. If normalizing a noncollapsed native selection, expand endpoints outward while preserving forward/backward direction. Do not interfere with IME composition or intermediate list replacement operations.
3. Use the existing selectionchange subscription/DOM reading and writing utilities; avoid DOM rewriting, undo entries, native text edits, or polling. Keep selection correction idempotent to avoid selectionchange loops. Do not change ordinary indentation or fenced literal code.
4. Keep checkbox pointer toggling, typing marks, list indent/outdent, copy, autosave, and native undo intact. Ensure event ordering does not steal an intended Shift+Arrow selection.

## Verification
- Unit cases for each list kind, multiple indentation levels, empty items, CRLF, both movement directions, shift extension/contraction, interior offsets, ordinary indentation, and fenced code.
- Packaged Electron tests: real arrows and Shift+arrows at indented prefixes; copy exact prefix including spaces; mouse placement over indentation and marker; vertical entry; reversed selection; normal typing and undo; checkbox toggle regression.
- Capture an actual screenshot after Shift+Left selects an indented bullet prefix; save proof to this session's Space folder.
- Run typecheck and only relevant list/editor unit and e2e tests.

## Delivery
Commit on fix/indented-prefix-cursor; create a reviewable PR without merging. Package signed app to /Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_fix-indented-prefix-cursor.app and matching zip; copy the zip into this session's Space item. Never overwrite other variations. Do not delete artifacts belonging to other work.
