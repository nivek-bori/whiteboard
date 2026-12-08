# Whiteboard v1 — desktop implementation plan

**Build target.** A person opens a local board on their Mac, types two labels directly onto the canvas, presses `A`, and drags from either label to the other. The arrow aims through both centers and stops at their borders. An external agent can rename, move, add, delete, and connect the same objects by editing one UTF-8 JSON file. The open app reflects a valid edit and the saved board reopens offline.

## 1. Product contract

| Owner decision | Required behavior |
| --- | --- |
| Standalone desktop app | Launch a packaged application and open a document from disk. |
| Local files edited by external AI | The local document is authoritative. Any text editor or script can read and write it. The app needs no service, account, or API key. |
| A box is text, with the tldraw look | Show text on the canvas. The box is its rectangular layout and hit area. Its boundary appears when selected or targeted. |
| `A` switches to arrow mode | A single press arms the tool. Press inside a source box, drag, and release anywhere inside the destination box. |
| Center aim, border termination | Store the relationship using IDs. Derive the visible tail and tip from the center line and the two current text rectangles. |

**Implementation defaults chosen for this handoff.** Ship macOS first, with a local `.app` build for the host architecture. Use a single window, one open document, plain multiline text, a light canvas, sticky Arrow mode, and autosave after the first explicit save. `V` or `Esc` returns to Select. A new document format with the `.whiteboard` extension lets Finder recognize board files and lets agents edit ordinary JSON.

**Scope boundary.** V1 tools are Select, Hand, Arrow, and Text. File operations, undo/redo, viewport navigation, and file-change recovery are part of v1. Freehand ink, rich text, styling panels, arrow labels, groups, cloud collaboration, in-app AI, `.tldr` import/export, and public distribution are outside this build.

## 2. Visual specification grounded in tldraw

