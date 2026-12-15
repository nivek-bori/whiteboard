# Whiteboard acceptance report

## Whiteboard 1.16.0

- **Panes** — Verified single and split title centering, title-strip drag and cancellation, hover placement, keyboard placement, and ⌘W from a board, a graph, and a chat composer. The last pane retained the native Save, Discard, and Cancel flow. A graph placed below Chat exactly matched the preview and stayed interactive after closing its board. Unsent chat text survived moving, closing and reopening the pane.
- **Navigation** — Measured both arc endpoints at the left window boundary and the empty message at the arc midpoint. Checked outside-click activation for files and historical versions, disabled Chat while browsing, identical action coordinates, and Settings over the navigator. A pinned version gained its name after a live external edit moved the history cursor.
- **Trees** — Checked independent horizontal and vertical movement, measured rectangle separation, live dragging with a held node, animated release, text resizing, adding a branch, one-step undo, and Reduce Motion. Confirmed that Physics is the default and an explicit Ranked selection survives relaunch with the blend and spacing controls. Switching engines left the example file unchanged.
- **Verification** — TypeScript, 139 focused unit and filesystem tests, and 39 distinct packaged desktop scenarios passed across the focused runs. Electron used isolated profiles and sample boards. Chat tests used a local fixture. The Apple Silicon bundle passed strict code-signature verification.

[Implementation plan](LIVE_TREES_PANE_TOOLS_PLAN.md)

## Whiteboard 1.15.0

- Air replaces the old file and history list. The window-wide Settings surface covered Air, the graph and chat, then returned to the same search. Control-S, Command-K and Command-Shift-H toggled their intended views. Checked momentum, snapped selection, keyboard search, duplicate paths, removal of missing files, and Reduce Motion.
- Dropped catalog items and multiple named versions on all four edges. Verified nested splits, keyboard resizing, cancellation, a guarded unsaved-pane close, shared live edits and independent history. An external replacement changed only the live board. Read-only snapshots kept their labels and independent cameras. Restore followed by Undo restored the live document.
- Removed Ask About Selection from the menu, Settings, chat controls, prompt and request pipeline. Verified whole-board branches, drafts, undo, document isolation and conflicts with a synthetic CLI.
- TypeScript and 125 focused unit and filesystem checks passed. Across focused packaged runs 33 distinct desktop cases passed. Repeated the three timing-sensitive flows three times each after fixing initial wheel handling, pointer capture and caret restoration. Tested with temporary profiles. The active user document was not used.
- The pane arrangement is session-local. The active window keeps at least one editable board. Native Save is disabled on a historical view. A graph or chat still belongs to its board.

[Air and panes implementation plan](AIR_PANES_PLAN.md)

## Whiteboard 1.14.0

- Switched an open tree to Physics, checked local graph rendering, changed both sliders and relaunched in an isolated profile. Measured placements after reopening matched the adjusted view. The saved board remained byte-for-byte unchanged.
- Compared a private 83-node, 91-arrow board copy in packaged Electron at blends of 0, 25, 50, 75 and 100 percent and spacings of 0.5, 1 and 1.5. All 1,365 physics routes were present. All ranks stayed aligned and no label rectangles overlapped. Measured clearance from unrelated labels stayed above 6 world units for the rendered strokes and heads. The original file and private captures are excluded from this repository.
- At 100 percent toward Fewer crossings and regular spacing, eight connectors bent in Ranked and four in Physics. At the compact endpoint, seven bent in Ranked and twelve in Physics. These are results for one board, not a guarantee for other trees.
- TypeScript, 51 targeted unit cases and eight packaged desktop scenarios passed. Coverage included cache invalidation, deterministic force settlement, routing and clearance, engine persistence, slider behavior, graph navigation and tree editing.

[Release plan](PHYSICS_RELEASE_PLAN.md) · [Physics design](PHYSICS_AND_PANES_PLAN.md)

## Whiteboard 1.13.0

- Verified the right sidebar’s Transcript first layout with a deterministic CLI fixture. Branching after a reply preserved the original conversation and excluded later messages from the new branch. The chat retained its active transcript when hidden.
- Command-I opened the sidebar for a selected label and text range. Deletion of a selected box removed its attached arrow after Apply and the sidebar undo action restored both. Selecting only an arrow preserved both endpoints. Selecting a phrase preserved the rest of the text. Selection scope blocked sends against a deleted target.
- Whiteboards appeared as searchable rows with filenames and paths. Checked version preview and restore, navigation icon styling, duplicate names and stale files. Zoom shortcuts affected the focused graph or canvas independently, including zoom below fit.
- TypeScript, 124 relevant unit checks across focused runs and 25 packaged Electron scenarios passed. The chat tests used synthetic boards.

