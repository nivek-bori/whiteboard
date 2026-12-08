# Whiteboard v1 acceptance report

**Result.** All seven acceptance groups in the [implementation plan](WHITEBOARD_IMPLEMENTATION_PLAN.md) passed. The release run completed 42 model/geometry/command tests, 16 filesystem tests, and 10 packaged-desktop tests: **68 passed, 0 failed, 0 skipped**.

## Build under test

- **Application source** — local commit `f64cf13`. The later evidence commit adds this report and screenshots.
- **Environment** — Apple Silicon, macOS 15.7.4 (24G517), Node 24.18.0, npm 11.16.0. Desktop runtime Electron 45.6.1, React 19.3.1, Forge 8.0.1, Playwright 1.65.2, Vitest 4.1.12.
- **Reproduction** — Used a fresh local Git clone with no dependencies or build output. Ran `npm ci`, `npm run typecheck`, `npm test`, `npm run board:validate -- examples/two-boxes.whiteboard`, `npm run package`, and `npm run test:e2e`. All exited successfully. The development launch via `npm start` was also exercised by creating and committing a label.
- **Packaged application** — `out/Whiteboard-darwin-arm64/Whiteboard.app` in the working project. Verified the arm64 executable, bundled OFL license, and local ad-hoc signature with `codesign --verify --deep --strict`. The build is for local macOS use. Public signing and notarization were outside the requested scope.

## Acceptance evidence

| Group | Executed check | Result |
| --- | --- | --- |
| Create and connect | Started blank, created Question and Evidence inline, pressed A, dragged from an interior point of Evidence to an interior point of Question, saved the board and checked both endpoint IDs. Confirmed sticky A and V for Select. | Pass |
| Correct borders | Verified the handoff’s numeric diagonal, vertical/horizontal lines, unequal sizes, reversal, overlap, coincident centers, and recovery after separation. In the running app, compared the actual SVG path to both measured text bounds during text editing, width resize, and crossover. | Pass |
| Text and cancellation | Entered literal tool letters, undid text natively, composed Japanese via Chromium IME, saved Unicode and trailing newlines, created fixed-width text after panning at 200%, and cancelled an over-limit draft. Tested empty drafts, duplicate/invalid arrows, and cancelled moves. | Pass |
| Graph history | Created a three-box chain. Deleting the middle box removed both arrows. Undo restored the exact saved graph and IDs. Redo removed them together. A single undo restored the world position before a completed drag. | Pass |
| Agent edits | Validated the guide’s example, edited stable IDs, and replaced the open board with two successive atomic renames. The live graph changed, its camera stayed put and the original relationship survived. Tested duplicate label text, edits while closed, and reopening from disk. | Pass |
| Recovery and concurrency | Tested duplicate keys, malformed/unsupported data, dangling endpoints, missing files, schema boundaries, failed writes, formatting-only changes, stale callbacks, and competing first saves. During local typing, verified Save My Copy preserves both versions and Use Disk Version honors cancellation and confirmation. | Pass |
| Visual and desktop | Inspected four 100% screenshots. Verified borderless handwritten labels, open arrowhead, blue target/selection outlines, a four-tool tray and the canvas background RGB (249, 250, 251). Launched the packaged app offline using disposable boards/profiles. Used macOS LaunchServices to send real cold- and warm-open document events, then saved and reopened an offline edit. | Pass |

**Test boundaries.** The menu tests substitute an isolated temp path for native Open/Save picker input. The Finder test uses macOS `open -a`, which sends the document-open event used by Finder. The IME test drives Chromium composition. The tests exercise detected edit conflicts. Two arbitrary external processes replacing the file at exactly the same moment still have the [documented concurrency limit](AGENT_EDITING.md).

## Captured states

[Blank board](acceptance/01-blank.png) · [Selected text](acceptance/02-selected.png) · [Targeted arrow preview](acceptance/03-target.png) · [Idle connected board](acceptance/04-idle.png)

## Automated suites

- [Document, command and geometry tests](../tests/unit/)
- [Filesystem race and recovery tests](../tests/files/board-file.test.ts)
- [Packaged canvas, file actions, and LaunchServices tests](../tests/e2e/)
