# Whiteboard

A local macOS canvas for styled text and center-bound arrows. One UTF-8 JSON file contains the entire board. The app works offline and watches that file for edits from an external agent.

## Run or package

Use Node.js 24 and npm on macOS. Install and launch the development build:

```bash
npm ci
npm start
```

Build the standalone app:

```bash
npm run package
open "out/Whiteboard-darwin-$(node -p 'process.arch')/Whiteboard.app"
```

The Apple Silicon bundle is **out/Whiteboard-darwin-arm64/Whiteboard.app**. Open a board with **File → Open** or open a `.whiteboard` document in Finder. For a specific local build, use Finder’s **Open With → Whiteboard** or pass the document to `open -a`. The packaged app includes Electron, the renderer, and the font.

## Draw and edit

- Double-click blank space, type a label and press **⌘ Enter**. Return inserts a newline. **T**, then a drag, sets a fixed wrapping width.
- Press **A** once. Drag anywhere inside a source label to anywhere inside a destination label. Continue dragging to connect more labels. **V** or **Esc** returns to Select.
- Select text to choose its colour from the swatch grid or its typeface from the font icons. Hover a control to see its name. A selected connector also has a colour control. A style change on a multi-selection is one undo step.
- Drag a label to move it. Selected side handles resize it. Delete removes a label and its incident arrows in one undoable step.
- With the Select pointer, scroll with two fingers to pan. Click and drag from empty space to select any label or arrow the rectangle touches. Shift-drag adds to the selection. Escape cancels. Pinch zooms around the pointer. Click the lower-left percentage for Zoom In, Zoom Out, and Fit.
- **⌘ S** chooses the first save location. Subsequent committed edits autosave. During conflicting edits, **Save My Copy** preserves the local draft separately, and **Use Disk Version** loads the external version.

While editing a label, select characters and use **B**, **I**, or **U** in the formatting toolbar. Styles combine within a word or across lines. **⌘B**, **⌘I** and **⌘U** also toggle bold, italic and underline while editing text.

New text uses Times New Roman. Flexible labels grow with their text. Right-click a text box to switch between fixed and flexible width. Fixing its width keeps the current size and wraps further typing. Selecting Text or Arrow immediately opens the style picker on the upper-right of the canvas.

## Version history

**⌘Z** and **⌘⇧Z** traverse committed board edits. The local history journal has no edit-count or age cutoff and reopens with a saved board on this Mac. History begins when this version first opens the board. Save As carries existing versions into the new board and then tracks it independently.

**View → Name Version** saves a searchable checkpoint. **View → Version History** opens the Air navigator over the workspace. Choose a version and press Return to preview it. Click **Restore Version** only when you want to replace the live contents. Restore is undoable. Automatic versions are created after 200 committed changes or when 24 hours have elapsed with changes since the last checkpoint.

## Trees and clipboard

**Tree / Untree** — select nodes and press **⌘T**, or use the right-click menu. **A** draws parent → child arrows. Children sit below their parents. Nodes at the same longest-path depth share a row, including nodes in disconnected branches. Shared children appear once and keep all incoming arrows.

**Settings → Tree layout → Layout engine** offers Ranked (default) and Physics. Physics uses the ranked layout as a starting point. Neighboring labels push apart, arrows pull connected labels together, and centering keeps branches near their tree. The hierarchy holds equal depths on one row. Physics settles when the graph or measurements change, then stays still while you read. Existing tree drags remain rigid. The layout engine is a local preference. You can switch engines without creating a board edit.

Physics checks the curved connector paths before accepting movement. If moving one row introduces a crossing elsewhere, it can keep that row in place while improving the others. A simple chain needs no horizontal adjustment. Trees that exceed the solver’s work budget keep their ranked placement.

**Tree layout blend** blends between **Compact branches** at 0% and **Fewer crossings** at 100%. The preference applies to the active canvas and version previews and is saved in the app profile. New profiles start at **Fewer crossings**. The previous Short connections preference migrates to 50%. Each rank begins below the tallest label on the preceding rank, with a gap 10% larger than the previous Compact branches gap. Tree connectors bend around unrelated objects. When an obstruction prevents a safe route, the canvas shows a blocked-connector count and retains the relationship in the file. Changing the setting alone leaves the saved board bytes and undo history intact.

