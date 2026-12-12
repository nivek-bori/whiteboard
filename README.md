# Whiteboard

A local macOS canvas for handwritten-style text and center-bound arrows. One UTF-8 JSON file contains the entire board. The app works offline and watches that file for edits from an external agent.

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
- Select text to choose its colour from the swatch grid or its typeface from the four Aa icons. Hover a control to see its name. A selected connector also has a colour control. A style change on a multi-selection is one undo step.
- Drag a label to move it. Selected side handles resize it. Delete removes a label and its incident arrows in one undoable step.
- With the Select pointer, scroll with two fingers to pan. Click and drag from empty space to select any label or arrow the rectangle touches. Shift-drag adds to the selection. Escape cancels. Pinch zooms around the pointer. Click the lower-left percentage for Zoom In, Zoom Out, and Fit.
- **⌘ S** chooses the first save location. Subsequent committed edits autosave. During conflicting edits, **Save My Copy** preserves the local draft separately, and **Use Disk Version** loads the external version.

## Trees and clipboard

**Tree / Untree** — select nodes and press **⌘T**, or use the right-click menu. **A** draws parent → child arrows. Children sit below their parents. Separate branches can share vertical space wherever their labels fit. Shared children appear once and keep all incoming arrows.

**Fewer crossings** is the default on a fresh profile. Existing profiles keep their saved choice. Tree connectors leave a small margin around their labels. **Settings → Tree layout** changes the active canvas and previews. Try **Compact branches** to pack related branches together, **Short connections** to draw linked nodes closer, and **Fewer crossings** to follow shared descendants more easily. The preference applies to this app profile. Changing the setting alone leaves the saved board bytes and undo history intact.

**Move or release** — dragging any member moves the group. Clicking one member selects only that member. Press **⌘T** on a member to release it at its current position. To extend or combine trees, select eligible nodes from the groups and choose Tree. External connectors follow their endpoints. A cycle inside a tree is rejected.

**Clipboard** — Copy preserves selected nodes, connections and complete tree groups in readable Whiteboard JSON. Plain Copy writes text in reading order, with a newline between nodes. Cut removes the selection after a successful Copy. Paste inserts at the right-click position or the last canvas pointer position; the initial fallback is the viewport center. Pasted graphs receive fresh IDs. Partial trees paste as ordinary nodes; copying an arrow includes its endpoint boxes. Plain text pastes as one text box.

The [field study example](examples/field-study.whiteboard) shows four branches and shared descendants; the [smaller example](examples/research-tree.whiteboard) is easier to edit by hand. Tree layout accepts a generic object with stable identity and measured bounds. Text is the current drawable type; arrows participate only as edges.

## Workspace shortcuts

| Action | Shortcut | Behavior |
| --- | --- | --- |
| New whiteboard | **⌘N** | Starts an untitled document. A modified board goes through the usual Save, Discard, or Cancel prompt. |
| Switch whiteboard | **⌘K** | Opens the preview screen with filename search focused. Arrow keys move between results. Return opens and Escape returns. |
| Toggle Chat | **⌘⇧J** | Shows or hides the right sidebar. The sidebar keeps the current conversation when hidden. |
| Tree / Untree | **⌘T** | Groups the selected shapes, or releases the selected members of one tree. |
| Zoom in / out | **⌘+** or **⌘=** / **⌘−** | Changes canvas scale in 1.25× steps around the center of the visible board. |
| Copy / Plain Copy | **⌘C** / **⌘⇧C** | Copies the selection as a Whiteboard fragment or as text. |
| Cut / Paste | **⌘X** / **⌘V** | Cuts selected objects or pastes at the canvas cursor. |
| Open Settings | **⌘,** | Shows shortcuts, tree layout, and the Codex connection. |
| Send a chat message | **⌘Return** | Sends your question, the current committed board graph and recent conversation to Codex. Return alone inserts a line break. |

Open **Whiteboard → Settings** or click the gear. Select a shortcut to record a new binding for a workspace, tree, zoom, or canvas clipboard command. Escape cancels recording. Duplicate or reserved shortcuts are identified inline.

The other top-right controls open the switcher and sidebar. The filename floats at the center of the window; the native traffic lights and transparent drag area sit above the canvas.

### Find existing boards

Recently opened or saved files appear automatically, and missing files drop out of the catalog. Type from the results grid to search by filename. Escape returns to the canvas. **File → Add Folder…** includes `.whiteboard` files directly inside a chosen folder. **File → Open…** opens a board anywhere. The catalog is local to this app profile. Larger diagrams receive simplified previews; files over 2 MiB remain openable and display a size notice.

### Connect Codex

Chat opens with an empty conversation and composer. A missing connection is shown as **Error: no Codex connection**. Install and sign in to the Codex CLI on this Mac. Open **Settings → Codex connection** to check the connection or choose the executable. Whiteboard can automatically find common CLI installations. It uses the CLI’s own authentication and requires support for `exec --ephemeral`, `--ignore-user-config` and `--output-schema` (tested on 0.175.0).

**Ask a question** to get a text answer. **Request an edit** to change the open board. For example: “Add a box called Follow-up below Evidence and draw an arrow from Evidence to Follow-up.” Whiteboard validates the entire set of box and arrow operations, applies it as one edit, and autosaves a named board. Focus the canvas and press **⌘Z** to undo or **⌘⇧Z** to redo the entire request. Unsaved boards use the regular first Save dialog.

On Send, the app supplies the current committed graph and recent conversation to the CLI. Closing the sidebar retains the conversation. Opening another board or quitting clears it. Stop cancels a pending response. Changes to the same board while an edit is in flight can make the reply stale. Send the request again against the new board after finishing the current action or resolving any file conflict.

The sidebar accepts messages up to 8,000 characters and board snapshots up to 192 KiB. One edit batch can contain up to 32 ordered operations. Canvas editing and file switching work offline.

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