[Implementation plan](TRANSCRIPT_PLAN.md)

## Whiteboard 1.12.0

- Tested the folder and history controls above search, keyboard shortcuts, escaping the sidebar, and returning from a version preview without changing the board. A committed canvas edit appeared in the active board thumbnail while the library was open.
- Checked recent and folder-added files, duplicate filenames, guarded opens, pruning missing paths, keyboard navigation, live routed thumbnails, and the current board’s 2 × 2 tile. Compact windows use two preview columns and wider panes allow three or four. Visual review led to shorter captions while retaining the full filename for search and assistive technology.
- With the graph and global chat open, the model chooser stayed centered in the canvas. TypeScript, 18 focused unit tests, and eight distinct packaged desktop scenarios passed across focused runs.

[Implementation plan](SIDEBAR_LIBRARY_PLAN.md)

## Whiteboard 1.11.1

- A Select click reopened an existing object, arrow, or passage conversation. Direct passage clicks chose the highlighted text. The latest choice survived reopening the board, including navigation through the local graph. Dragging, modifier clicks and right-clicking did not launch a conversation.
- Ordinary selection had an unfilled outline. Chat anchors retained their tint. The global chat composer and disconnected status used a neutral surface in both appearances.
- Fix Width captured measured text width. Mixed selections, undo, redo, reopening, flexible multiline text, native clipboard routing and formatted text selection were checked. While testing the editor, actual keyboard input reached a foreground test window. The editor regression now drives a background test window.
- TypeScript, 68 affected unit tests and 12 distinct packaged desktop scenarios passed across focused runs.

[Implementation plan](CHAT_WIDTH_PLAN.md)

## Whiteboard 1.11.0

- History tests traversed a 220-edit journal, exercised the 200-edit and 24-hour checkpoints, preserved named versions after branching, and verified Save As, external changes, storage failures and recovery. A packaged test quit and relaunched Whiteboard twice to verify undo and redo against the saved file. Viewing a named version kept file bytes intact until Restore Version.
- Selection and workspace tests covered simultaneous history, graph and chat panes, keyboard resizing, popup bounds, pointer selection, tree dragging and the creation style picker. Visual review led to keeping the selected label visible when the graph is resized, and separating chat controls from the native header.
- A whole-tree draft rendered exactly one instance of each label and connector. The signed-in CLI used a selected text range to bold a word and add a connected node to a disposable board. The board changed only on Apply. Scope tests rejected out-of-selection changes including indirect deletes and tree moves.
- TypeScript, 141 targeted unit/filesystem checks, and 25 distinct packaged desktop scenarios passed across focused runs.

[Implementation plan](HISTORY_WORKSPACE_PLAN.md)

## Whiteboard 1.10.0

- The packaged app opened the one-hop tree pane from a node or an arrow, hid the contextual control after deselection, and handled the native ⌘L toggle. Visual review on the research example prompted a camera adjustment to keep the selected label visible beside the pane.
- Mixed bold, italic and underline on one word survived commit, undo, redo and multiline editing. Selection chat restored a passage highlight after an edit before the passage and after reopening the board. Object chats had distinct colors, independent histories and an explicit draft review before writing.
- The native ⌘/ chooser persisted a model and effort only on the second confirmation. Both appearances were inspected. A real CLI turn on a synthetic board using GPT-6.2-Sol at low effort correctly identified the selected word and staged a connected node, which appeared on the board after Apply.
- TypeScript, 151 relevant unit tests and 11 packaged Electron scenarios passed.

[Implementation plan](SELECTION_TOOLS_PLAN.md)

## Whiteboard 1.9.0

**Tree review.** Compared the 83 connected nodes and all 91 arrows of the private comparison board against 1.8. The packaged app rendered full-tree and close-up views at structure settings 0%, 25%, 50%, 75% and 100%, each with the distance slider at its minimum, midpoint and maximum.

