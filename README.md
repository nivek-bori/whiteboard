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

While editing a label, select characters and use **B**, **I**, or **U** in the formatting toolbar. Styles combine within a word or across lines. **⌘B** and **⌘U** also toggle bold and underline. **⌘I** opens a conversation about the selected passage.

New text uses Times New Roman. Flexible labels grow with their text. Right-click a text box to switch between fixed and flexible width. Fixing its width keeps the current size and wraps further typing. Selecting Text or Arrow immediately opens the style picker on the upper-right of the canvas.

## Version history

**⌘Z** and **⌘⇧Z** traverse committed board edits. The local history journal has no edit-count or age cutoff and reopens with a saved board on this Mac. History begins when this version first opens the board. Save As carries existing versions into the new board and then tracks it independently.

**View → Name Version** saves a searchable checkpoint. **View → Version History** opens the left sidebar. The folder and history icons above search switch between whiteboards and versions of the current board. Select an entry to preview it, then use **Restore Version** to make it current. Restore is undoable. Automatic versions are created after 200 committed changes or when 24 hours have elapsed with changes since the last checkpoint.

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
| Switch whiteboard | **⌘K** | Opens the Whiteboards view of the left sidebar with filename search focused. Arrow keys move between results. Return opens and Escape returns. |
| Toggle Chat | **⌘⇧J** | Shows or hides the chat sidebar. The current board keeps its draft and conversation while hidden. |
| Tree / Untree | **⌘T** | Groups the selected shapes, or releases the selected members of one tree. |
| Name Version | **⌘⌥N** | Saves a named checkpoint. |
| Version History | **⌘⇧H** | Opens the searchable version list. |
| Local graph | **⌘L** | Opens or closes a resizable right pane. It stays empty when there is no tree selection. Click a node in the pane to explore its direct connections. |
| Ask About Selection | **⌘I** | Pins the selected objects or highlighted passage in Board chat. |
| Choose model | **⌘/** | Arrow keys choose a model. Enter advances to thinking level. Enter again saves the pair for Board chat. Escape cancels. |
| Zoom in / out | **⌘+** or **⌘=** / **⌘−** | Zooms the local graph when it has focus. Otherwise zooms the board. Both use 1.25× steps. |
| Copy / Plain Copy | **⌘C** / **⌘⇧C** | Copies the selection as a Whiteboard fragment or as text. |
| Cut / Paste | **⌘X** / **⌘V** | Cuts selected objects or pastes at the canvas cursor. |
| Open Settings | **⌘,** | Shows shortcuts, tree layout, and the Codex connection. |
| Send a chat message | **⌘Return** | Sends your question, the current committed board graph and recent conversation to Codex. Return alone inserts a line break. |

Open **Whiteboard → Settings** or click the gear. Select a shortcut to record a new binding for a workspace, tree, zoom, or canvas clipboard command. Escape cancels recording. Duplicate or reserved shortcuts are identified inline.

The other top-right controls open the switcher and chat. The filename floats at the center of the window; the native traffic lights and transparent drag area sit above the canvas.

### Find existing boards

The folder above search lists recent and folder-added whiteboards by filename, with the path underneath. Paths inside your home folder begin with `~`. Search by filename, choose a row with the arrow keys and press Return to open it. Escape closes the sidebar. **File → Add Folder…** lists boards directly inside a chosen folder. **File → Open…** opens a board anywhere. The catalog is local to this app profile.

### Board chat

**⌘⇧J** opens the transcript. **Branch from here** starts another conversation through that reply. Switch branches above the transcript. All branches share the same live board. Resolve a pending draft before branching. Closing the sidebar preserves the conversation until you switch boards or quit.

Use **⌘I** to pin selected boxes, connectors or a highlighted text range to the composer. You can also choose **Selection** from the scope menu for selected objects. Clicking elsewhere leaves the scope pinned. Use **⌘I** again to replace it, or choose **Whole board** to clear it. The model receives the board for context. The app checks proposed changes against the pinned scope both before preview and at Apply.

Deleting a selected box also removes its incident arrows. Deleting a selected connector preserves both boxes. A text range can be removed while its box still contains visible text. Select the box itself to remove the whole label. If an edit invalidates the selection, choose a new scope before sending.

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
