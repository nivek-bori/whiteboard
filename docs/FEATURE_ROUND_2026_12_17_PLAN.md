# Whiteboard feature round — December 17, 2026

## Scope and integration rules

Implement the user's six feature groups below on top of the existing uncommitted tree-force work. Preserve unrelated edits and existing document contents. Use independent workers with explicit file ownership; the parent handles AI protection and integrates common command routing. Do not commit or replace the installed application. Deliver one ZIP containing one top-level `Whiteboard.app` after relevant checks pass.

Interpret “zoom up to 5%” as allowing zoom out to 5%, retaining the current upper limit. Interpret the requested scroll hump as a velocity hump: a monotonic position curve with a slow start, faster middle, and slow end. A hump in position would reverse direction, contrary to the requested no-bounce behavior.

References: the supplied circular WOVE selector; the single-line pill and multiline chat composer screenshots; the zoom popover with unwanted word wrapping. Use the reference geometry and hierarchy, adapting colors to Whiteboard's active theme. Do not add attachment, dictation, or reset buttons.

## 1. Circular file/history navigator

### Result

- Entries follow a genuine circular arc comparable to the WOVE reference, with the active entry at the circle's rightmost visible point and neighboring rows receding toward the left.
- Active title/index/dot are crisp and vibrant; inactive entries are distinctly gray. Selection color changes promptly rather than remaining faded throughout animation.
- Each swipe chooses an integer destination from its magnitude and direction; motion approaches that destination monotonically with zero endpoint velocity and no overshoot.

### Implementation

1. Replace elliptical `airArc` geometry with a responsive circle (equal radii), retaining top tools, footer, visible-row limits, label clearance, and edge clipping. Keep labels legible; do not rotate long filenames just to match numeric reference labels.
2. Replace coast-then-spring phases with explicit motion segments. Each segment stores start position, snapped target, elapsed time, and duration. Use a quintic smoothstep or equivalent minimum-jerk easing whose derivative is a single smooth hump.
3. Accumulate normalized wheel delta over a gesture to select a bounded target. Stronger swipes travel farther; small deliberate input can advance one item. Clamp to list endpoints.
4. Repeated input must retarget continuously without a position jump or reversal for same-direction input. Avoid restarting at zero speed on every trackpad event; coalesce gesture input or preserve incoming velocity with a bounded segment.
5. Keep click and keyboard selection, catalog refresh, history mode, drag/drop, reduced motion, empty lists, and list shrink behavior working.
6. Decouple selected color from a long speed fade; use a short color transition (roughly 70–100ms). Keep size emphasis smooth and avoid blinking between adjacent rows.

### Ownership and acceptance

Worker owns `AirNavigator.tsx`, `air-motion.ts`, `air-navigator.css`, and navigator-specific tests. Verify equal circular radii, monotonic motion, exact integer endpoint, smooth endpoint velocity, stronger swipe distance, repeated input, bounds, and reduced motion. Run only navigator tests.

## 2. Large-tree repair and jerk-limited motion

### Result

- The exact supplied tree remains finite, readable, and spatially coherent, rather than spreading into a huge horizontal strip or producing runaway branches.
- Nodes have equal response/mass. Individual drags retain per-node force offsets; whole-tree translation changes only the anchor.
- Medium-strength attraction starts and stops gradually with a moderately low maximum jerk. Preserve the existing force deadband and no-bounce requirement.

### Diagnosis before change

1. Save the supplied fragment verbatim as a regression fixture, preserving IDs, member ordering, directed edges, stored coordinates, widths, styles, and anchor.
2. Measure its graph topology, long-path depths, fan-out, multiple-parent connections, current engine outputs, total bounds, pair overlaps, and anchor displacement.
3. Identify the root cause of excessive expansion in the ranked/fan/physics pipeline and force relaxation. Do not merely cap coordinates, discard edges, rewrite the user's graph, or hardcode this fixture's IDs.
4. Check whether flattening originates in layout targets, repulsion, materialization/cache feedback, or animation; record the supported diagnosis.

### Implementation

1. Correct the general layout algorithm responsible for the supplied failure, including wide fan-out and shared descendants. Use geometry relative to a stable anchor.
2. Make relaxation bounded, deterministic where intended, and convergent without repeated re-layout drift. Maintain readability, node-size clearance, edge direction, and disconnected-component handling.
3. Add acceleration state to live node motion only if needed for a true jerk cap. Change acceleration by at most `maxJerk * dt`, cap speed, brake early, and prevent crossing a target. Reset derivative state appropriately for drag, topology changes, reduced motion, and large frame gaps.
4. Choose documented medium attraction and moderately low jerk defaults; keep existing adjustable force settings meaningful. Never silently overwrite saved user preferences.
5. Keep partial/whole-tree drag semantics, force offsets, anchor invariance, history, and reduced-motion behavior from the previous feature round.

