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
- Drag a label to move it. Selected side handles resize it. Delete removes a label and its incident arrows in one undoable step.
- Two-finger scroll pans. Pinch zooms around the pointer. The lower-left zoom control includes Fit and 100%.
- **⌘ S** chooses the first save location. Subsequent committed edits autosave. During conflicting edits, **Save My Copy** preserves the local draft separately, and **Use Disk Version** loads the external version.

## Workspace shortcuts

| Action | Shortcut | Behavior |
| --- | --- | --- |
| New whiteboard | **⌘N** | Starts an untitled document. A modified board goes through the usual Save, Discard, or Cancel prompt. |
| Switch whiteboard | **⌘K** | Opens the preview screen with filename search focused. Arrow keys move between results. Return opens and Escape returns. |
| Toggle Codex | **⌘⇧J** | Shows or hides the right sidebar. Click the current chord next to **Sidebar shortcut** to record a replacement. Reset restores the default. |
| Send a chat message | **⌘Return** | Sends your question, the current committed board graph and recent conversation to Codex. Return alone inserts a line break. |

The top-right controls also open the switcher and sidebar. The filename floats at the center of the window; the native traffic lights and transparent drag area sit above the canvas.

### Find existing boards

Recently opened or saved files appear automatically. **Add Folder…** includes `.whiteboard` files directly inside a chosen folder. **Open File…** opens a board anywhere. The catalog is local to this app profile. Larger diagrams receive simplified previews; files over 2 MiB remain openable and display a size notice.

### Connect Codex

Install and sign in to the Codex CLI on this Mac. Whiteboard checks known executable locations when you open the sidebar. If needed, click **Choose Codex…** and select your executable. Connection status is separate from sending a message. This release supports CLI versions with `exec --ephemeral` and `--ignore-user-config` (tested on 0.175.0).

Chat is conversational. The app supplies the board snapshot and recent turns to an ephemeral, read-only Codex invocation. The CLI handles its own authentication and may load its own global instructions. Closing the sidebar keeps the thread for the open document; opening another board or quitting clears it. Stop cancels an in-flight reply. The sidebar accepts messages of up to 8,000 characters and board snapshots up to 192 KiB. Canvas editing and file switching work offline.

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

The desktop suite launches the packaged app with temporary boards and profiles. It exercises live JSON replacements, conflict recovery, and macOS document-open events. The release run and screenshots are in [the acceptance report](docs/ACCEPTANCE.md). The drawing and file contracts are in [the original implementation plan](docs/WHITEBOARD_IMPLEMENTATION_PLAN.md), with [appearance](docs/DARK_MODE_PLAN.md) and [window, chat, and switcher](docs/WORKSPACE_PLAN.md) covered separately.

Shantell Sans is bundled under the [SIL Open Font License](src/renderer/assets/OFL.txt).
