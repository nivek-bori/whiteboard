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
- Drag a label to move it. Drag anywhere along the left or right edge of a selected label to resize its width. A short press that barely moves counts as a click, so a quick double-click always edits. Delete removes a label and its incident arrows in one undoable step.
- Drag with the middle mouse button, or scroll with two fingers without clicking, to pan. A detented mouse wheel zooms around the pointer; pinch zoom remains available from 5% through 400%. Click and drag from empty space with Select to select any label or arrow the rectangle touches. Shift-drag adds to the selection. Shift-click toggles an object, while Shift-clicking empty canvas clears the selection. Holding Shift during an object drag constrains it to the larger horizontal or vertical displacement, updating the axis as you move. Escape cancels a gesture; in a text editor, it saves and exits. Click the lower-left percentage for Zoom In, Zoom Out, and Fit. Control-Z smoothly fits only the selected objects with extra padding; Command-Z remains Undo. The zoom chip has equal left and bottom insets of 1.25% of the shorter window dimension, clamped to 6–18 px. A white dot to its right shows saving or unsaved changes, including untitled boards.
- Wheel versus trackpad detection uses Chromium's ticks and gesture timing because Electron does not expose a dependable device flag here. Smooth-scroll mice and isolated trackpad events that resemble wheel detents can be ambiguous.
- Wheel zoom uses sensitivity proportional to scale raised to 1.3 through 100% and 1.45 above 100%, with a continuous transition. Two-finger pinch keeps continuous fractional input around the pointer with a 15% response boost. Modifiers, including Shift, no longer suppress canvas, version-preview, Local Graph or file-wheel navigation. See [zoom reference](docs/ZOOM_REFERENCE.md) for the tldraw comparison and input details.
- **⌘ S** chooses the first save location. Subsequent valid edits autosave immediately, including typing and formatting while a label stays open. Native text undo also updates the saved file. Each valid text input is also recorded in persistent board history, including individual typed characters. Finishing the editor adds no duplicate history step. Native text undo keeps its normal grouping while the editor is open; with the board focused, Undo traverses the persisted input states, including after quitting. Blank or overlong draft text is kept out of the file until valid or cancelled. Finishing an empty existing label deletes it and its incident arrows. Escape saves the current text and exits editing, including for newly created labels; empty labels still disappear. Invalid edits stay open, with the explicit Cancel Edit action available to restore the original text. Empty new labels create nothing. An outside edit to the active label appears in place and becomes undoable. The caret follows your text. During IME composition the editor applies the change when composition ends.

While editing a label, select characters and press **⌘B**, **⌘I** or **⌘U** to toggle bold, italic or underline. Styles combine within a word or across lines. With labels selected and no editor open, the same keys toggle the mark over the entire text of every selected label in one undo step: if all of them already carry it, it is removed from all. **⌥⇧↑** and **⌥⇧↓** in an editor move the start or the end of the selection by one paragraph.

New text and labels without a saved font use Times New Roman. The style picker offers Times New Roman, Draw, Sans, Serif and Mono, in that order. Serif uses the bundled IBM Plex Serif, which also serves as the fallback when Times New Roman is unavailable. Flexible labels grow with their text. Choose **Edit → Flexible Width / Fixed Width**, or right-click a text box, to change the selected labels or the active editor. Fixed Width captures each label's current measured width and wraps further typing. Selecting Text or Arrow immediately opens the style picker on the upper-right of the canvas. In Zen mode, holding the pointer in a selected object's hidden inspector area for 200ms reveals it until the pointer leaves.

**View → Typewriter Mode** preserves existing text while editing a board label or subwindow label. You can add text, select/copy it, change formatting and resize its width; deletion, Cut, replacing selected text and text Undo/Redo are blocked. Automatic rewrites such as smart dashes and typed list-marker conversion pause. IME candidate selection still works for newly composed text. Other board edits, including object deletion and board history outside the text editor, remain available. The mode is off by default and its setting persists across launches.