- At 0% structure, the original six-child family had consecutive clear gaps of 63, 287, 1274, 1332 and 63 world units. Equal-width gaps for this family measured 63 at minimum distance, 126 at the midpoint, and 189 at maximum, throughout the five structure settings. Label widths were preserved.
- Early revisions improved the middle of the blend but left the small branches outside the main family at the endpoints. Reserving interior slots for leaves and narrow chains improved the fan. Follow-up ordering and hub positioning used intersections, departure crowding, lengths and turns on the routed paths, including curved detours.
- Re-solving the horizontal order on each distance change sometimes increased a gap as the slider moved left. Scaling the positive gaps of a single ordering made the distance control linear in both axes. Alternatives that widened already even fans or added detours without clearer separation were dropped.
- All 15 combinations retained 15 aligned ranks and zero overlapping labels. An independent, curve-subdividing check examined shafts, arrowheads and unrelated rectangles, accounting for the width of the stroke and a conservative bound on the curve approximation. The smallest measured clearance exceeded 6 world units. Equal head arm lengths held across all visible connectors at each camera scale. The geometry caps a head only when the full shaft is too short.
- Crossing counts can trade against spacing and detour length. At 0%, 25%, 50%, 75% and 100%, pairs of unrelated shafts crossing in the fit-to-board views measured 18, 16, 16, 9 and 10. Corresponding baseline counts were 19, 17, 18, 7 and 9.

**Draft review.** The eye on the Draft badge toggles the proposal for comparison with the live canvas. The preview covers the old text bounds when a proposed replacement is shorter. A live Codex turn staged a new label and connector, answered a question about the pending work, and wrote the board only after Apply.

**Checks.** TypeScript, 95 affected unit tests and 11 packaged desktop scenarios passed. The scenarios covered spacing persistence, curve selection, marquee, zoom, preview geometry, draft visibility, conflict handling, Apply, Discard and undo. The release archive was extracted and its Apple Silicon app signature checked.

[Implementation plan](READABILITY_PLAN.md)

## Whiteboard 1.8.0

Release source `481811d`. Verification was scoped to the changed features: TypeScript, 118 distinct relevant unit tests, and 21 distinct packaged desktop scenarios. Focused reruns covered the final changes to draft framing, measured previews and enclosed endpoints.

- **Draft lifecycle.** A live signed-in Codex CLI proposed a box and connector on a disposable board with an empty text answer. The named file retained its original bytes. A follow-up question about the pending proposal received a text answer. History contained both prompts and one answer. Apply saved the change. Targeted tests also exercised revisions, Stop, Discard, document switches, an unrelated external edit, a conflicting edit and single-step undo/redo.
- **Switcher.** Checked four equal columns; the current tile measured twice an ordinary tile's width and height plus the gap. The current unsaved board was searchable. Checked keyboard navigation around the large tile, stale files, and abbreviated paths in card tooltips. The large tile uses live measured geometry.
- **Layout.** Equal-depth boxes shared their top coordinate across all 15 ranks on an isolated copy of the 83-node board. Checked 0, 25, 50, 75 and 100% settings. The previous Compact branches inter-rank gap is multiplied by 1.10 after accounting for the tallest label. Retired Short connections settings migrate to 50%.
- **Routing.** At each of those five settings, all 91 arrows rendered. Measured the distance from every visible shaft segment and arrowhead arm to each unrelated label, subtracting half the painted stroke width. The closest ordinary ink on the test graph was approximately 5.5 world units from an unrelated label. Unit and desktop cases covered bent arrows, narrow endpoints, selection, drag previews, minimum zoom, thumbnails and an enclosed endpoint. An unavailable path leaves the graph edge intact.
- **Scope.** Drafts and conversation history are per open document session. Draft changes reach disk through the normal save lifecycle after Apply. The router uses bounded work and signals unavailable connectors when it cannot find a clear path.

[Draft preview](acceptance/chat-draft.png) · [Implementation plan](DRAFT_LAYER_PLAN.md)

## Whiteboard 1.7.0

Build `fb22144` passed TypeScript, 203 unit and filesystem tests, and 41 packaged desktop tests on Apple Silicon. The extracted release passed strict macOS signature verification.

| Grouped snapshot of testing.whiteboard | 1.6 Fewer crossings | 1.7 Fewer crossings |
| --- | ---: | ---: |
| Boxes / arrows | 83 / 91 | 83 / 91 |
| Crossings of unrelated arrow shafts | 2 | 1 |
| Overlapping labels | 0 | 0 |
| Shaft intersections with unrelated label bounds before masking | 12 | 11 |
| Median endpoint gap from the measured label rectangle | 0 | 9 world units |
| Mean shaft length | 249 | 263 world units |