### Ownership and acceptance

Worker owns tree layout engines, `tree-force-positions.ts`, `trees.ts`, `tree-layout-mode.ts`, `renderer/editor/tree-motion.ts`, and relevant tree tests/fixture. Do not edit `Canvas.tsx`, board schema, clipboard, or draft merge; report integration needs. Verify fixture bounds/overlaps and no runaway expansion, repeatability, finite results, equal response, no overshoot, bounded acceleration changes, and existing tree motion/offset tests.

## 3. Chat composer, transcript, and draft selection

### Result

- Chat background matches the board canvas in each theme.
- One rendered line uses a rounded pill with input and circular send button inline. Wrapped or explicit multiline text expands into a rounded rectangle with text above the lower-right send button.
- No upload or dictation buttons. Remove redundant Message/Send text chrome shown in the screenshot.
- While generating, clear the sent prompt from the composer and replace the send icon with a spinning progress icon; preserve existing cancellation capability and accessible labels. Do not show redundant waiting text.
- User prompts exceeding five rendered lines collapse by default, with Show more / Show less controls.
- Selected draft outlines become darker and solid so selection is unambiguous.

### Implementation

1. Inspect CodexSidebar state and submission lifecycle. Clear composer only on successful submission; keep text available after synchronous failures, and do not erase new text typed while a response streams.
2. Measure textarea line count via line height and scroll height, including width changes. Resize without a layout loop; cap growth with internal scrolling.
3. Style the single/multiline layouts closely to the supplied references with consistent insets, rounded corners, circular icon button, and board theme tokens.
4. Preserve Enter/Shift+Enter behavior, IME composition, focus, disabled/read-only states, and cancellation.
5. Clamp only user transcript prompts beyond five visual lines. Use an overflow measurement responsive to pane width, local expansion state keyed by message ID, `aria-expanded`, and full copyable text.
6. Apply solid/darker border only to selected draft objects; retain existing draft acceptance/rejection and pointer behavior.

### Ownership and acceptance

Worker owns `CodexSidebar.tsx/.css`, `DraftOverlay.tsx/.css`, and relevant chat/draft tests. Check one line, wrapped lines, long prompt collapse/expand, generation, error preservation, dark/light colors, and selected draft outlines. No changes to chat backend behavior beyond a documented integration request.

## 4. Zoom, title placement, and file rename

### Result

- All camera entry points allow 5% zoom and agree on bounds and displayed percentage.
- Zoom popover labels stay on one line and fit the available viewport.
- With exactly one whiteboard pane, its title sits in the application's top header. Tool panes such as chat do not count as additional whiteboards. Multiple whiteboards keep per-pane titles.
- Double-clicking a live whiteboard title enters an inline filename editor and renames its actual file safely.

### Implementation

1. Find shared camera limits and remove divergent hardcoded 10% clamps across fit, pinch, wheel, shortcuts, graph/preview, restore, and UI.
2. Give zoom action labels sufficient width/no-wrap, sensible button alignment and hit area, and viewport-safe placement.
3. Derive the count of visible board panes from pane bindings, not total pane count. Render the single title once in the WorkspaceHeader, maintaining traffic-light/control clearance and no-drag editor hit areas.
4. Add an inline rename control reusable by header and pane captions. Enter commits, Escape cancels; trim/validate a basename, preserve `.whiteboard`, reject separators/empty names and collisions. Avoid accidental duplicate-file creation.
5. Implement trusted IPC and a serialized file rename on the current BoardFile. Finish pending edits, save before move if required, handle disk conflicts and dirty state, update watching/history/catalog/path state and all views sharing the document. Unsaved boards use the existing save workflow. Do not overwrite another file.
6. Title edit must not trigger pane dragging or global shortcuts; cancel cleanly on pane/token changes. Report filesystem errors in the existing UI.

### Ownership and acceptance

