# Whiteboard 1.29 verification

## Behavior

- Command-number badges appear only for split layouts, including immediate hiding when a held-Command layout drops to one pane. Split badges are approximately 2.5× larger and remain centered in narrow panes.
- Application and pane titles share a 12px fade and 80ms hover-color transition. Their gradient and solid bar use the same animated color. Reduced motion applies the fill immediately; Chat remains below the shorter fade.
- Pointer-capture transfer while a marquee is held no longer restores the old selection. Pointer-up final coordinates are processed even without an intermediate frame. True cancellation still restores the pre-drag selection.
- Pane focus clears inactive canvas selections without clearing the newly focused pane's fresh selection. Text blur still commits. Chat retains source context; Local Graph retains its projection while inactive canvases remain deselected.
- Chat already had native live web access. Actual Search web, Open page and Find on page events now appear beneath the originating question with status. Completed calls remain with their answer; Stop/error finalizes pending rows. Events are scoped to a request and document, bounded, and omit reasoning/unrelated provider data.
- AI operations target the root or any relevant nested subwhiteboard with an explicit owner path. Complete nested snapshots count toward the existing 192 KiB limit. All changes remain a single root draft/Accept/history transaction. Protected ancestors and descendants remain protected.
- Nested changes are reviewable in Before/Proposed previews. Compatible live edits are rebased into the preview using the same merge as Accept; conflicts explicitly show the original proposal. Accept validates each open canvas's measured protection at its own zoom before making one root commit.

## Verification

- Baseline packaged 1.28 reproduced capture-transfer selection loss (0 selected versus 2). The fix passes the same scenario; this demonstrates a failure path, not the user's exact physical input sequence.
- 25 distinct packaged Electron scenarios passed across fast-selection, pane-focus-selection, pane-shortcuts, chat-context-composer, chat-web-progress, chat-subboards, chat-subboard-protection, board-first-chat and the three relevant title-fade appearance cases. Repeated checks are not added to the total.
- Nested acceptance exercises two levels, a compatible concurrent edit, Before/Proposed review, no disk mutation before Accept, autosave, single undo/redo and protected-child rejection.
- Reviewed badge sizing, narrow title fades and expanded nested-preview screenshots. The packaged 20% subwindow-zoom regression confirms that measured protection rejects the obstacle without changing the protected route, file bytes or modification time.
- Focused unit suites cover nested namespaces/depth, atomic failure, recursive protection, concurrent merge/conflicts, new protected arrows behind unrelated conflicts, web stream parsing/lifetime, and pane-focus preflight. The final focused run passed 162 tests across eight suites; typecheck and whitespace checks also passed.

## Review corrections

An independent review found and the implementation corrected: open-subwindow measured-protection bypass; stale nested previews after concurrent edits; and an ordinary conflict hiding newly added arrow protection until Accept. A parent check also preserved valid own-key IDs such as constructor, consistent with the existing null-prototype board maps.

## Deferred / limitations

The user deferred Chat splitting after finding additional issues; no Chat split behavior was added. The current conversation model remains unchanged.

The installed Codex 0.180.0 JSON event format was confirmed against official source and an isolated loopback Responses fixture. Live-provider event timing and the user's physical fast-selection input were not measured this round. Closed nested boards use the existing estimated geometry protection; open boards additionally use their measured geometry and actual camera scale.

## Release status

Version 1.29.0. Original and extracted app signatures, ZIP integrity, and isolated extracted-app launch passed. Archive size: 121,876,290 bytes. SHA-256: `58ade7d680041c8eb244f916094cde7943825d0ce2d3501b0cde5a62336aa6e0`.

The existing download item is updated to artifact version 14 with the verified archive. Installed application and user boards remain unchanged; no commit was made.