The new default increases base horizontal, vertical and component gaps by 12.5%. A fresh profile used Fewer crossings. An explicit alternate layout persisted across relaunch. Some straight shafts still pass behind other labels. The canvas and preview place a four-unit background margin around grouped labels to keep the text legible. Very short arrows reduce the endpoint gap proportionally.

The picker uses a four-column swatch grid and four Aa glyphs. The packaged UI measured 148 CSS pixels wide with 36-pixel cells and 32-pixel selected tiles. Checks covered both appearances, hover, keyboard focus and activation, accessible control names, mixed selection, styling and undo. The packaged suite also checked open-document events, file switching, and in-flight AI edits.

[Dark picker](acceptance/picker-dark.png) · [Light picker](acceptance/picker-light.png) · [UI reference](SELECTION_INSPECTOR_REFERENCE.md) · [Concurrent edit proposals](BACKGROUND_EDITING_OPTIONS.md) · [Five chat concepts](CHAT_CONCEPTS.pdf)

## Whiteboard 1.6.0

Build `dce362e` passed TypeScript, 196 unit and filesystem tests, and 39 packaged Electron tests on Apple Silicon. The release app passed strict macOS signature verification.

### Measured tree layouts

Reviewed the rendered layouts in the packaged app using the connected component of a private board snapshot. The disposable test document groups its 83 connected labels and all 91 arrows. Eight isolated labels were outside the comparison. The previous release and all three options used the same members, edge directions, fonts and window size. Distances below are mean visible shaft lengths in world units, rounded to the nearest unit. Crossings count interior intersections of two unrelated arrow shafts.

| Layout | Mean shaft length | Crossings | Overlapping boxes |
| --- | ---: | ---: | ---: |
| Previous release | 881 | 5 | 0 |
| Compact branches | 382 | 15 | 0 |
| Short connections | 249 | 7 | 0 |
| Fewer crossings | 249 | 2 | 0 |

Short connections produced the shortest total length. Fewer crossings retained almost the same length and made the shared branches easier to trace. The settings persisted after relaunch. Cycling through the three choices changed rendered coordinates and preserved the open test file's bytes. Compact packing allows branches at separate depths to use the same vertical band. An overlapping x interval and each direct parent still constrain node placement.

### Desktop interactions

- At 10% zoom, the connector layer retained a one-CSS-pixel shaft and a visible tip. Light and Dark checks covered geometry, clipped endpoints and selection. Marquee tests used the drawn stroke and chevrons.
- Selecting text exposed twelve tldraw colours and four font families. Mixed selection, one-step undo/redo, font-dependent bounds, existing files, save/reopen, previews and clipboard round trips passed. Arrow-only selection exposed colour.
- The switcher pruned confirmed missing files and directories that replaced files. It kept malformed files discoverable. Typing from the grid or an empty screen preserved the first character. Keyboard navigation, Escape, native Add Folder and scroll pagination passed.
- Settings and switcher content are approximately 10% larger. Light and Dark chat composers kept a visible neutral focus cue.

[Selection inspector](acceptance/style-inspector.png) · [Tree layout settings](acceptance/layout-settings.png) · [Filename search](acceptance/filename-search.png) · [Implementation plan](LAYOUT_STYLE_PLAN.md)

## Whiteboard 1.5.0 — branch spacing, pointer selection and quiet chat

**Release result.** Build `068b15b` passed strict TypeScript and the complete suite: **182 unit/filesystem tests and 33 packaged desktop tests, 215 total**. Tested on Apple Silicon with macOS 15.7.4.

