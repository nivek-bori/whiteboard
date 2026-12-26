# Launch window size plan — 2026-12-23

## Requested behavior

Every fresh Whiteboard process opens its window at the selected display’s full usable area. The window remains a normal, resizable macOS window; it does not enter native full-screen mode or a separate full-screen Space. The usable area excludes the menu bar and Dock.

## Implementation

1. In `src/main/index.ts`, change `createWindow()` to `createWindow(coldLaunch = false)`.
2. Keep reading the saved workspace and its bounds. Use saved bounds to choose `screen.getDisplayMatching(...)`; when there are no saved bounds, choose `screen.getPrimaryDisplay()`.
3. For `coldLaunch`, pass that display’s `workArea` (`x`, `y`, `width`, `height`) directly into the `BrowserWindow` constructor. Ignore the saved width/height for this launch, but retain their display-location hint.
4. For a warm reopen, retain the existing `clampWorkspaceBounds` behavior and existing fallback geometry.
5. Change only the initial `app.whenReady()` window creation to `createWindow(true)`. Keep `open-file` and macOS `activate` creation calls on their default warm behavior.
6. Keep normal full-screen defaults. Do not call `setFullScreen`, `setSimpleFullScreen`, or `maximize`; constructor bounds avoid hidden-window timing differences and a small-window flash. Manual window resizing and manual full-screen commands remain available.
7. Preserve workspace restoration, documents, pane ratios, cameras, focus, saving, and background-test handling. Add no settings, preference format changes, dependencies, or code comments.

## Display and lifecycle cases

| Case | Result |
| --- | --- |
| First launch with no saved workspace | Primary display’s full work area |
| Quit after resizing smaller | Next process uses the saved display’s full work area |
| Previous display disconnected | Electron chooses a current matching display; its work area is used |
| Open a `.whiteboard` file while launching | Initial process window still uses cold-launch bounds; normal file-open handling continues |
| Close the red window button, then reopen while the process remains alive | Existing saved-bounds restoration |
| Renderer reload | Existing native window size stays unchanged |

## Focused acceptance

Add one packaged test to `tests/e2e/workspace-relaunch.spec.ts`, reusing its isolated profile lifecycle:

1. Launch with a named fixture board and assert native bounds equal the primary display’s work area; assert `isFullScreen()` and `isSimpleFullScreen()` are false.
2. Resize/reposition to a smaller normal rectangle within that display, then quit through `app.quit()` so workspace capture and persistence run.
3. Confirm saved bounds contain the smaller rectangle, then launch a new process with the same profile.
4. Assert native bounds equal the work area selected from those saved bounds, both full-screen checks remain false, and the named board/content restored.
5. Capture the reopened window plus direct native bounds/full-screen evidence for the parent’s final proof.

Run `npm run typecheck`, package, and the focused new test plus the existing warm native-close/reactivation and renderer-reload cases using `WHITEBOARD_E2E_BACKGROUND=1`. Do not replace or stop the user’s installed app. Refresh the existing download ZIP only after the packaged checks pass.

## Ownership and completion

The implementation worker owns `src/main/index.ts`, the added relaunch test, and any directly affected relaunch expectations. Preserve all prior uncommitted work. The parent handles final package verification, screenshot delivery, and updating the single-app download.

Research completed by `research_launch_size`; this plan makes no source changes and runs no tests.

## Implementation result

- Initial window construction uses the chosen display’s work area. Existing warm reopen calls retain saved-bounds clamping.
- Added the packaged test `fills the display work area on each process launch and restores the named board`. It records `reopened-window.png` and `native-bounds.json` in its Playwright output directory.
- `npm run typecheck` passed. Final package verification and ZIP refresh are handled separately.

## Packaged acceptance

- Typecheck and signature verification passed.
- Cold launch and quit/relaunch test passed: initial/restored bounds equal workArea `{x: 0, y: 0, width: 2560, height: 1440}`; both native fullscreen flags false. Saved smaller bounds `{x: 40, y: 40, w: 2480, h: 1360}` were retained as the display hint and superseded by work-area size on the next process launch.
- Renderer reload test passed with board, chat and pane geometry restored.
- Warm close/reactivation passed after explicitly resizing the window smaller; native bounds and pane geometry remained at the smaller size. The test waits for pane layout to settle after native resize before taking its comparison snapshot.
- Screenshot: `/tmp/codex-5db14f63-refinements/launch-size-results/workspace-relaunch-fills-t-299f8-nd-restores-the-named-board/reopened-window.png`.
- Native evidence: the adjacent `native-bounds.json`.