The live desktop editor places the tool tray at bottom center, zoom at bottom left, and a white glyph on blue for the active tool. Its tooltips identify `V`, `H`, `A`, and `T`. The pinned v5.7.0 source supplies reproducible reference values. Use these measurements for this app and implement its four-tool surface independently. [Live editor](https://www.tldraw.com/) · [Versioned source](https://github.com/tldraw/tldraw/releases/tag/v5.7.0)

| Element | Ship in v1 | Evidence |
| --- | --- | --- |
| Canvas | Full-window `#f9fafb`, grid off. Unselected text and connectors use `#1d1d1d`. | [Theme](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/editor/src/lib/editor/managers/ThemeManager/defaultThemes.ts) · [Grid default](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tlschema/src/records/TLInstance.ts) |
| Text | Regular handwritten face, 24 world px, line height 1.35, left aligned, transparent background, zero border and padding. Click-created labels hug the text. Bundle upstream **Shantell Sans** and its OFL locally. Use weight 400, `INFM` 100, `BNCE` 0, `SPAC` 0 as this app’s selected instance. | [Text defaults and geometry](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/shapes/text/TextShapeUtil.tsx) · [Type metrics](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/shapes/shared/default-shape-constants.ts) · [Upstream font and license](https://github.com/google/fonts/tree/main/ofl/shantellsans) |
| Selection and target | 1.5 screen-px outline in `#3182ed`. A selected text box has side resize handles. In Arrow mode the source has a blue outline and a valid destination has a blue outline plus translucent blue fill. Overlays never change measured bounds. | [Selection rendering](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/overlays/SelectionForegroundOverlayUtil.ts) |
| Arrow | Straight, ink-colored 3.5 world-px shaft, rounded joins, one open 60° chevron at the destination. A straight stroke keeps the center intersection reproducible. | [Arrow defaults](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/shapes/arrow/ArrowShapeUtil.tsx) · [Head geometry](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/shapes/arrow/arrowheads.ts) |
| Controls | Bottom-center tray, `#fcfcfc`, 11px corner radius, soft shadow. Four 40px square icon buttons ordered Select, Hand, Arrow, Text. Use local original or permissively licensed icons, system UI type, a visible focus ring, accessible names, tooltips with shortcuts, and `aria-pressed` on the active tool. Bottom-left zoom control shows percentage and opens Fit/100% actions. | [Toolbar CSS](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/ui.css) · [Live editor](https://www.tldraw.com/) |

**Visual acceptance.** At 100%, the resting board shows ink on a light open surface with no permanent card rectangles. Selecting one label reveals its exact layout boundary. Entering Arrow mode changes the active tray button. Targeting a label reveals precisely where the preview ends. Keep file state in the title bar or a small status area. Show explanatory text when an operation needs attention.

## 3. App structure

**Stack.** Electron + TypeScript, React, HTML for text, and SVG for arrows. Start from Electron Forge’s TypeScript + webpack template, enable TSX, bundle all assets, pin the working dependency set and commit `package-lock.json`. Use strict TypeScript, Ajv’s draft-2020 validator, a strict token-aware JSON parser for duplicate keys, Vitest for pure and filesystem tests, and Playwright’s Electron driver for integration tests. The app requires no tldraw SDK. [Forge template](https://www.electronforge.io/templates/typescript-+-webpack-template) · [Electron integration testing](https://www.electronjs.org/docs/latest/tutorial/automated-testing)

| Module | Responsibility |
| --- | --- |
| `src/shared/board.ts`, `schema/whiteboard-v1.schema.json` | Types, schema validation, graph invariants, parse/serialize, actionable errors. Used by main process, renderer and validator CLI. |
| `src/shared/commands.ts`, `geometry.ts` | Pure add/edit/move/resize/connect/delete transactions, camera transforms, hit math and center-line clipping. No filesystem or DOM dependencies. |
| `src/main/index.ts`, `board-file.ts`, `src/preload.ts` | Native menus/dialogs, window lifecycle and Finder open, document session, serialized disk I/O, file watching and typed IPC. |
| `src/renderer/editor/` | Own the interactive document, draft, undo stack, selected entity, tool, camera, bounds cache and pointer state. Submit immutable committed snapshots to the file session. |
| `src/renderer/components/` | Canvas viewport, SVG connector layer, HTML text layer, text editor, screen-space overlay, tool tray, zoom and file-error/conflict UI. |
| `scripts/validate-board.ts`, `examples/`, `tests/`, `docs/AGENT_EDITING.md` | Run the same validator externally, supply valid/invalid fixtures, test both editing paths and document the file protocol. |

**Process boundary.** Enable sandboxing and context isolation, keep Node integration disabled in the renderer, and serve only packaged renderer content in production. The preload exposes board-level operations for New/Open/Save/Save As, save results and disk-change notifications. Main holds the path selected by the user. Include a session token and generation on async operations. Ignore responses for a closed or superseded document. Keep exactly one serialized I/O queue per open document. [Electron context isolation](https://www.electronjs.org/docs/latest/tutorial/context-isolation)

## 4. Board file and agent editing

A minimal **valid connected board**, `examples/two-boxes.whiteboard`:

```json
{
  "schemaVersion": 1,
  "boxes": {
    "claim": { "x": 80, "y": 100, "text": "What changed?" },
    "evidence": { "x": 420, "y": 220, "text": "Two observations" }
  },
  "arrows": {
    "supports": { "from": "evidence", "to": "claim" }
  }
}
```

### Normative v1 schema

| Field | Type and semantics |
| --- | --- |
| Root | Object. Require exactly `schemaVersion`, `boxes`, `arrows`. Version is the integer `1`. Empty maps make a valid empty board. |
| `boxes`, `arrows` | Objects keyed by stable ASCII IDs matching `^[A-Za-z][A-Za-z0-9_-]{0,63}$`. IDs are unique across the board. UI-created IDs are `b_` or `a_` plus a UUID. Agent-authored IDs may be short and descriptive. Treat keys as opaque strings using `Map` or null-prototype dictionaries. |
| Box | Require finite numeric `x`, `y` in [−1,000,000, 1,000,000] and string `text` of at most 32,768 Unicode code points with at least one non-whitespace character. Coordinates locate the top-left of its layout bounds, in world units. Preserve original text, including internal newlines and leading/trailing spaces. |
| `box.width` | Optional finite number in [16, 16,384] world px. Omitted → auto-width to the widest explicit line. Present → fixed wrapping width and auto-height. Height is always measured. |
| `box.z` | Optional nonnegative safe integer, default 0. Paint boxes in ascending `(z, ASCII ID)` order. Highest painted box wins hits. New UI boxes get the next layer above the existing maximum, capped at the maximum safe integer. |
| Arrow | Require exactly `from` and `to`, both existing box IDs. Direction is `from → to`. Both ends must differ. Permit one arrow per ordered pair. An opposite-direction arrow is distinct. |
| Transient state | Camera, selection, active tool, text draft, history, derived bounds and arrow coordinates live outside the document. Renaming or moving a box never rewrites its incident arrow records. |

- **Encoding.** UTF-8 JSON. App writes use two-space indentation, LF, a trailing newline, root keys in example order, and entity keys sorted by ASCII ID. Sort keys for serialization independently of visual z-order. Raw file hashes identify byte revisions, while canonical model equality detects formatting-only edits.
- **Strict read.** Reject malformed JSON, duplicate member keys at any depth, unknown fields, unsupported versions, nonfinite runtime numbers, duplicate IDs, missing references, self-loops, and duplicate ordered edges. Disable comments, trailing commas, coercion, default insertion and field stripping. Run cross-reference checks after both maps have parsed. Emit a JSON path or line/column and a correction, e.g. `arrows.supports.to: box "cliam" does not exist`.
- **Representable layout.** The numeric and text limits above keep layout arithmetic within a practical browser coordinate range. Apply them in both editing paths. Clamp pointer-created positions and widths. An over-limit text paste stays in the draft with a visible error until the person shortens or cancels it. Do not silently truncate text. The inline error offers `Cancel Edit` to restore the original value.
- **Command semantics.** Delete-box removes its incident edges in the same transaction. An external agent must submit that same complete change. Validate the whole candidate before making it live. A failed change leaves the last valid graph available.
- **Agent guide.** Show how to read the existing file, resolve IDs independently of their display text, make a small edit, validate and replace the file. Document how to add a box, create/reverse an edge, and delete a box with its incident arrows. Preserve unrelated IDs and data. An agent can work with the app open or closed.
- **Validator CLI.** Implement `npm run board:validate -- <path>`. Exit 0 on a valid file and 1 with an actionable message on invalid data. This command only reads. The small agent must use the guide and CLI on the real example before delivery.

**Worked external edit.** In the fixture, change `boxes.claim.text` to `Why did it change?` and `boxes.evidence.x` to `560`. Add `"next": {"x":720,"y":100,"text":"What changed?"}` under `boxes` and `"followup": {"from":"claim","to":"next"}` under `arrows`. Expect three boxes and two arrows with the original `supports` record unchanged. A second rename may give two boxes identical text without changing their identity.

## 5. Interaction contract

| Context | Input | Exact result |
| --- | --- | --- |
| Select | `V`, click an object, click empty space | Activate Select. Pointer down selects the topmost box under the cursor. Moving ≥4 screen px in that same gesture moves it, even if it began unselected. Release commits one move. A click on an arrow selects it. An empty click clears selection. |
| Create text | `T` then click blank canvas, or double-click blank canvas in Select | Start an auto-width text draft anchored at the clicked world position. Focus the caret immediately. A Text-tool drag with horizontal displacement ≥4 screen px creates a fixed-width draft. Use the absolute horizontal world distance clamped to [16, 16,384] and the smaller world x as its left edge. Keep the pointer-down y. |
| Edit text | Double-click existing text, or `Enter` on a selected box | Open an inline plain-text editor with identical metrics. Enter inserts a newline. `Cmd+Enter`, `Esc`, or click outside commits and returns to Select. A blank new draft disappears. Clearing an existing box to whitespace restores its last committed text; Delete in Select removes the object and its edges. |
| Resize | Drag either selected text box’s side handle | Convert it to fixed width. Right handle keeps the left edge fixed. Left handle keeps the right edge fixed. Clamp width to the schema range and recompute height/attachments live. Commit once. |
| Connect | `A`, pointer down in a box, drag ≥4 screen px, release over another box | Start a directed arrow from the original source. When over a valid target, render the final clipped preview. Release commits one arrow and keeps Arrow active for the next drag. Starting a new connection needs no precise center hit or handle. |
| Cancel or duplicate | Empty start, empty drop, source = target, same ordered pair, tap below threshold, `pointercancel`, or Escape during a drag | Create nothing and add no undo entry. Empty drop creates no new box. Escape also returns to Select. Release/cancel pointer capture and clear preview/highlights. |
| Edit graph | Click arrow in Select; Delete/Backspace; `Cmd+Z`, `Cmd+Shift+Z` | Select arrow by head or shaft. Delete selected arrow alone, or a selected box with all incident arrows. Undo/redo one committed operation at a time, restoring original IDs. |
| Navigate | `H` + drag, Space + drag, two-finger scroll, pinch or `Ctrl+wheel`, zoom menu | Pan with Hand, temporary Space drag or scroll. Pinch/modified wheel zooms around the cursor. Clamp zoom to 10–400%. Zoom menu offers Fit and 100%. Fit uses the union of box bounds and a 48px screen margin; empty board → 100%. |

- **Text focus takes precedence.** Use the native textarea for caret, selection, clipboard, spelling/IME and text undo. Plain `a`, `t`, `h`, Space, Delete and arrow keys stay in the text editor. Ignore canvas shortcuts during composition and form focus. Commit the whole text session as one canvas undo entry. For an outside click, commit before routing the click to its intended control or canvas action.
- **Pointer handling.** Act on the primary button; ignore secondary buttons. Use screen-space movement thresholds and capture the pointer once a drag starts. In Select, test resize handles first, then box bounds in descending stacking order, arrowheads, then shafts within 6 screen px. For reverse arrows with a shared shaft, a hit on either tip selects the corresponding direction. In Arrow mode only boxes can be endpoints. While dragging off target, show a temporary line to the cursor.
- **History and camera.** Undo entries contain complete inverse information for affected entities; a new edit clears redo. Pointer moves, camera navigation, tool changes, draft keystrokes and rejected edits add no entries. Escape cancels a box move/resize back to its committed geometry. Selection tracks an ID across a reload if it still exists.

## 6. Layout and connector geometry

1. **Coordinate space.** World origin is arbitrary, x increases right and y increases down. At 100% a world unit equals a CSS pixel. With local viewport coordinates `s`, world point `p`, pan vector `o`, and scale `k`, use `s = o + k*p` and `p = (s-o)/k`. Subtract the DOM viewport’s client offset once. Zoom around pointer `s` using `oNew = s - kNew*p`. Apply the same transform to the HTML and SVG layers.
2. **Measure once per changed box.** Load the bundled font before the first final layout. A DOM text mirror supplies untransformed width and height to both hit testing and drawing. Auto labels use `white-space: pre`, max-content width, and 16px minimum width. Fixed labels use the exact requested width, `white-space: pre-wrap` and `overflow-wrap: anywhere`. Use a zero-width end sentinel for empty/trailing lines. Match the editor’s font, line-height, whitespace rules and box sizing, resetting native border/padding. Use an unscaled measuring layer or unscaled layout metrics, never a zoomed rectangle as world bounds. Measure multiline content and edits live. Round only displayed percentages.
3. **Get the center line.** Let `A` and `B` be the centers of the source and target rectangles. Set `d = B − A`. For a rectangle of width `w`, height `h`, define `t = min((w/2)/abs(dx), (h/2)/abs(dy))`. A denominator of zero contributes infinity. If both deltas are zero, hide the path for now.
4. **Clip.** Calculate `tA` using source size and `tB` using target size. Tail `P = A + tA*d`. Tip `Q = B − tB*d`. If `tA + tB ≥ 1`, the clipped segment has no positive length; suppress the visible arrow and retain its record. Recompute on movement, resize, text reflow, undo and external changes.
5. **Draw.** SVG under the text layer paints `P → Q`, with the head apex at `Q`. For visible length `L`, choose arm length `min(L, clamp(L/5, 3.5, 10.5))`. Rotate the backward unit vector by ±30° for the two arms. Draw the same geometry in the preview. Size connectors in world units and selection/hover strokes in screen units. Ordinary typing must never reveal an opaque card.

**Numerical oracle.** With `(x,y,w,h)` source `(0,0,100,40)` and destination `(200,50,100,40)`, centers are `(50,20)` and `(250,70)`. Expected tail `(100,32.5)` and tip `(200,57.5)`. A side-midpoint implementation gives the wrong answer. Moving the destination to `(200,0,100,40)` changes the endpoints to `(100,20)` and `(200,20)`. Reversing the edge swaps tail and tip.

## 7. Files, autosave and conflict handling

**Document lifecycle.** Native File menu provides New, Open, Save, Save As, and Close. `Cmd+N/O/S/Shift+S/W` use standard macOS actions. A new window starts on a blank untitled board; its first Save chooses a path. A named document saves 350ms after a committed change, with one write in flight. `Cmd+S` flushes the newest committed snapshot. Save/open/close must finish any active composition or draft before deciding what is dirty. If leaving a dirty, untitled or conflicted document would lose edits, offer Save/Save a Copy, Discard, or Cancel, and wait for the write result. Leave untouched untitled boards without a prompt. On Open, fit the document once; on a live reload preserve the existing camera. Register the `.whiteboard` Finder document type with a project-specific UTI conforming to `public.json`. Queue macOS `open-file` events from before Electron `ready` and send them through the same open/dirty-check path. [Electron open-file event](https://www.electronjs.org/docs/latest/api/app#event-open-file-macos)

**Main-process write algorithm.**

1. Track path, document session token, SHA-256 of the last accepted raw bytes, accepted document, in-flight save and monotonically increasing edit generation. UI tracks local dirty state and any active text/drag draft. Schedule writes on commitments only.
2. Capture the expected target state for every write. For the current named file use the last accepted digest. For first Save, Save As or Save My Copy use `absent` if the selected path is unused, otherwise obtain native overwrite confirmation and capture that destination’s digest. An unexpected digest or disappeared known file suspends writing to that path. If a new destination appears after choosing it, keep both documents and reopen the destination choice. A conflict copy must use a different path from the open original.
3. Write a unique adjacent temporary file with exclusive creation, flush its bytes, and close it. For an existing destination, recheck its digest immediately before renaming the temp over it. On a mismatch, abandon the write and reconcile. For `absent` on a supported local macOS volume, publish the completed temp with `fs.link(temp, target)` then unlink the temp. This no-clobber create fails with `EEXIST` if a competing writer created the target. A filesystem that rejects hard links must report the save error and offer another destination. On I/O error, keep the local snapshot dirty and offer Retry or Save a Copy. Clean up only this write’s temp file.
4. On success, remember the digest of the actual bytes written, acknowledge only the captured generation and flush a newer pending generation if necessary. Watcher events must never trigger a save of an unchanged graph.

**Observe disk changes.** Watch the containing directory and filter by basename. Renaming a sibling temp over a board replaces its inode. Debounce event bursts by 100ms, reread bytes, and also reconcile on window focus and before each save. A missing event filename means reread the target. Use a session token and serialize processing so an old read cannot replace a newly opened board. [Node file watcher caveats](https://nodejs.org/api/fs.html#inodes)

| Disk event | App behavior |
| --- | --- |
| Same raw hash, or same logical graph as last accepted | For identical bytes, ignore. For formatting-only changes, adopt the new digest, preserve pending local edits, active drafts and history. |
| Valid changed board, clean local state | Replace graph in one step. Preserve camera and surviving selection. Clear undo/redo to establish the new disk baseline. Recalculate affected text bounds and arrows. |
| Valid semantic change during local edits or an active gesture | Pause autosave to the original file. Keep local state including draft text. Show `Save My Copy…` and `Use Disk Version`. Copy commits valid draft text and writes the local document to a different path, switching only after success. Let an active pointer gesture finish or cancel locally before enabling conflict actions. An invalid draft stays editable. Use Disk explicitly discards local work and loads the latest validated bytes after confirmation. Cancelling keeps both available. |
| Temporarily malformed, unsupported, missing, or unreadable board | Keep last good canvas and local edits. Pause writes to the original. Show filename and precise error or missing-file state. Offer Save a Copy and Retry. Watch for repair/recreation. When valid again, apply the rules above. Initial Open failure leaves the previous board intact. |

**Concurrent writer limit.** Atomic replacement avoids half-written files. A separate process can still write between the final digest check and rename. Document this limit for arbitrary raw-file editors. Recommend that the agent reread immediately before publishing its validated temp file and that the human finish a gesture first. The acceptance promise is live updates and recovery from **detected** conflicts. Guaranteed lossless simultaneous multiwriter editing would require every writer to participate in a coordination protocol. [Atomic rename semantics](https://pubs.opengroup.org/onlinepubs/9799919799/functions/rename.html)

## 8. Ordered implementation and exit checks

Work top to bottom. Each milestone ends with executable evidence before starting the next.

| Step | Deliverable | Gate |
| --- | --- | --- |
| 1. Shell and schema | Forge template, locked dependencies, strict TS, shared types, schema, semantic checks, JSON serializer, fixtures and validator script. | Clean checkout → `npm ci`, `npm run typecheck`, `npm test`, validate the two-box fixture. Each malformed fixture fails with a useful diagnostic. |
| 2. Real file vertical slice | Native Open/Save, one editable board, bundled font, HTML labels + SVG connectors, watcher and error state. | Open the actual example, change text and coordinates from a separate process, see it update in place, quit and reopen to the same graph. |
| 3. Canvas and text | Implement transformed viewport, select/move, text draft, auto/fixed widths, side handles, pan/zoom, file dirty state and undo transactions. | Create a multiline label at 200% after panning, type a literal `a`, resize, undo and save. World position survives reopening. |
| 4. Bound arrow tool | Implement sticky `A`, hit ordering, preview, capture, clipping, arrowhead, selection and deletion. | Create A → B and B → C with one tool activation. Move B past A and resize it. Both arrows follow and preserve direction. Numeric geometry tests pass. |
| 5. File resilience | Complete digest checks, debounce, repair/reload, conflict decisions, stale async rejection, quit prompts and failed-write recovery. | Filesystem tests exercise successive rename replacements, malformed→valid recovery, local draft conflict, rejected stale save, failed Save As, first-save collision and a file removed while open. |
| 6. Package and hand off | Finish toolbar and focus behavior, keyboard menus, Finder registration, guide, packaged smoke test and acceptance evidence. | `npm run package` on macOS yields a launchable `.app`. Open the packaged app offline and run the script below. Record tested macOS version, architecture, artifact path and test results. |

**Required repository commands.** Supply `npm start`, `npm run typecheck`, `npm test`, `npm run test:e2e`, `npm run board:validate -- <path>`, and `npm run package`. Integration tests launch the Electron app against an isolated temporary profile and board directory. Document commands and the output `.app` location in `README.md`. Include the bundled font’s license. A clean local build and `.app` launch complete the packaging requirement.

## 9. Release acceptance

- [ ] **Happy path from blank.** Double-click, type `Question`, commit, repeat with `Evidence`. Press `A` once. Drag Evidence → Question from arbitrary interior points. Inspect the preview and release. Exactly two boxes and one arrow exist on disk after Save. `V` selects and moves objects again.
- [ ] **Correct borders.** Unit-test the numerical oracle above, vertical line, unequal sizes, reversed endpoints, touching/overlapping bounds and coincident centers. Separate overlapping boxes again and the original arrow reappears. Pan/zoom changes screen positions while world endpoints stay fixed.
- [ ] **Editing and cancellation.** Test literal tool letters, native text undo, Unicode, IME composition, multiline wrapping and trailing newlines. Verify auto-width/height and live arrow reflow. Blank new draft, invalid arrow drop, cancelled move and duplicate connection each add zero history entries.
- [ ] **Graph undo.** Draw a three-box chain. Delete its middle box and both incident edges disappear in one action. Undo restores the same three IDs and both edge IDs. Redo removes them again. Dragging one box yields one undo entry.
- [ ] **External agent exercise.** Apply the worked edit using only the example file and guide. Validate and replace the actual open board twice via temp-file rename. The canvas updates both times without a reopen, camera reset, or self-save loop. Reopen and compare the whole logical graph. Repeat once with the app closed.
- [ ] **Failure exercise.** Simulate a partial write, unknown format, dangling endpoint, duplicate key, deleted file, and failed save. Exercise the coordinate/width limits and reject extreme finite values such as `1e308`. Race first Save against a new destination and verify that its bytes survive. Inspect the original bytes and last good graph. During a text draft, replace the file externally; Save My Copy retains draft text and leaves the external original intact. A formatting-only rewrite preserves history. A late watcher callback for board X cannot change board Y.
- [ ] **Visual and desktop exercise.** Capture a blank canvas, selected text, an in-progress targeted arrow, and the final idle board at 100%. Check them against §2. Launch the packaged `.app` offline, open a `.whiteboard` from Finder both cold and while running, save an edit, and quit/reopen it. Run automated tests against disposable files.

**Done means** the smaller agent can hand back the runnable desktop build, the example board, the agent editing guide, and passing evidence for these checks. This document is the implementation brief; its examples and tests define the expected results.