| Workflow | Observed result |
| --- | --- |
| Tree layout | Parent positions follow their children's measured spans. Independent subtrees occupy separate horizontal intervals, shared children have one placement, long chains stay aligned, and a busy parent gets extra vertical clearance. The 25-node field study fixture retained every arrow and all longest-parent ranks. Reviewed Light/Dark screenshots. Rank guide geometry was removed from canvas and previews. |
| Pointer selection and panning | Two-axis trackpad-style wheel events panned the viewport. A drag from empty space selected two partially touched labels after pan and zoom. Dragging across just a connector selected the arrow. Shift-drag added to the baseline; Escape restored that baseline and the marquee disappeared. Selected object/tree movement and drawing connectors still worked. Geometry cases covered every drag direction, touching edges, diagonal strokes and chevrons. |
| Keyboard | Native window input for Command-T grouped a multi-selection. Command-T with the context menu open released the members. Undo restored the tree; the shortcut left an active text draft alone. Settings supports rebinding and retains existing user assignments. |
| Chat | A connected empty pane had no visible text. A delayed probe produced no interim status. Signed-out and failed connections displayed exactly one **Error: no Codex connection** message. A successful retry cleared the error. Neutral controls retained keyboard and screen-reader labels. |
| Live connection | Opened the packaged app with a disposable board and the installed, signed-in Codex CLI. The blank pane accepted a message and added an Observation box and a directed arrow from the existing Sample node; both were saved on disk. |
| Regression | Existing persistence, undo/redo, native Finder open, appearance, external edits, Codex operations, tree movement and clipboard tests passed. Trackpad movement was exercised via wheel events; the test did not operate physical trackpad hardware. |

[Branch layout in Dark](acceptance/branches-dark.png) · [Branch layout in Light](acceptance/branches-light.png) · [Overlap selection](acceptance/pointer-marquee.png) · [Empty chat](acceptance/empty-chat.png) · [Example board](../examples/field-study.whiteboard) · [Implementation plan](BRANCH_SELECTION_PLAN.md)

## Whiteboard 1.4.0 — tree layout and clipboard

**Release result.** Source `ff918b6` passed strict TypeScript, validation of the branching example, the signed Apple Silicon package build, **173 unit/filesystem tests** and **27 packaged desktop tests**. All 200 passed on macOS 15.7.4. Existing board files without trees retained their canonical serialization.

| Workflow | Observed result |
| --- | --- |
| Tree membership and rows | Shift-selected separate nodes, grouped from the right-click menu, and created a hierarchy by dragging arrows. Verified roots, shared children, and placement one row below the deepest parent. A cycle was rejected. Strict center-distance ranking held for unequal widths and differing direct-child counts. |
| Editing and movement | Selecting one member highlighted it alone. One drag translated every member by the same world displacement and left an outside node fixed. Removing a hierarchy arrow reflowed the tree and a single undo restored it. Releasing a selected member retained the remaining tree after reopening. |
| Formatted clipboard | Verified the custom format and readable JSON, fresh pasted IDs, internal edge remapping, complete groups, cursor placement, grouped undo, and a cross-document paste of an eight-node tree with nine arrows. A failed clipboard write preserved the cut selection and its original file. A coordinate-boundary test covered trees whose visible layout extends beyond persisted fallback positions. |
| Plain clipboard and shortcuts | Verified top-to-bottom, left-to-right text extraction, preserving embedded newlines. Pasted plain text as a single box. Remapped a clipboard command through Settings and verified that ordinary Command-C in a text editor still invoked native text editing. |
| Desktop and native pasteboard | Packaged tests isolated the final clipboard storage operation while exercising the real Electron IPC and ClipboardItem format. A separate smoke test routed the interchange to a private named AppKit pasteboard. It round-tripped native Whiteboard data plus UTF-8 JSON, pasted an intact graph, and confirmed Plain Copy replaced both formats with ordered Unicode text. The user's general pasteboard was untouched throughout testing. |
| External and Codex edits | The file watcher reflowed a tree after an outside arrow edit. A live signed-in Codex session grouped three existing boxes using two existing arrows, persisted the result, and canvas Undo/Redo reversed and restored the tree. |

**Implemented interaction choices.** Parent arrows point toward children. Multi-parent hierarchies are valid. Guides are visible in both appearances. Tree membership is explicit, and Untree releases the selected members. New drawable types can supply their ID and measured bounds to `TreeNode<T>`; the current canvas exposes text boxes as nodes.

[Branching tree in Light](acceptance/tree-light.png) · [Branching tree in Dark](acceptance/tree-dark.png) · [Context menu](acceptance/tree-menu.png) · [Example board](../examples/research-tree.whiteboard) · [Implementation plan](TREE_CLIPBOARD_PLAN.md)

## Whiteboard 1.3.0 — Codex edits, Settings and canvas zoom