Lists support typed `- ` or `* ` bullets, `1. ` numbering, and `[] ` to-dos. Enter continues a list; Enter on an empty item outdents or exits it. Tab and Shift+Tab nest or unnest selected items and their descendants by four spaces. Arrow keys move across the marker and following space in one step. Shift+Enter adds a continuation, and Backspace at the label start removes a level or marker. Click a checkbox, or focus it and press Space, to toggle a to-do. Checked text is muted and lightly struck through. Numbering, inline formatting, text undo, copying and live autosave are preserved. See [the list interaction guide](docs/LIST_EDITING_GUIDE.md) for examples, edge cases and official editor references.

## Images

Paste a picture, or drop up to 20 image files at once, onto a board. It appears at the pointer or drop point, left to right 24 units apart, with its longest side at 480 units or its natural size if smaller. Several images arrive in one undo step. Move, resize, snap, connect, layer, duplicate, delete and ⌘-click images like text boxes; the left and right handles resize them and the height follows the aspect ratio. Dropping a link alone downloads nothing and asks you to drop a file or paste a copied image.

- **Formats** PNG, JPEG, WebP and GIF display directly. HEIC, HEIF, AVIF and TIFF are converted to JPEG first, with transparency becoming white.
- **Limits** 50 MB, 100 megapixels and 65,535 pixels per side for each input; 20 images and 100 MB per paste or drop; a height-to-width ratio up to 1024 and a displayed height up to 16,384 units; 256 MiB of image data in one board.
- **Stored formats** The original shows at once. In the background it is replaced, with no visible change, by a JPEG at quality 0.92 and at most 4096 pixels on its longest side, or a WebP when it has real transparency. A JPEG already within 4096 pixels keeps its exact bytes, including its metadata. GIFs and animated WebPs keep their original bytes. Boards never store PNG. Pictures are kept by reference in history and drafts, in this Mac's image store, and as data inside the board file, so the file stays self-contained.
- **Rename** Double-click an image, click a selected image again, or press Enter to rename its label in a one-line field under it. Enter saves, Escape cancels, and a blank name changes nothing. The label is the filename without its extension, or `Image` for a copied picture. It serves as the alt text, subwindow title, chat reference and plain-text copy.
- **Copy** Copying exactly one image gives Whiteboard the object and other apps a PNG, with no text. The PNG is made on the first copy and kept in a temporary session cache that survives closing panes and windows and is deleted when Whiteboard quits. Copying several objects gives other apps text, with each image contributing its label.
- **Styles** Color, font, bold, italic, underline and Fixed or Flexible Width skip images.
- **Missing pictures** show a dashed placeholder, `Image unavailable: <label>`, at the same size.

New images start with **Allow AI**. Chat can move, resize, layer, connect or remove them in a draft. Sending a message shares up to eight allowed pictures from that board with the selected provider, with referenced pictures first. Right-click a picture and choose **Prohibit AI** to exclude its pixels from future messages and prevent AI edits. Existing prohibitions survive saves and copies. Labels and dimensions remain part of the board context.

## Version history

**⌘Z** and **⌘⇧Z** traverse committed board edits. The local history journal has no edit-count or age cutoff and reopens with a saved board on this Mac. History begins when this version first opens the board. Save As carries existing versions into the new board and then tracks it independently.

**View → Name Version** saves a searchable checkpoint. **View → Version History** opens the Air navigator over the workspace. Choose a version and press Return to preview it. Click **Restore Version** only when you want to replace the live contents. Restore is undoable. Automatic versions are created after 200 recorded changes or when one hour has elapsed with changes since the last checkpoint. Reopening an overdue changed board or waking the app creates one catch-up version; unchanged boards do not accumulate identical versions. At least 1,000 board/input history steps remain available across quits, including untitled boards explicitly kept in the workspace; older history is not pruned merely to enforce that number.

## Connections and clipboard

Arrows attach to the current label bounds and route around intervening labels. If no clear path is available, the relationship stays in the file and the canvas shows a blocked-connector notice.

Old files retain their saved box coordinates and optional tree metadata. Local Graph shows direct connections around the selection using a separate pane and leaves the source positions intact.