**Settings → Node spacing** scales the open space between labels equally on both axes. The midpoint preserves normal spacing. The minus and plus ends use half and one-and-a-half times that distance. Labels keep their measured sizes, and the distance slider preserves sibling order. Routed tree connectors round their turns and use the same head size as straight connectors at the same zoom, with a length cap for very short arrows.

**Move or release** — dragging any member moves the group. Clicking one member selects only that member. Press **⌘T** on a member to release it at its current position. To extend or combine trees, select eligible nodes from the groups and choose Tree. External connectors follow their endpoints. A cycle inside a tree is rejected.

**Clipboard** — Copy preserves selected nodes, connections and complete tree groups in readable Whiteboard JSON. Plain Copy writes text in reading order, with a newline between nodes. Cut removes the selection after a successful Copy. Paste inserts at the right-click position or the last canvas pointer position; the initial fallback is the viewport center. Pasted graphs receive fresh IDs. Partial trees paste as ordinary nodes; copying an arrow includes its endpoint boxes. Plain text pastes as one text box.

The [field study example](examples/field-study.whiteboard) shows four branches and shared descendants; the [smaller example](examples/research-tree.whiteboard) is easier to edit by hand. Tree layout accepts a generic object with stable identity and measured bounds. Text is the current drawable type; arrows participate only as edges.

## Workspace shortcuts

