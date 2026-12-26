# Whiteboard 1.25 verification

## Delivered behavior

- Add to Chat Context: Edit menu and Command+Control+Shift+C insert one atomic boxed reference per selected box or arrow. Closed Chat waits for pane placement; cancellation inserts nothing. Labels show ten graphemes, and references remain tied to their source document.
- Arrow-key navigator motion restores the earlier 0.22 + 0.18 × distance seconds (0.22–1.35s); one row is 400ms. Wheel input updates immediately and interrupts active snapping; 60ms of quiet starts a 100ms monotonic settle.
- Chat messages are clipped below the title fade with 4px clearance. Branch from here is removed; existing branch state remains readable.
- Toolbar and zoom chip use clamp(6px, 1.25vh, 18px) from the bottom. Zoom uses the same left inset, including narrow panes. Chat composer bottom spacing is unchanged.
- Native live web search is enabled. A real synthetic lookup with the existing CLI sign-in returned the official source URL. See CHAT_WEB_ACCESS.md. No user board was used in that check.

## Checks

- TypeScript and git diff whitespace checks passed.
- 145 focused unit tests passed across air motion/frame, sidebar model, Codex backend and native workspace shortcuts. Earlier worker integration suites also passed; their overlapping counts are not summed.
- 43 distinct packaged-app scenarios passed across context composer/placement, quiet chat, region chat, navigator geometry, appearance, bottom spacing and workspace relaunch.
- Two new tests initially acted before asynchronous chip insertion finished. Awaiting the chip and queued-row state fixed the tests; both passed on the same packaged build. No product change was needed after the 41 passing scenarios.
- Earlier shared text-editor regression run: 21 scenarios passed on the 1.25 build before the final layout/web changes; shared rich-text parsing has not changed since that run.
- Reviewed the actual packaged appearance screenshot and reference chip screenshot. Equal zoom insets and transcript clipping were measured in single, split and narrow layouts.

## Review fixes

Object-reference labels and generated reference-only instructions cannot authorize board edits: backend authorization uses separately supplied authored text. Queued missing-reference failures stay visible after later successful replies. Restored prompts retain reference identities beyond the per-message send limit; over-limit paste is rejected without flattening tokens or replacing existing content. Workspace capture retains metadata for every retained placeholder.

## Release

Version 1.25.0. One ZIP containing one Whiteboard.app. Original and extracted signatures, ZIP integrity and isolated extracted launch passed. ZIP size: 121,533,178 bytes; SHA-256: `21498bb0a93754c07fd3abb210e5dac5515f8ca9baafb058a5b13109d52cb131`. Installed app and user boards are unchanged; no commit was made.