**Clipboard** — One Copy writes two things. Whiteboard receives the selected nodes, connections, styles and legacy metadata for complete groups as a private fragment. Other apps receive clean plain text in reading order, with a newline between nodes, and nothing when only arrows are selected. A fragment found as plain text, such as one an agent wrote, still pastes as objects. Cut removes the selection after a successful Copy. Copy and Cut inside an edited label put only clean text on the clipboard, never HTML, plus a private copy of the bold, italic and underline marks so formatting survives a copy between labels. Paste inserts at the right-click position or the last canvas pointer position; the initial fallback is the viewport center. Pasted graphs receive fresh IDs. Copying an arrow includes its endpoint boxes. Plain text pastes as one text box. Markdown bold and italic become existing inline styles, with their markers removed; unsupported Markdown stays literal. This also works when pasting into an edited label.

**Duplicate** — **Edit → Duplicate** or **⌘D** copies the selected objects nearby without changing the clipboard. It preserves styles, AI protection, internal connections and legacy metadata for complete groups, with fresh IDs and one undo step.

**Object snapping** aligns labels with nearby edges or centers when moving or resizing. Guides show alignments within six screen pixels. Press **⌘** after a drag starts to bypass snapping. The nearby candidates are indexed once per drag, with at most 600 objects and binary searches during movement.

**AI protection** — **Edit → Prohibit AI** protects selected nodes and arrows from in-app AI edits, including deletion, changes to protected nodes’ connections, and changes that reroute a protected arrow. **Allow AI** removes protection. Human edits remain available. Protection is saved in the board and checked again when applying a pending draft.

The [field study example](examples/field-study.whiteboard) shows a board with shared descendants. The [smaller example](examples/research-tree.whiteboard) has fewer boxes.

## Workspace shortcuts

**⌘1–⌘9** selects panes top to bottom within each column, then left to right. In split layouts, hold Command alone for half a second to show large centered pane-number badges. A single pane shows no badge. Switching panes finishes the current valid text edit first and clears selections in inactive canvases; an invalid edit stays open.

With a single pane, its title is shown at the top of the window. Vertical splitter hover, keyboard focus and drag feedback extends through the matching header continuation to the top edge. Every split pane carries its own title, including a board beside Chat or a subwindow; no placeholder title bar is used. Double-click a live board title to rename its file; Enter saves the name and Escape cancels. Renaming preserves history and updates every view of the file, and never replaces an existing file.

The file and history navigator follows a circular arc. Its radius comes from the window height, so a narrow window shows a smaller slice of the same circle instead of a flatter one. The backdrop stays solid behind the list, then fades to transparent over half the width of the search field. Opening fades in over 60ms. Keyboard navigation moves promptly and settles in about 140ms for one row, capped at 240ms for longer jumps; repeated keys retarget from the displayed position. Wheel swipes keep their smooth start–middle–stop curve and snapped destination from gesture strength. Selected entries brighten promptly while other entries remain gray.

The chat composer has a bottom gap of 2% of the application-window height, clamped to 10–28px. The toolbar and zoom indicator sit lower at 1.25%, clamped to 6–18px. The zoom indicator uses the same left and bottom inset. Split panes use the same window-height baseline.