Worker owns camera/zoom files, `canvas.css` zoom rules, WorkspaceShell, PaneWorkspace and captions, App title integration, main `index.ts` rename integration, board-file rename support, IPC/preload additions, and related tests. Parent will add command routing to App/index after this worker finishes. Coordinate any shared edit before making it. Verify 5% camera math, no zoom label wrap, one/two boards and chat, rename success/collision/cancel, shared document views, and save/reopen behavior.

## 5. Duplicate and supported Markdown paste

### Result

- Duplicate is available in the application Edit menu and with Cmd+D (Ctrl+D where appropriate), and duplicates the selected board objects in one undo action.
- Pasting Markdown converts only existing supported text styles and strips the corresponding syntax. It introduces no new style types.

### Implementation

1. Implement `duplicateSelection` using existing structured copy/paste helpers without touching the system clipboard. Use measured displayed bounds, a modest visible displacement, fresh IDs, preserved styles/offsets, remapped internal arrows, and full-tree membership only when fully selected. Return the created IDs for selection.
2. Parent wires the helper into Canvas, context menu, native Edit menu, shortcut registry, and active-pane routing. Text fields retain normal editing behavior; empty/read-only/busy selections do nothing.
3. Inspect existing FormatRun support and implement a conservative Markdown-to-supported-formats converter. Support only matching styles, e.g. bold/italic/strike if available; keep unsupported syntax literal rather than inventing rendering features.
4. Preserve literal asterisks, escaped markers, Unicode offsets, whitespace and multiline text; do not parse arbitrary HTML or execute content. Prefer explicit parser behavior to brittle global substitutions.
5. Apply conversion both when pasting a new canvas label and when pasting inside an existing rich text editor. Parent performs Canvas event integration using a helper returned by the worker.

### Ownership and acceptance

Worker owns `shared/board-clipboard.ts`, new Markdown helper, `renderer/editor/rich-text.ts` if required, and dedicated clipboard/Markdown tests. Do not edit board.ts/schema, Canvas, App, menus, or shared shortcut types. Verify copy-independent duplication, IDs/arrows/trees/offsets, one transaction integration, nested supported styles, unsupported syntax, escaped/literal markers, and insertion inside existing formatting.

## 6. Prohibit AI / Allow AI object protection

### Result

- Selected objects can be protected or unprotected through the menu. Protection is persisted, undoable, and preserved through duplication, copy/paste, saves, and drafts.
- AI edits cannot modify, remove, reparent, reroute, or indirectly reposition protected objects. Human edits remain available.

### Implementation

1. Add optional `aiProtected` metadata to supported selectable object records, schema/types/serializer/validator, and merge/copy paths. Missing means allowed. Protecting a whole tree protects its selected members and relevant selected arrows.
2. Implement an immutable selection command and menu actions `Prohibit AI` / `Allow AI`. Mixed selections must be deterministic, and UI labels reflect the available action without relying on model cooperation.
3. Add a shared invariant checker comparing a baseline with an AI candidate. Reject changed/deleted protected records and protection changes made by AI itself. Reject newly attached/changed incident edges and changes to a protected member's tree inputs when they would indirectly move it.
4. Enforce this check at AI edit staging and at draft acceptance against current board state, including stale drafts after the user changes protection. Avoid a whole-file replacement bypass. Reject a candidate atomically with a clear error.
5. Include concise protection guidance in AI board context while treating actual enforcement as authoritative. Do not claim this protects files from unrelated external programs.
6. Update document editing guidance with compatibility behavior and the new field. Keep optional fields backward-readable by the new application; note older app versions reject newly added fields.

### Ownership and acceptance

Parent owns board schema/model/commands/draft merge, shared protection helper, AI edit/backend enforcement, Canvas/context-menu/shortcut integration, and final docs. Check field round trip, offset-only interactions, selected/mixed objects, human edits, protected text/position/style/delete/arrows/membership, untouched objects, new unprotected objects, stale drafts, and atomic rejection.

## Integration and delivery

1. Review each worker's changed files and focused test results; resolve shared routing changes in one pass.
2. Run typecheck plus only tests covering these changes. Use an isolated packaged app/profile for focused end-to-end checks; never edit the user's actual board or replace their installed app.
3. Visually inspect navigator, chat, zoom, title, and a rendering of the supplied tree in both relevant layouts/themes as appropriate. If native UI access is unavailable, use the app's existing isolated Electron test harness and screenshots.
4. Build the updated macOS arm64 app, verify its signature, and ZIP only `Whiteboard.app`. Update the existing download item rather than create two output apps.
5. Report completed feature groups, actual validation, any remaining limitations, and the single ZIP link.