**Release result.** Application source `273d13a`, tested on Apple Silicon with macOS 15.7.4 and Codex CLI 0.175.0. Strict TypeScript, the example-board validator and the ad-hoc signed packaged build passed. The final suite passed **146 unit/filesystem tests and 23 packaged desktop tests (169 total)**.

| Workflow | Evidence |
| --- | --- |
| Codex graph editing | In the actual packaged sidebar, the signed-in Codex CLI created a Follow-up box at (350, 260) with a directed arrow from the existing Evidence box. Confirmed the new box coordinates and edge IDs in the saved JSON. One canvas undo restored the entire original graph; redo restored the complete edit. |
| Questions and conflicts | The real CLI answered which box points to Follow-up without changing a byte of the saved file. Deterministic tests rejected invalid operation batches and stale replies, including an external replacement during an edit request. Unit tests cover canceled turns, active gestures, document switches, box deletion and incident arrows, stable IDs, and arrow redirects. |
| Settings and shortcuts | Opened Settings using the gear and Command-comma, checked both sections, selected a CLI, saved a custom shortcut, and checked native routing and collision handling. The previous sidebar binding migrates. Settings and the sidebar contain no reset-to-default button or composer caption. |
| Zoom | Tested ⌘=, ⌘+, ⌘− and popover commands against the canvas camera. The visible viewport center stayed fixed. Zooming during text editing preserved the caret focus and draft value. The percentage has a transparent background, zero border and no box shadow, including hover. |
| Regression | Passed the existing drawing, file observation, conflict recovery, native appearance, Finder document opening, board switching and chat lifecycle scenarios. |

**Test adjustments.** The zoom tests now distinguish the percentage from the new Zoom In and Zoom Out menu items. The Finder test activates the window and waits for a stable label before editing it after an open. The release suite uses disposable documents and profiles.

[Settings, Light](acceptance/settings-light.png) · [Settings, Dark](acceptance/settings-dark.png) · [Live Codex edit](acceptance/codex-edit.png) · [Implementation plan](CODEX_EDITS_SETTINGS_PLAN.md)

## Whiteboard 1.2.0 — workspace, switcher and Codex

**Release result.** A clean checkout of `b91e914` passed strict TypeScript, the example-board validator, 118 model, file, preference, shortcut, catalog and chat tests, and all 20 packaged desktop tests. **138 passed, zero failed or skipped** in the final suite. Tested on Apple Silicon with macOS 15.7.4. The build uses the same ad-hoc local signing and offline drawing support as 1.1.

| Workflow | Verification |
| --- | --- |
| Native window | Electron’s hidden-inset title bar keeps the macOS traffic lights. The packaged window reports the configured button position and supports close, minimize and full screen. The filename sits within 2 CSS pixels of the whole-window center. Focusing the blank canvas and deselecting a box show no perimeter outline; selecting a box still shows its outline. |
| Shortcuts | Native window key events opened the switcher with ⌘K, toggled chat with ⌘⇧J and a recorded replacement, and started a new board with ⌘N. The recorder rejected a reserved binding. Reset restored the default. Preference unit tests covered persistence. |
| Switcher | Filename filtering is case-insensitive. Tested recent boards, opt-in folder discovery, distinct paths with matching filenames, drawing thumbnails, keyboard opening, dismissal, new boards, and cancellation of an unsaved-document prompt. |
| Sidebar | Packaged tests selected an executable through the normal chooser, exercised multi-turn messages, Stop, toggling, and document isolation. Feature tests covered missing/signed-out/invalid providers and CLI failures. Additional live checks used the installed ChatGPT-authenticated Codex CLI 0.175.0 with synthetic data. Asked which label pointed to Question; actual answer: **Marigold**. A follow-up recalled that answer. Checked that board bytes stayed identical. |
| Regression | The existing drawing, external edits, recovery, undo, light/dark appearance, and Finder-open scenarios all passed. |

**Boundaries.** Renderer screenshots show the app content; macOS draws the native traffic lights outside that capture. File previews approximate text layout and sample large diagrams. Codex receives the board and recent turns on Send. This release provides conversational replies; file editing by external agents remains supported separately.

[Window](acceptance/workspace-window.png) · [Board switcher](acceptance/workspace-switcher.png) · [Codex in Dark](acceptance/workspace-codex.png) · [Codex in Light](acceptance/workspace-codex-light.png) · [Implementation plan](WORKSPACE_PLAN.md)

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