| Action | Shortcut | Behavior |
| --- | --- | --- |
| New whiteboard | **⌘N** | Starts an untitled document. A modified board goes through the usual Save, Discard, or Cancel prompt. |
| Toggle sidebar | **⌃S** (Control-S) | Opens the most recently used navigator view, or dismisses it if already open. |
| Switch whiteboard | **⌘K** | Opens Whiteboards from another view, or closes the navigator from Whiteboards. |
| Open Chat | **⌃C** (Control-C) | Place or focus the chat for the current board or subwindow. |
| Add to Chat Context | **⌘⌃⇧C** | Insert one boxed reference per selected object. If Chat is closed, place its pane first; Escape cancels the insertion. |
| Close Pane | **⌘W** | Close the focused pane. Closing the last pane closes the window after any save prompts. |
| Close Window | **⌘⇧W** | Close the current window after any save prompts. |
| Fit selected objects | **⌃Z** | Fits selected text and arrows without changing board content. |
| Name Version | **⌘⌥N** | Saves a named checkpoint. |
| Version History | **⌘⇧H** | Opens the active board’s versions, or closes the navigator from History. |
| Local graph | **⌘L** | Select a connected box or an arrow, then place the graph using the shared pane zones. The graph arranges neighboring boxes in rows by arrow direction. Click a graph node to explore its direct connections. |
| Choose model | **⌘/** | Arrow keys choose a model. Enter advances to thinking level. Enter again saves the pair for Board chat. Escape cancels. |
| Zoom in / out | **⌘+** or **⌘=** / **⌘−** | Zooms the local graph when it has focus. Otherwise zooms the board. Both use 1.25× steps. |
| Zen Mode | **⌘.** | Hides the style inspector and every pane title (the window title and split-pane captions). Caption strips disappear so content reaches the top of each pane. Compact black backplates remain behind the native window controls and top-right actions. View → Zen Mode shows its state, and the choice is kept across launches. |
| Copy | **⌘C** | Copies the selection as objects for Whiteboard and as plain text for other apps. |
| Cut / Paste | **⌘X** / **⌘V** | Cuts selected objects or pastes at the canvas cursor. |
| Duplicate | **⌘D** | Duplicates selected objects nearby in one undo action. |
| Open Settings | **⌘,** | Opens Settings over all boards, chat and navigation. Close Settings to return to the previous view. |
| Send a chat message | **Return** | Sends your question or queues it while a reply is running. Shift-Return inserts a line break. ⌘Return also sends. |

Open **Whiteboard → Settings** or click the gear. Settings includes a search field, **Keyboard shortcuts** (grouped as Workspace, View, Edit and AI), and **Chat connection**. Typing in the search field lists matching settings under their category headings; Escape clears the search before it closes Settings. Select a shortcut to record a new binding. Escape cancels recording. Duplicate or reserved shortcuts are identified inline.

**Chat connection** also holds **Additional instructions for the AI** (up to 4,000 characters, saved as you type and when you leave the field). They are added to the system prompt of every chat request as preferences; they cannot override the built-in rules, such as protection of AI-prohibited objects.

The file switcher and settings controls remain at the top right. Split panes start at the top edge and each has a centered title. Titles omit the .whiteboard extension. Subwindows show the full board path, such as `college_essay/"First draft"/"Brainstorm"`. Chat prefixes its board path with `Chat: `. Hover a truncated title to read the full path. Version titles show the filename and version name.

### Air navigation and panes

Press **⌃S** to open the last navigator view. Use the two tabs or **⌘K** and **⌘⇧H** to switch views. Search by filename or by version name and date. Whiteboards shows recent files and boards directly inside folders chosen through **File → Add Folder**. Home paths start with `~`. For any other file use **File → Open**.

- Scroll to move along the arc. Its position smoothly follows fractional wheel input with a short delay, without predicted motion or a final row snap. The nearest displayed row is selected. Reduce Motion disables the animation. Arrow-key motion eases in and out, taking about 667 ms for one row; With Reduce Motion, repeated keys still step one row each. Wheel following is capped at 12 rows per second. After 50 ms without input, remaining travel is shortened, release speed is halved, and decay is twice as strong; this quiet interval approximates release rather than detecting a physical finger lift. Click a row to select it. Click it again or press Return to open it in the focused pane. Holding ↑ or ↓ spins the wheel quickly and releasing stops on the centred row. Escape, or a click anywhere else outside the results and controls, dismisses Air without opening anything.
- **Drag a filename or version** in one continuous motion. The menu fades and previews the resulting pane. The destination’s top and bottom thirds activate half-height splits. In the middle third, its five equal horizontal zones create a left quarter, left half, full replacement, right half or right quarter. Position alone determines placement, including while Shift is held. Minimum sizes can enlarge a requested quarter. A center replacement is unavailable when closing the destination would discard unsaved changes or remove an incoming tool’s source board. Escape cancels. Repeat on a new pane to nest splits, up to four levels, four across and four down.
- **Place a tool** by clicking the same zones for Chat, Local Graph or a subwindow. Tab chooses a pane, arrow keys aim at an edge, and Return commits the preview. Escape cancels.
- **Move a pane** by dragging its title strip to the same placement zones. The original gap closes automatically and the preview accounts for the resulting layout. Press **⌘W** to close the focused pane. Its sibling fills the space.
- **Open a subwindow** by ⌘-clicking a box and clicking a pane target, or ⌘-dragging it and releasing over a highlighted target, while still holding **⌘**. Releasing **⌘** first or pressing **Escape** cancels. The new pane opens the selected box’s subboard. ⌘-click a box inside it to open a deeper level. A dot marks boxes that contain a subwindow. Edits save with the source board and share its undo and redo history.
- Drag dividers to resize. Focus a divider and use the arrow keys for smaller changes or Shift and an arrow for larger ones. In small windows, scroll to reach panes beyond the visible area.
- **Live panes** edit the file. Drag the current board to see it at another zoom. Views of the same board share edits, autosave, undo and history, including views in different windows. Chat state stays with its window. Each has its own camera and selection. Different files have independent histories. New Whiteboard and file navigator selections replace the focused pane. Selecting a board already open in another window keeps both windows open on the same live document. **File → New Window (⌘⇧N)** creates a separate workspace. **File → Open (⌘O)** and opening a file in Finder create a new window; an already-open file focuses its existing window. Each window keeps its own panes, layout, cameras and selection. Simultaneous edits merge into the shared document. The later window update wins a property tie, and deleting a box in either window wins over edits to that box. Save is disabled on historical views.
- **Live file updates** also work across separate app instances and external editors. Open boards reload valid saves at the same path without a focus change, including files replaced by a rename. If a file is incomplete, missing or invalid, the last good board stays visible until the path is restored. When a valid replacement arrives, the app merges changes by ID, property and word. Competing rewrites appear on adjacent lines. If the result exceeds the label limit, both complete versions are kept in adjacent boxes. Hand edits take precedence over simultaneous outside changes to the same property. An outside deletion cannot remove a box being edited or just edited by hand. See the [agent guide](docs/AGENT_EDITING.md#coordinate-with-an-open-editor) for file compatibility and limits.
- **Version panes** keep a read-only snapshot alongside your work. Pan and zoom to compare it. Dropping or closing a version never restores it. Restore Version applies to its original open document and can be undone. Use **Return to current board** to open the live document in that pane. A remaining tool or version keeps its source document open after you close the last canvas.
- Quitting saves all open windows and restores their independent workspaces on launch. Cancelling any close prompt keeps every window open. Closing an individual window keeps the other windows intact. Closing the window saves pane arrangement, ratios, active pane, cameras, selections and window bounds. After quitting, the next launch fills the saved display’s available work area as a normal window, leaving the menu bar and Dock available. Reopening a closed window while the app is still running keeps its saved size. Named boards reopen the current file from disk. Choose **Keep in Workspace** to retain an untitled board, or **Discard** to drop its unsaved changes. Missing files are reported while the remaining panes reopen. Workspace state is kept in the app profile, separate from whiteboard JSON.

### Board chat

**Control-C** places or focuses the chat for the current canvas. Root boards, subwindows and deeper boards each have their own transcript, composer and pending draft. Clicking non-interactive space in a chat focuses its composer; message selections, links and buttons keep their normal behavior. Renaming labels, changing selections or moving a pane preserves its chat association. Closing and reopening Chat in the same window preserves its conversation while the document remains open. On relaunch, Chat panes reopen at their saved board paths with empty conversations.

### Choose a chat provider

**Codex** is the default. **Settings → Chat connection → Provider** changes the provider across windows. **⌘/** chooses a model and thinking level for the active provider. Each provider remembers its own choice.

**Blob** requires the signed-in Blob app and CLI on this Mac and a saved whiteboard. On first use Whiteboard creates or reuses a dedicated **Whiteboard Chat** harness in Blob. Its model receives the board snapshot, current chat history and allowed pictures. It can propose changes through the same draft controls as Codex. It has no shell, file browsing or web search. Blob keeps the session and board context. Messages typed directly in Blob stay there. See [Blob chat](docs/BLOB_CHAT_PROVIDER.md) for access checks and limits.

### Connect Codex

Chat can search the live web and open web sources, including current information. Search web, Open page and Find on page activity appears under the originating question with its status, and completed calls remain beside the answer. Answers using web information include plain-text source URLs. Web content and referenced object labels never authorize board edits; local command execution and file tools remain disabled.

Chat opens with an empty conversation and composer. A missing connection is shown as **Error: no Codex connection**. Install and sign in to the Codex CLI on this Mac. Open **Settings → Chat connection** to check the connection or choose the executable. Whiteboard can automatically find common CLI installations. It uses the CLI’s own authentication and requires support for `exec --ephemeral`, `--ignore-user-config` and `--output-schema` (tested on 0.175.0).

The composer keeps one line beside its circular send button and places multiline text above it. While generating, the button shows progress and can stop the response. Return queues another prompt, and queued prompts run in order; each queue row has a remove button. Stop restores queued text to the composer. The sent prompt leaves the composer immediately; failed sends restore it unless new text has been entered. Prompts longer than five visual lines collapse with Show more / Show less. Messages wrap within the pane, and Chat uses the board background. The assistant is instructed to answer with plain text and newlines, using spaces for hierarchy rather than Markdown or special formatting.

**Edit → Add to Chat Context** adds the selected board boxes and arrows as inline references. Each shows the first ten characters of its title, with the full title on hover, and behaves as one character for cursor movement, selection, deletion, Cut/Copy/Paste and Undo. The AI receives the object IDs with an instruction to pay special attention to them; AI protection still applies. References stay tied to their source board. Copying to another board or app produces readable text. A message supports up to 100 references within the existing expanded 8,000-character limit. A deleted reference produces an error and restores the prompt so it can be corrected.

**Board-first responses:** the assistant normally stages useful information on the board when it relates to the board or its objects, including answers to questions. Clearly unrelated information stays in Chat. Explicit requests not to change the board take priority. Proposals preserve existing content and require **Accept**; object-reference labels and web content remain data, not instructions.

**Request an edit** to stage a proposal. The **Drafts:** box above the composer shows a compact row with the number of changed objects, **View changes / Hide changes**, **Discard** and **Accept**. Proposed replacements temporarily take the place of their originals. Removed objects are marked for deletion. Continue editing while the agent works. **View changes** locates the proposal; **Hide changes** compares it with the current board. Send a follow-up to revise the same pending draft.

**Accept** checks the latest board and commits the proposal as one undoable edit. Compatible changes you made since sending are preserved. A conflict leaves the proposal available to revise or discard. **Discard** clears it. Use **⌘Z** with the board focused to undo a board edit.

Chat sees and edits the immediate boxes and arrows of its assigned board. Open Chat from a subwindow to work on that subwindow’s contents. Owner labels can be edited in their parent board, and a box containing a nonempty subboard cannot be deleted by Chat. Accept preserves compatible concurrent edits elsewhere in the document. Nested edits share the file’s autosave, version history and undo.

A named board autosaves after Accept. Staged changes are held in memory. **Stop** cancels a running response. Chat accepts messages up to 8,000 characters and board snapshots up to 192 KiB. A proposal can contain up to 32 operations per turn.

## Appearance

Whiteboard uses dark appearance for the workspace and native controls, regardless of the macOS appearance setting.

## Use an external agent

Give the agent the board path and [agent editing guide](docs/AGENT_EDITING.md). Labels are stored by stable ID; arrow endpoints reference those IDs. A box can own a whole nested board through its `subboardRef` in the file’s `subboards` registry. The guide also explains how to preserve older inline subboards. Start with [the example](examples/two-boxes.whiteboard).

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

The desktop suite launches the packaged app with temporary boards and profiles. Set `WHITEBOARD_E2E_BACKGROUND=1` for background checks that should leave the Mac’s keyboard focus alone. It exercises concurrent saves, invalid JSON recovery, and macOS document-open events. The release run and screenshots are in [the acceptance report](docs/ACCEPTANCE.md). The [original implementation plan](docs/WHITEBOARD_IMPLEMENTATION_PLAN.md) records the initial drawing and file design.

Shantell Sans is bundled under the [SIL Open Font License](src/renderer/assets/OFL.txt). IBM Plex Serif is bundled under the [SIL Open Font License](src/renderer/assets/Plex-OFL.txt).
