# Whiteboard 1.18.0 acceptance

## Delivered behavior

- Pane drops replace the hovered pane; Shift splits it. Tool panes retain their source-board split fallback. Titles truncate at 15% of their pane width.
- Cmd-click opens an object's subwindow. It follows single-object selections across views of the same document, saves inside the owner, and participates in document undo, redo, duplicate, copy and paste.
- Local graph includes arrow-connected objects outside trees.
- Free-object movement and width resizing snap to edges and centers within six screen pixels. A capped, sorted index is built once per gesture; movement uses binary searches. Command bypasses snapping.
- Fast double-clicks tolerate small pointer drift; resizing works along the whole left and right edges. Selected-object bold, italic and underline apply to complete labels, and Option-Shift-Up/Down extend by hard-line paragraph boundaries.
- One Copy command preserves Whiteboard object data privately and provides clean text to other apps. Private rich paste preserves source marks and normalizes Windows line endings. One mounted text editor preserves native undo across typing and formatted paste.
- The serif uses tldraw's bundled IBM Plex Serif faces. Four font choices, the requested dark selector colors, off-white selections, smaller toolbar icons, a lower toolbar and the blurred zoom chip are present.
- Navigator curvature stays within the 15% bound and its backdrop fades fully to transparent.
- Settings has searchable categories, grouped shortcuts, tree controls and additional AI instructions. Cmd-period toggles persistent Zen mode.
- Chat uses Enter to send or queue and Shift-Enter for newlines, wraps within its pane, and presents compact pending-draft rows above the composer.

## Verification

- TypeScript checking and `git diff --check` pass.
- The final focused unit/file batch passed 522 tests across 29 files. A subsequent large-selection regression was added and all 10 snapping integration tests passed, bringing that covered set to 523 tests.
- The 132-case packaged-app batch passed 130 cases. The remaining cases contained outdated expectations for the disabled-control surface and text-size reflow. Those expectations were corrected to the intended behavior; all 37 cases in the final affected-suite run passed.
- The final package contains version 1.18.0. ZIP integrity, exactly one top-level `Whiteboard.app`, and the extracted bundle's macOS signature were verified. The extracted app launched into its canvas without renderer errors.
- Dark canvas, inspector, toolbar, zoom chip, chat draft row and settings screenshots were visually reviewed. App tests used isolated profiles and background windows.

## Important boundaries

- The reported under-100ms marquee failure did not reproduce. Tests cover rapid press/drag/release with sparse input events and the large supplied tree; defensive pointer-capture handling is included.
- Tree position changes glide. Label-size changes publish bounds and positions together, preventing transient connector-clearance violations; the regression verifies nine world units at each grouped endpoint.
- Copy's public representation is plain text; the receiving app chooses its font and color. Whiteboard's private representations retain editable objects and supported marks.
- Subwindows are stored recursively, with depth limited to eight; this UI opens one level. Older versions reject files containing `subboard`.
- The installed application was not replaced, and repository changes remain uncommitted.

Plan: [Feature round](FEATURE_ROUND_2026_12_18_PLAN.md).