| Action | Shortcut | Behavior |
| --- | --- | --- |
| New whiteboard | **⌘N** | Starts an untitled document. A modified board goes through the usual Save, Discard, or Cancel prompt. |
| Toggle sidebar | **⌃S** (Control-S) | Opens the most recently used navigator view, or dismisses it if already open. |
| Switch whiteboard | **⌘K** | Opens Whiteboards from another view, or closes the navigator from Whiteboards. |
| Toggle Chat | **⌘⇧J** | Shows or hides the chat sidebar. The current board keeps its draft and conversation while hidden. |
| Tree / Untree | **⌘T** | Groups the selected shapes, or releases the selected members of one tree. |
| Name Version | **⌘⌥N** | Saves a named checkpoint. |
| Version History | **⌘⇧H** | Opens the active board’s versions, or closes the navigator from History. |
| Local graph | **⌘L** | Opens or closes a resizable right pane. It stays empty when there is no tree selection. Click a node in the pane to explore its direct connections. |
| Choose model | **⌘/** | Arrow keys choose a model. Enter advances to thinking level. Enter again saves the pair for Board chat. Escape cancels. |
| Zoom in / out | **⌘+** or **⌘=** / **⌘−** | Zooms the local graph when it has focus. Otherwise zooms the board. Both use 1.25× steps. |
| Copy / Plain Copy | **⌘C** / **⌘⇧C** | Copies the selection as a Whiteboard fragment or as text. |
| Cut / Paste | **⌘X** / **⌘V** | Cuts selected objects or pastes at the canvas cursor. |
| Open Settings | **⌘,** | Opens Settings over all boards, chat and navigation. Close Settings to return to the previous view. |
| Send a chat message | **⌘Return** | Sends your question, the current committed board graph and recent conversation to Codex. Return alone inserts a line break. |

Open **Whiteboard → Settings** or click the gear. Select a shortcut to record a new binding for a workspace, tree, zoom, or canvas clipboard command. Escape cancels recording. Duplicate or reserved shortcuts are identified inline.

The other top-right controls open the switcher and chat. The filename floats at the center of the window; the native traffic lights and transparent drag area sit above the canvas.

### Air navigation and panes

Press **⌃S** to open the last navigator view. Use the two tabs or **⌘K** and **⌘⇧H** to switch views. Search by filename or by version name and date. Whiteboards shows recent files and boards directly inside folders chosen through **File → Add Folder**. Home paths start with `~`. For any other file use **File → Open**.

- Scroll to move along the arc. It coasts and snaps to the nearest result. Reduce Motion disables the animation. Arrow keys select a result immediately. Click a row to select it, click the selected row again or press Return to open it. Escape dismisses Air.
- **Drag a filename or version** in one continuous motion. The menu fades and the proposed half of the destination pane lights up. Drop at the left, right, top or bottom of any visible pane. Escape before release cancels. Repeat on a new pane to nest splits, up to four levels, four across and four down.
- Drag dividers to resize. Focus a divider and use the arrow keys for smaller changes or Shift and an arrow for larger ones. In small windows, scroll to reach panes beyond the visible area. Close a pane with its ×. At least one live board remains in the workspace.
- **Live panes** edit the file. Drag the current board to see it at another zoom. Views of the same board share edits, autosave, undo, history and chat. Each has its own camera and selection. Different files have independent histories. New, Open and Save target the active live pane. When viewing a snapshot, New and Open use the last live pane and Save is disabled.
- **Version panes** keep a read-only snapshot alongside your work. Pan and zoom to compare it. Dropping or closing a version never restores it. Restore Version applies to its original open document and can be undone. If the source is closed, the comparison stays visible without a restore action.
- Pane arrangements last for the current window session. File contents and named history retain their existing persistence. Window layouts never go into the whiteboard JSON.

### Board chat

**⌘⇧J** opens the transcript. Chat works on the whole active board. Ordinary selections do not change its scope. **Branch from here** starts another conversation through that reply. All branches share the same live document. Resolve a pending draft before branching. Closing the chat sidebar preserves the conversation until the last live view of its board closes or the app quits.

### Connect Codex

Chat opens with an empty conversation and composer. A missing connection is shown as **Error: no Codex connection**. Install and sign in to the Codex CLI on this Mac. Open **Settings → Codex connection** to check the connection or choose the executable. Whiteboard can automatically find common CLI installations. It uses the CLI’s own authentication and requires support for `exec --ephemeral`, `--ignore-user-config` and `--output-schema` (tested on 0.175.0).

**Request an edit** to stage a proposal. The draft card beneath your request shows the affected items. Proposed replacements temporarily take the place of their originals. Removed objects are marked for deletion. Continue editing while the agent works. **View draft** locates the proposal. Use the eye icon to compare it with the current board. Send a follow-up to revise the draft.

**Apply to board** checks the latest board and commits the proposal as one undoable edit. Compatible changes you made since sending are preserved. A conflict leaves the proposal available to revise or discard. **Discard** clears it. The undo button in the chat header steps back one board edit.

A named board autosaves after Apply. Staged changes are held in memory. **Stop** cancels a running response. Chat accepts messages up to 8,000 characters and board snapshots up to 192 KiB. A proposal can contain up to 32 operations per turn.

## Appearance

Open **View → Appearance** and choose **System**, **Light**, or **Dark**. System follows macOS and is selected on first launch. A manual choice takes effect on the open canvas and is remembered the next time you start Whiteboard. The preference is local to this app profile and travels separately from your board files.

## Use an external agent

Give the agent the board path and [agent editing guide](docs/AGENT_EDITING.md). Labels are stored by stable ID; arrow endpoints reference those IDs. Start with [the example](examples/two-boxes.whiteboard).

```bash
npm run board:validate -- examples/two-boxes.whiteboard
```

## Verify

```bash
npm run typecheck
npm test
npm run package
npm run test:e2e
```

The desktop suite launches the packaged app with temporary boards and profiles. It exercises live JSON replacements, conflict recovery, and macOS document-open events. The release run and screenshots are in [the acceptance report](docs/ACCEPTANCE.md). The drawing and file contracts are in [the original implementation plan](docs/WHITEBOARD_IMPLEMENTATION_PLAN.md), with [appearance](docs/DARK_MODE_PLAN.md), [window, chat, and switcher](docs/WORKSPACE_PLAN.md), and [Codex edits, Settings, and zoom](docs/CODEX_EDITS_SETTINGS_PLAN.md), [trees and clipboard](docs/TREE_CLIPBOARD_PLAN.md), and [branch spacing, pointer selection and chat](docs/BRANCH_SELECTION_PLAN.md) covered separately.

Shantell Sans is bundled under the [SIL Open Font License](src/renderer/assets/OFL.txt).
