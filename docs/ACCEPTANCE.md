# Whiteboard acceptance report

## Whiteboard 1.1.0 — appearance

**Release result.** All 90 checks passed in the final run on Apple Silicon, macOS 15.7.4 (24G517): 74 unit/filesystem cases and 16 packaged desktop cases. The new coverage accounts for 16 preference cases and six desktop scenarios. The release app was built from `cbd2f5f` and tested with suite revision `d1cd2cf`. The TypeScript check, example-board validator, package build, and strict local bundle signature verification passed.

| Requirement | Observed result |
| --- | --- |
| System, Light and Dark | A new test profile selected System and rendered the Mac’s effective dark appearance. The native View menu applied each override immediately. Cold launches with the same profile restored the choice. Independent renderer-media tests exercised both system palettes. |
| First paint | With the app started from saved Dark and Light settings in separate profiles, the native window backgrounds matched the release HTML painted with its JavaScript disabled. The center pixels measured `#101011` and `#f9fafb` respectively. |
| State and files | The live switch preserved the selected tool, zoom, pan, SVG paths, box bounds, focused draft, text selection and undo history. Before/after comparisons confirmed identical board bytes. |
| Legibility and surfaces | Checked actual rendered colors for labels, arrows, handles, active/hover/focus states, zoom, warning text and conflict controls. Dark ink on canvas measured 16.99:1. The active-tool glyph on its fill measured 8.46:1. |
| Light visual regression | Replayed the original drawing scenario using the Light override. Blank, selected, targeted-arrow and idle screenshots each matched their archived 1.0 counterpart pixel for pixel at 2160 × 1464. |
| Recovery | Missing or malformed preferences fell back to System. A failed save retained the prior menu choice and effective palette. The original board editing, file recovery, offline and Finder-open tests passed. |

**Run note.** One initial desktop run lost its test window before the contrast assertions. The scenario passed on its own, in the full rerun, and in three additional isolated repetitions. Tests used disposable app profiles. System-palette simulations ran inside the renderer and left the Mac’s global settings alone.

[Light preview](acceptance/appearance-light-target.png) · [Dark preview](acceptance/appearance-dark-target.png) · [Dark zoom controls](acceptance/appearance-dark-zoom.png) · [Dark conflict controls](acceptance/appearance-dark-conflict.png) · [Dark mode plan](DARK_MODE_PLAN.md)

## Whiteboard 1.0 — initial release

**Result.** All seven acceptance groups in the [implementation plan](WHITEBOARD_IMPLEMENTATION_PLAN.md) passed. The release run completed 42 model/geometry/command tests, 16 filesystem tests, and 10 packaged-desktop tests: **68 passed, 0 failed, 0 skipped**.

### Build under test

- **Application source** — local commit `f64cf13`. The later evidence commit adds this report and screenshots.
- **Environment** — Apple Silicon, macOS 15.7.4 (24G517), Node 24.18.0, npm 11.16.0. Desktop runtime Electron 45.6.1, React 19.3.1, Forge 8.0.1, Playwright 1.65.2, Vitest 4.1.12.
- **Reproduction** — Used a fresh local Git clone with no dependencies or build output. Ran `npm ci`, `npm run typecheck`, `npm test`, `npm run board:validate -- examples/two-boxes.whiteboard`, `npm run package`, and `npm run test:e2e`. All exited successfully. The development launch via `npm start` was also exercised by creating and committing a label.
- **Packaged application** — `out/Whiteboard-darwin-arm64/Whiteboard.app` in the working project. Verified the arm64 executable, bundled OFL license, and local ad-hoc signature with `codesign --verify --deep --strict`. The build is for local macOS use. Public signing and notarization were outside the requested scope.

### Acceptance evidence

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

### Captured states

[Blank board](acceptance/01-blank.png) · [Selected text](acceptance/02-selected.png) · [Targeted arrow preview](acceptance/03-target.png) · [Idle connected board](acceptance/04-idle.png)

### Automated suites

- [Document, command and geometry tests](../tests/unit/)
- [Filesystem race and recovery tests](../tests/files/board-file.test.ts)
- [Packaged canvas, file actions, and LaunchServices tests](../tests/e2e/)
