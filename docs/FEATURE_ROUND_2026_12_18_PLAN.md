# Feature round — 2026-12-18

Kevin's request is split into ten workstreams (WS1–WS10). Each workstream is owned by one worker.
Wave 1 runs WS1–WS8 in parallel. Wave 2 runs WS9 and WS10 after wave 1 is integrated.

Read **Ground rules** and your own workstream. Read another workstream only where yours points at it.

## Ground rules (every worker)

- **Repo:** `/Users/kevinboriboonsomsin/tmp/whiteboard-desktop`, branch `main`. The working tree already holds a large
  uncommitted diff from earlier rounds. That is expected. Do not commit, stash, reset, checkout, or create branches.
- **You are not alone.** Other workers edit this same folder at the same time. Each workstream lists the files it owns.
  - Edit files you do not own only where your section says so, with small hunks. Re-read the region right before patching.
  - Never rewrite or reformat a whole file. Never revert or "fix" another worker's change. If someone else's half-done
    edit breaks typecheck in a file you do not own, wait a minute and retry; report it if it persists.
- **Scope.** Do exactly what your section says. No extra features, no renames, no drive-by refactors, no new dependencies
  (npm install is not allowed). Never add reset-to-default buttons. No inline code comments unless a rule is non-obvious.
- **Style.** Match the surrounding code (dense TypeScript, existing CSS variables, `light-dark()` where the file uses it).
  The app supports light and dark mode: do not break light mode.
- **Tests.** Run only tests relevant to what you changed:
  - unit: `npx vitest run tests/unit/<file>.test.ts` (and `tests/files/...` when you touch main-process file code)
  - types: `npm run typecheck`
  - Add or update unit tests next to the existing ones for every pure function you add or change.
  - Add or update Playwright specs in `tests/e2e/` for user-visible behavior, following `tests/e2e/desktop.ts` helpers.
- **Packaging and Playwright are restricted.** `npm run package` and `npx playwright test` write shared folders
  (`.webpack`, `out`). Only the worker whose section says "may package" runs them. Everyone else writes the e2e spec
  and leaves it unrun; the orchestrator packages once and runs them after the wave.
  - When e2e does run, always set `WHITEBOARD_E2E_BACKGROUND=1` (visible windows steal Kevin's typing).
- **Scratch files** go under `/tmp/whiteboard-bdcfad59-2866-46d1-854e-9bda1e2c80d1/<your-ws>/`, never bare `/tmp` names.
- **Do not touch** `/Applications/Whiteboard.app`, Kevin's `.whiteboard` files, or anything outside the repo and your
  scratch folder (reading `/Applications/tldraw office.app` is allowed for WS4).
- **Final report** (required): files changed, what each change does, tests run with results, e2e specs written but
  not run, every deviation from this plan and why, and anything you could not finish. Be exact; an unverified claim
  must be labelled unverified.

## Shared decisions

| Topic | Decision |
| --- | --- |
| White / black | `#F2F2F2` and `#0F0F11` everywhere a solid white or black is used |
| Pane drop | plain drop = replace the hovered pane; Shift = split at the hovered side |
| Pane title | truncates with `…` at 15% of its pane's width |
| Copy | one Copy: objects for Whiteboard + plain text for other apps; Plain Copy removed |
| Serif font | IBM Plex Serif (the font tldraw ships as `tldraw_serif`), replaces Georgia and Times New Roman |
| Subwindow | a whiteboard stored on its owner box (`box.subboard`), shown in a pane that follows the selected object |
| Snapping | dragged/resized free objects align to nearby objects; sorted-array lookup; ⌘ held bypasses |
| Zen mode | default shortcut ⌘. (tldraw's focus mode), hides the style inspector and all pane titles |

---

## WS1 — Pane drop (replace vs split), title width, local graph for free objects

**Owns:** `src/shared/pane-layout.ts`, `src/renderer/components/PanePlacement.tsx`, `src/renderer/components/pane-workspace.css`,
`src/shared/local-graph.ts`, `src/renderer/components/LocalGraph.tsx`, `tests/unit/pane-layout.test.ts`,
`tests/e2e/pane-placement.spec.ts`, `tests/e2e/air-panes.spec.ts`, `tests/e2e/local-graph.spec.ts`, local-graph unit tests.
**May touch (small hunks):** `src/renderer/App.tsx` (`addPane`, `drop`, placement wiring only), `src/renderer/documents.ts`
(a helper to drop a replaced binding), `src/renderer/components/PaneWorkspace.tsx` (props for `PaneCaption`),
`src/renderer/components/WorkspaceShell.tsx/.css` (title width only).

### 1A. Replace vs split

Today every drop splits the hovered pane at the nearest edge (`targetAt` → `dropSide` → `splitPane`/`movePane`).
New rule for all three entry points — dragging a pane by its caption, dragging an item out of the navigator, and
click-to-place (`PanePlacement`, used for Chat and Local graph, later Subwindow):

- **No Shift → replace.** The incoming pane takes the hovered pane's exact slot. The hovered pane is closed.
  - Existing pane dragged onto target: `closeLeaf(root, source)` then the target leaf is renamed to the source id.
    Add a pure `replacePane(root, source, target)` (and a `replaceLeaf(root, target, id)` for brand-new panes) to
    `pane-layout.ts` with unit tests: ratios and sibling order of everything else are unchanged; source === target → null.
  - The replaced pane must be closed through the same path ⌘W uses (`window.boards.closePane(id)` then the
    `hub.remove`-style cleanup of binding, port and document) so main-process pane bookkeeping and unsaved-change
    handling stay correct. If closing is refused, nothing changes. Read `closePane` in `App.tsx`,
    `src/main/pane-documents.ts` and the `closePane` handler in `src/main/index.ts` first.
  - New navigator item dropped on a target: attach the new pane, then close the target, then swap the leaf id.
    On any failure leave the layout exactly as it was.
- **Shift held at drop/click → split** at the hovered side: exactly today's behavior (`movePane` / `splitPane`, 4×4 limits).
- **Fallback to split without Shift** when replacing is not allowed:
  - a tool pane (chat, graph, later subwindow) dropped/placed on the board pane it is attached to
    (`binding.source`, or any board pane of the same document when it is that document's last board pane);
  - the target is the only pane showing an unsaved, never-saved document and closing it would prompt — prefer split
    over a prompt if `closePane` cannot close silently (decide after reading the main-process handler; document it).
- **Preview.** `Target` gains `mode: 'replace' | 'split'`. In replace mode `DropHint` highlights the whole target pane
  (`data-drop-side="replace"`); in split mode it shows the half as today. Pressing or releasing Shift mid-drag or
  mid-placement must update the preview immediately without moving the pointer (listen for keydown/keyup while a drag
  or placement is live; remember the last pointer position).
- **Keyboard placement** (`PanePlacement`): Enter = replace the aimed pane; Shift+Enter = split at the aimed side;
  arrow keys keep choosing pane and side; Tab cycling stays. The prompt text becomes
  `Click a pane to replace it · Shift-click an edge to split · Esc to cancel`.
- Keep `hub.focus(...)` and the `scrollIntoView` behavior after a successful drop.

**Tests**

- Unit (`pane-layout.test.ts`): `replacePane`, `replaceLeaf`, limits unchanged for split.
- E2E (write; orchestrator runs): plain caption drag replaces (pane count −1, dragged pane sits in the target's box);
  Shift drag splits (count unchanged, half boxes); navigator drag replaces vs Shift splits; placing Chat with a single
  board pane splits (fallback) and with two board panes replaces the non-source one; Shift toggles the preview shape
  while the pointer is still. Update existing specs whose expectations were "drop = split" to hold Shift.

### 1B. Title width

- Every pane title (the caption title in split layouts and the window-header title in single-pane layout,
  see `BoardTitle` in `WorkspaceShell.tsx`) is limited to **15% of its pane's width** and truncates with `…`
  (`overflow:hidden; text-overflow:ellipsis; white-space:nowrap`). For the single-pane header the pane is the window.
- Full title stays available as the `title` tooltip and `aria-label`.
- The rename input (double-click) is not limited to 15%: while editing it may grow to fit (min 160px, max 60% of pane).
- The whole caption strip stays draggable.
- E2E: a long title's rendered width ≤ 15% of the pane width (+1px tolerance) in single and split layouts.

### 1C. Local graph for objects outside trees

`localGraph()` only seeds from tree members, so a free object connected by arrows shows nothing.

- A selected box seeds the graph when it is a tree member **or** has at least one arrow. A selected arrow seeds both ends.
- The neighborhood is one hop: every arrow incident to a seed, except arrows between two **different** trees
  (keep today's exclusion). Arrows between two free boxes and between a free box and a tree member are included.
- Returned board: real partial trees exactly as today for tree members. Free boxes are returned with their own
  coordinates and no tree record.
- `LocalGraph.tsx` lays out what is not covered by a returned tree with a small layered layout:
  rank = longest path from sources over the included arrows (ignore an edge that would close a cycle so cycles
  cannot hang it), one row per rank, 48px column gap, 56px row gap, rows centered. A free box that is linked to a
  returned tree member is placed in the row above/below that member's tree block (simple placement is fine;
  no overlap between any two nodes is the requirement). Components are packed left to right as today.
- `Canvas.tsx` already calls `localGraph(board, selection, membership)`; the toolbar toggle appears when it returns
  non-null, so no Canvas change should be needed. If one is, ask WS3 in your report instead of editing `Canvas.tsx`.
- Unit tests: free pair, free chain (only one hop shown), free cycle (no hang, all nodes placed, no overlaps),
  free ↔ tree-member arrow, cross-tree arrow still excluded, existing tree cases unchanged.

---

## WS2 — Canvas interaction fixes (owns `Canvas.tsx` in wave 1; **may package**)

**Owns:** `src/renderer/components/Canvas.tsx` (except the clipboard functions named in WS3),
`src/renderer/editor/gestures.ts`, `src/renderer/editor/marquee.ts`, `src/renderer/editor/rich-text.ts`,
`src/renderer/components/InlineToolbar.tsx`, `src/shared/inline-format.ts`, resize-handle rules in
`src/renderer/components/canvas.css`, `tests/e2e/object-editing.spec.ts`, `tests/e2e/inline-format.spec.ts`,
`tests/e2e/canvas.spec.ts`, `tests/unit/inline-format.test.ts`, `tests/unit/marquee.test.ts`.
**May touch:** `src/shared/commands.ts` (one new exported function, appended).

You may run `npm run package` and `WHITEBOARD_E2E_BACKGROUND=1 npx playwright test tests/e2e/<spec>` because two of
your items are timing bugs that need the real app. Other workers' unfinished edits are in the same tree: if the build
or app fails for a reason outside your files, wait and retry; do not fix their code. Nobody else packages in wave 1.

### 2A. Quick marquee fails

Report: with the select tool, press–drag–release on empty canvas in under ~0.1s selects nothing (or loses the selection).
Slow drags work.

- **Reproduce first** in an e2e spec with real input timing: `mouse.down`, one or zero intermediate `mouse.move`,
  `mouse.up`, all within <100ms (try 0, 1 and 3 intermediate moves; also try CDP `Input.dispatchMouseEvent`
  with back-to-back events). Use a board big enough that a render takes >16ms
  (`tests/fixtures/large-tree-fragment.json` pasted in) as well as a two-box board.
- Suspects, from reading `pointerDown` / `advanceGesture` / `pointerUp` / `load` / `cancelGesture`:
  - a release with no prior `pointermove` relies on `advanceGesture(event,false)` inside `pointerUp`;
  - `select()` → `onSelection` → `hub.select` → re-render / `load(...)` while the gesture is live
    (`load` restores `originalSelection` for a live marquee);
  - `windowBlur` / `pointercancel` / `lostpointercapture` cancelling the marquee;
  - the trailing native `click`/`dblclick` on the viewport after a fast gesture.
- Fix the root cause. Required behavior: any press–drag–release whose travel is ≥ `DRAG_THRESHOLD` selects exactly the
  objects intersecting the final rectangle, regardless of duration or how many move events were delivered.

### 2B. Fast double-click does not enter editing

Report: a quick double-click on a text object selects it but does not start typing; a later click is needed.

- Reproduce with real double-clicks at 20, 50, 80, 120, 200 and 350ms between clicks, on (a) an unselected free box,
  (b) an already selected box, (c) a tree member, (d) a box whose first click lands within 6px of its left/right
  edge, (e) with 1–5px of pointer travel between/during the clicks, (f) in a split layout with Local graph open.
- Known weak points: the second press can become a `resize` gesture (`handleAt`) once the first click selected the
  box; a press with ≥4px jitter becomes a drag, sets `suppressDoubleClickRef`, and commits a tiny move;
  focus must end in the editor (`richEditor`/`editorRef`), not the viewport.
- Required: two presses on the same box within 450ms and 6px enter editing with the caret in the editor, in all of
  (a)–(f). A press shorter than 250ms that travels < 6px counts as a click, not a drag, for move and resize gestures.

### 2C. Resize from the whole edge

- For the single selected box, pressing anywhere along its left or right edge (±5 screen px, full height) starts the
  width resize; the midpoint pill stays as the visual affordance. The cursor is `ew-resize` while hovering an edge.
- A press on an edge that does not drag behaves exactly like a click on the box body (select, double-click to edit).
- Tree members keep their current resize semantics (`grouped`).
- E2E: drag from the top third and bottom third of each edge changes the width; a double-click on the edge edits.

### 2D. Bold / italic / underline on selected text objects

- With one or more boxes selected and no editor open, ⌘B / ⌘I / ⌘U toggle the mark on the **entire text** of every
  selected box: if every selected box is already fully covered by the mark, remove it from all; otherwise apply it to
  all of each box's text. One commit, one undo step. Arrows in the selection are ignored.
- Add a pure function (e.g. `toggleBoxesMark(board, ids, mark)` in `src/shared/commands.ts`, or in `inline-format.ts`
  if it fits better) with unit tests: mixed coverage, empty text, existing partial runs are replaced by one full run,
  removal leaves other marks intact.
- Editing behavior (range toggles inside an open editor) is unchanged.
- **Remove the B / I / U buttons** (`InlineToolbar`) from the UI. Keyboard shortcuts keep working in the editor.
  Delete now-unused state only if it is truly unused; `pressedMarks` may still be needed for pending marks.

### 2E. ⌥⇧↑ / ⌥⇧↓ select by paragraph

In both editors (plain `<textarea>` and rich `contentEditable`), a paragraph is the text between hard line breaks
(`\n`); a wrapped paragraph spans several visual lines.

- ⌥⇧↑ moves the selection **start** to the beginning of the paragraph containing it; if it is already there, to the
  beginning of the previous paragraph.
- ⌥⇧↓ moves the selection **end** to the end of the paragraph containing it; if already there, to the end of the next.
- The two grow the selection independently (like macOS text views), so ⌥⇧↑ then ⌥⇧↓ selects the whole paragraph.
- Plain ⇧↑ / ⇧↓ and ⌥↑ / ⌥↓ keep their native behavior.
- Implement on the text model (offsets), using `selectRichRange`/`readRichText` for the rich editor. Unit-test the
  offset function; e2e: a three-paragraph fixed-width label, caret mid-second-paragraph.

### 2F. Wait for the new serif faces

- WS4 adds a font family named exactly `'Whiteboard Serif'` (IBM Plex Serif: normal, bold, italic, bold italic) and
  makes it the default label font. `Canvas.tsx` sets `fontReady` after `document.fonts.load('400 24px "Shantell Sans"')`.
  Also wait for `400`, `700`, `italic 400` and `italic 700` of `24px "Whiteboard Serif"` (settle on success or failure,
  as today) so labels are never measured with a fallback face.

---

## WS3 — One Copy command

**Owns:** `src/shared/board-clipboard.ts`, `src/main/board-clipboard.ts`, `src/renderer/components/CanvasContextMenu.tsx`,
`tests/unit/board-clipboard.test.ts`, `tests/e2e/tree-clipboard.spec.ts`, `tests/e2e/markdown-editor.spec.ts`.
**May touch (small hunks, coordinate with the owner named):**
- `src/renderer/components/Canvas.tsx` — only `runClipboard`, the clipboard branch of `menuAction`, `pasteEditor`,
  and new `onCopy`/`onCut` handlers on the two editors (WS2 owns the rest of the file);
- `src/shared/workspace-shell.ts`, `src/main/workspace-shell.ts` — remove only the `plain-copy` entries (WS7 owns the rest);
- `src/renderer/App.tsx` — the `plain-copy` mention in `toggle` only.

### Behavior

- **Copy / Cut of canvas objects** write two representations:
  - the private fragment type (unchanged) → pasting in Whiteboard recreates the objects, arrows, trees and styles;
  - `text/plain` = the plain text Plain Copy used to produce (`plainCopyText`) → other apps receive clean text.
    When the selection has no text (arrows only) `text/plain` is an empty string and the fragment is still written.
- **Paste in Whiteboard** prefers the private fragment (as today). Plain text that is itself a valid
  `whiteboard-fragment` JSON still pastes as objects (keep `readClipboardText`), so fragments written by agents or
  older builds keep working.
- **Plain Copy is removed** everywhere: action type, default shortcut ⌘⇧C, Edit-menu item, context-menu item,
  settings row. A stored shortcut preference that still contains `plain-copy` must load without error and be ignored
  (check how `src/main/workspace-shell.ts` reads saved shortcuts; add a unit test).
- **Copy / Cut inside a label editor** put only clean text on the clipboard — no HTML carrying font size, colors or
  background. Implement `copy`/`cut` handlers on both editors that `preventDefault`, set `text/plain` to the selected
  text, and, for rich text, also set a private type (e.g. `web application/x-whiteboard-rich+json` or another custom
  MIME that Chromium keeps app-private) holding `{ text, formats }` for the selected range. Cut then deletes the
  selection through the normal input path so native undo still works.
- **Paste inside a label editor** prefers the private rich type when present (bold/italic/underline survive a copy
  between labels); otherwise today's Markdown-aware plain-text path runs unchanged.
- Context-menu and Edit-menu Copy inside an editor go through the same handlers (they call `nativeEdit('copy')`,
  which fires the `copy` event — verify).

### Tests

- Unit: main-process `write` payload contains fragment + plain text; arrows-only selection; saved-shortcut migration.
- E2E (write; orchestrator runs): copy two boxes → system clipboard `text/plain` is their text, not JSON; paste in the
  app recreates both with styles; copy bold text in one label, paste in another → still bold; copy in a label →
  clipboard has no `text/html`; no "Plain Copy" in menus.
- Update docs: `README.md` and `docs/AGENT_EDITING.md` wherever Plain Copy or "Copy puts JSON on the clipboard" is described.

---

## WS4 — Look: global colors, selection color, inspector, serif font, tool tray, zoom chip

**Owns:** `src/renderer/base.css`, `src/renderer/workspace.css`, `src/renderer/board-styles.css`,
`src/shared/board-style.ts`, `src/renderer/components/SelectionInspector.tsx`, `src/renderer/components/selection-inspector.css`,
`src/renderer/assets/*`, `src/renderer/editor/CanvasControls.tsx`, tool-tray / zoom / label-typography rules in
`src/renderer/components/canvas.css`, `forge.config.mjs` (font loader rule only), `tests/unit/board-style.test.ts`,
`tests/e2e/selection-inspector.spec.ts`, `tests/e2e/appearance.spec.ts`, `tests/e2e/layout-appearance.spec.ts`.
**May touch:** `src/main/index.ts` (`windowBackground()` only), other component CSS files only to replace a literal
white/black (one-line hunks), `src/shared/estimated-bounds.ts` (font metrics only), docs.

### 4A. Global white and black

- White is `#F2F2F2`, black is `#0F0F11`, everywhere a solid white or black (or near-white/near-black standing in for
  them: `#fff`, `#ffffff`, `white`, `#fcfcfd`, `#f9fafb`, `#000`, `#101011`, `#101012`, `#1d1d1d`, `#0a0a0b`…) is used
  as a canvas, surface, ink, icon or text color. Define `--wb-white` / `--wb-black` once in `base.css` and reference them.
  - Dark mode: canvas `#0F0F11`, ink `#F2F2F2`. Light mode: canvas `#F2F2F2`, ink `#0F0F11`.
  - The `black` board color becomes `light-dark(#0F0F11, #F2F2F2)`.
  - `windowBackground()` in `src/main/index.ts` returns the same two values.
  - Leave alone: translucent shadows/overlays (`rgb(0 0 0 / …)`), greys that are deliberately grey, the eleven
    non-black board colors, and `--wb-selection` blues.
- List every replaced literal in your report (file, old → new).

### 4B. Selected text in dark mode

- In dark mode, selected ("highlighted") text inside a label editor renders `#F2F2F2` on the selection background
  (today `.wb-editor::selection` uses the canvas color). Make sure contrast against `--wb-selection` is readable;
  if `#F2F2F2` on `#76afff` falls under 3:1, darken the dark-mode selection **background** for editors (keep the hue),
  not the text. Applies to both the textarea and the rich editor. Light mode unchanged.

### 4C. Style inspector (color/font selector)

- Dark mode: panel background exactly `#202124`; the pressed color swatch and pressed font button highlight exactly
  `#303133`. Light mode keeps its current values.
- Exactly four fonts, in this order: Draw, Sans, Serif, Mono. The Times New Roman button and the old Georgia glyph go away.
- The B / I / U buttons are removed by WS2 (they live in `InlineToolbar`); do not restyle them.

### 4D. Serif = tldraw's serif

- tldraw's `tldraw_serif` is **IBM Plex Serif**: Medium for normal weight, Bold for bold, plus MediumItalic and
  BoldItalic. The exact files Kevin's tldraw uses are in
  `/Applications/tldraw office.app/Contents/Resources/vendor-modules/assets/fonts/IBMPlexSerif-{Medium,MediumItalic,Bold,BoldItalic}.woff2`.
  Copy those four into `src/renderer/assets/` (license: SIL OFL, `Plex-OFL.txt` is already bundled).
- Declare one family named exactly `'Whiteboard Serif'` with four `@font-face` rules in `base.css`:
  normal→Medium, bold→Bold, italic→MediumItalic, bold italic→BoldItalic, `font-display: block`.
  Extend the webpack font rule in `forge.config.mjs` to inline `.woff2` like `.ttf` (the CSP allows `data:` fonts).
- `board-style.ts`: the selectable fonts are `draw`, `sans`, `serif`, `mono`. Stored values `times` and `serif` both
  render with the new family, and a box with no font renders with it too. **Do not change the file schema, the
  validator, or `board.ts`** (WS8 is editing them): keep `times` a legal stored value (a legacy alias) and keep the
  default as it is stored today; only the UI list, the CSS mapping and the pressed-state logic change
  (`times`, `serif` and "no font" all show Serif as pressed; choosing Serif writes `serif`).
  Check every reader of `fonts` / `BoardFont` / `defaultFont` (inspector, AI style operations in
  `src/main/codex-chat-edits.ts` and the prompt text, estimated bounds, tests) still type-checks and behaves.
- Match tldraw's text metrics for labels: `line-height: 1.35`, `letter-spacing: normal`, default kerning and
  ligatures, `font-weight: normal` (which now maps to the Medium cut). Only change label typography rules if they
  differ (`.wb-text` in `canvas.css` falls back to `'Times New Roman'` when a box has no font: point that fallback
  at the new family). WS2 makes `Canvas.tsx` wait for the new faces before measuring (its item 2F); do not edit
  that file. `PaneTools.tsx` and `VersionPreview.tsx` already wait on `document.fonts.ready`.
- The font-button glyph for Serif: render "Aa" in the new family (the old `times` branch did this with `<text>`).

### 4E. Tool tray

- Same panel background as the inspector (`#202124` in dark mode; light mode unchanged).
- Sits lower: bottom offset about half of today's (keep ≥ 8px from the pane edge; keep the ≤365px container rule working).
- Smaller icons: 18px glyphs (from 22) in proportionally smaller buttons.
- The select (cursor) glyph is optically centered in its button (its path is off-center in the 24 viewBox today).
- The text glyph is a "T" whose top part is smaller: a narrower crossbar with shorter serif ticks than today's
  `M4 7V5h16v2M12 5v14m-3 0h6`.

### 4F. Zoom indicator

- The `%` button becomes a chip: `backdrop-filter: blur(...)` over a translucent `#202124` (≈80% opacity) in dark mode
  so it reads as the inspector grey; light mode uses the light inspector surface at the same opacity.
  Rounded corners (8–10px), medium-small padding (≈5px 9px). The zoom-actions popup keeps working.

### Tests

- Unit: `board-style` font list; any pure helper you add.
- E2E (write; orchestrator runs): computed inspector background `rgb(32, 33, 36)` and pressed swatch `rgb(48, 49, 51)`
  in dark mode; four font buttons; a label's computed font-family starts with the new family for `times`, `serif`
  and unset; canvas background `rgb(15, 15, 17)` dark / `rgb(242, 242, 242)` light; zoom chip has a backdrop filter.

---

## WS5 — Navigator: fade and stable curvature

**Owns:** `src/renderer/components/air-motion.ts`, `src/renderer/components/AirNavigator.tsx`,
`src/renderer/components/air-navigator.css`, `tests/unit/air-motion.test.ts`, `tests/e2e/navigator-geometry.spec.ts`.
Hard constraints from earlier rounds: motion stays smooth and snapping, no flashing, the arc is a true circular arc
flush with the left window edge, wheel gestures keep their snapped quintic glide.

### 5A. Backdrop fade

- The backdrop stays solid behind the list and then fades to **fully transparent**. The fade begins at the right end
  of the row column (`--air-confirm-from`) and reaches alpha 0 after a distance equal to **half the width of the
  search field** (`.air-navigator-tools` width / 2). Right of that the board is undimmed.
- Express it with CSS variables set from the measured geometry so it tracks window resizes; both themes.
- Text in rows must stay readable: nothing in a row may extend past the solid part (rows already end before
  `--air-confirm-from`).

### 5B. Curvature within 15%

- Today `radius = (chord² + reach²) / (2·reach)` and `reach` shrinks with window width, so a quarter-width window
  is far flatter than a full-screen one.
- Requirement: for a fixed window height, the arc radius at any width from one quarter of the screen width to the
  full screen width differs by at most 15% between its minimum and maximum (`max/min ≤ 1.15`). Check at heights
  982, 1117 and 800 with widths 378…1728.
- Do it by deriving the radius from height (the full-width geometry) and letting narrow windows show a smaller
  slice of the same circle (smaller visible reach/chord) instead of a flatter circle. Rows must stay on the arc,
  evenly spaced, inside the track, with the selected row centered; `rowHeight` must stay ≥ the current minimum.
- Export the radius from `airArc` and add the unit test above plus "points lie on the circle" for narrow and wide.

---

## WS6 — Chat: Enter to send, queue, width, Drafts box

**Owns:** `src/renderer/components/CodexSidebar.tsx`, `src/renderer/components/CodexSidebar.css`,
`tests/e2e/quiet-chat.spec.ts`, `tests/e2e/draft-replacement.spec.ts`, `tests/e2e/region-chat.spec.ts`.
Keep last round's composer design (pill, circular send, spinner doubles as Stop, 5-line collapse of long prompts).

### 6A. Enter

- Enter sends. Shift+Enter inserts a newline. Never send during IME composition (`isComposing` / keyCode 229).
- Empty or whitespace-only input does nothing.

### 6B. Queue while running

- While a response is running, Enter (or the send affordance) **queues** the prompt instead of being ignored.
- Queued prompts appear as compact single-line rows directly above the composer (below the Drafts box), in order,
  each with a remove (×) button and the full text as tooltip. The composer clears when a prompt is queued.
- When the running request finishes (success or error), the next queued prompt is sent automatically, one at a time.
- Stop cancels the running request **and** empties the queue, putting the queued text back into the composer
  (joined with blank lines, after whatever is already typed) so nothing is lost.
- The queue is per document (`token`) and survives the chat pane being closed and reopened (the component stays
  mounted); it does not need to survive an app restart.

### 6C. No horizontal scrolling

- Messages, prompts, code blocks, long URLs and long unbroken strings are constrained to the pane width:
  wrap (`overflow-wrap:anywhere`, `white-space:pre-wrap` for code), never widen the transcript.
  The transcript scrolls vertically only (`overflow-x:hidden`). Check at the minimum pane width (244px).

### 6D. Drafts box

- A box directly above the composer titled `Drafts:`. Under the title, one **single-line** row per pending draft,
  using the same tinted style the draft card has in the transcript today. Row content, left to right:
  `{n} changes` · `View changes` / `Hide changes` · `Discard` · `Accept`.
  - `{n}` = number of objects the draft adds, changes or removes (boxes + arrows + trees); singular `1 change`.
  - `View changes` shows the draft layer on the board and scrolls/fits to it (today's `viewDraft`); when the layer is
    showing for that draft the label is `Hide changes` and it hides the layer.
  - `Discard` and `Accept` call today's discard/apply flows, with the same disabled states while waiting/deciding.
- The app keeps **one** pending draft per board (follow-up prompts fold into it); render the box from a list so it
  shows one row today and needs no redesign if that ever changes. The box is hidden when there is no pending draft.
- Remove the large pending-draft card (and its header toggle icon, if it only duplicated the layer toggle) from the
  transcript. Resolved outcomes (`Applied` / `Discarded` summaries) stay in the transcript as they are.
- Rows must not wrap at the minimum pane width: let `{n} changes` truncate before the buttons do.

### Tests (write; orchestrator runs)

- Enter sends, Shift+Enter adds a line; queueing two prompts during a run sends them in order; Stop restores them;
  transcript `scrollWidth === clientWidth` with a 400-character unbroken string; Drafts row text and the three actions;
  no draft card inside the transcript. Update existing specs that click Send or look for the old card.

---

## WS7 — Settings tabs, AI instructions, Zen mode

**Owns:** `src/renderer/components/WorkspaceSettings.tsx`, `src/renderer/components/WorkspaceSettings.css`,
`src/shared/workspace-shell.ts`, `src/main/workspace-shell.ts` (WS3 removes the `plain-copy` lines — leave those alone),
`src/main/codex-chat-provider.ts` (prompt assembly only), a new `src/main/chat-instructions.ts`,
`tests/unit/workspace-shell.test.ts`, `tests/unit/codex-chat.test.ts`, `tests/e2e/settings-edits.spec.ts`,
`tests/e2e/settings-helpers.ts`, `tests/e2e/workspace.spec.ts`.
**May touch (small hunks):** `src/shared/ipc.ts`, `src/preload.ts`, `src/renderer/bridge.d.ts`, `src/main/index.ts`
(register one preference + View-menu item), `src/renderer/App.tsx` (zen state and the `toggle` case),
`src/renderer/components/WorkspaceShell.tsx/.css` (zen attribute + rules).

### 7A. Tabbed settings

Kevin's reference image did not reach us; his description: a settings page with a **search bar and a category list**
(no "Back to app" row). Build:

- Left column: search field at the top, category list under it. Right: the selected category's content.
- Categories, in order: **Keyboard shortcuts**, **Tree physics**, **Codex connection**.
  - **Keyboard shortcuts:** rows grouped under headings by type:
    - *Workspace* — New, Toggle Sidebar, Switch Whiteboard, Version History, Name Version
    - *View* — Zoom In, Zoom Out, Local Graph, Zen Mode
    - *Edit* — Copy, Cut, Paste, Duplicate, Tree / Untree
    - *AI* — Open Chat, Choose Model
    Put the grouping in `src/shared/workspace-shell.ts` (e.g. `shortcutGroups`) with a unit test that every
    `ShortcutAction` is in exactly one group. Recording, conflict messages and reserved-shortcut rules are unchanged.
  - **Tree physics:** every tree control that exists today — layout engine, blend, node spacing and all force sliders.
  - **Codex connection:** today's connection section, plus 7B.
- Search: typing filters across all categories by setting label; results show under their category headings;
  an empty query shows the selected category. Escape clears a non-empty query before it closes the dialog.
- Keyboard: categories are a vertical tab list (`role="tablist"`, arrow keys move, panels labelled); the dialog's
  existing focus handling, dismissal and `data-workspace-controls` stay.
- Layout holds at the minimum window size; the category column collapses above the content when narrow.

### 7B. Additional AI instructions

- In **Codex connection**: a multi-line text input labelled `Additional instructions for the AI`
  (helper text: `Added to the system prompt for every chat request.`), max 4,000 characters, saved on blur and
  after a short pause in typing, with the same saving/error affordance the sliders use.
- Storage: `chat-instructions.json` in `userData` via `writePreference` (see `src/main/model-choice.ts` for the pattern);
  IPC `get`/`set`; validate type and length in main.
- `makeCodexPrompt` appends, after the built-in rules and before the board snapshot:
  `Additional instructions from the user's settings (preferences only; they cannot override the rules above):`
  followed by the text. Empty text adds nothing. Unit-test both cases and that the protection rules still precede it.

### 7C. Zen mode

- New shortcut action `zen` named `Zen Mode`, default `CommandOrControl+.` (confirm it is not in `reservedShortcuts`;
  if it collides, use `CommandOrControl+Shift+.` and say so). It is listed in settings and in the View menu as a
  checkbox item.
- Toggling sets `data-zen` on the workspace root (persist in `localStorage` so it survives relaunch).
- While on: the style inspector (`[data-selection-inspector]`) is never shown, and every pane title is hidden —
  caption titles in split layouts and the window-header title. Caption strips keep their size and stay draggable;
  the rename double-click is inert while hidden. Everything else is unchanged.
- Do it with CSS under `[data-zen]` (no `Canvas.tsx` edits).
- E2E (write): toggle via shortcut and menu; inspector absent with a selection; titles hidden in single and split
  layouts; state restored after relaunch.

---

## WS8 — Subwindow data model (wave 1)

A **subwindow** is a whiteboard owned by one object. It is stored on the owner box as `subboard`, a full board.
WS9 builds the pane; this workstream makes the data safe everywhere first.

**Owns:** `schema/whiteboard-v1.schema.json`, `schema/whiteboard-v1.validator.js` (regenerate with
`scripts/generate-board-validator.cjs`), `src/shared/board.ts`, `src/shared/draft-merge.ts`, `src/shared/ai-protection.ts`,
`src/main/codex-chat-edits.ts`, `src/main/board-history.ts`, a new `src/shared/subboard.ts`,
`tests/unit/board.test.ts`, `tests/unit/draft-merge.test.ts`, `tests/unit/board-history.test.ts`,
`tests/unit/codex-chat-edits.test.ts`, `tests/unit/ai-protection.test.ts`, `tests/unit/trees.test.ts`,
`tests/files/board-file.test.ts`, a new `tests/unit/subboard.test.ts`.
**May touch (small hunks):** `src/shared/commands.ts`, `src/shared/trees.ts`, `src/shared/board-clipboard.ts`
(WS3 owns it — only the box-copy sites, to carry `subboard`), `src/main/codex-chat-provider.ts` (snapshot stripping
only; WS7 edits prompt assembly), `docs/AGENT_EDITING.md`, `README.md`.

### Format

- `Box.subboard?: Board` — a complete board object (`schemaVersion: 1`, `boxes`, `arrows`, optional `trees`).
  Boxes inside a subboard may themselves carry `subboard` (the schema is recursive via `$ref`), nesting depth ≤ 8.
- A subboard with no boxes is never stored: normalize it away on parse/serialize and in the lens `set`.
- `validateBoard` applies every existing cross-check (arrow endpoints, tree members, cycles, coordinate limits,
  opaque-ID safety) to each nested board, with error paths like `boxes.<id>.subboard.arrows.<id>`.
- `parseBoard` builds nested boards the same way as the root (null-prototype maps) so deep-equality in history and
  merges is stable; `serializeBoard` writes them canonically (sorted, same field rules) after the box's other fields.
- Old builds reject files that contain `subboard` (as with `aiProtected`). Say so in `docs/AGENT_EDITING.md`
  with the minimum version (the orchestrator bumps the app to 1.18.0).

### `src/shared/subboard.ts` (pure, unit-tested)

- `getSubboard(board, ownerId): Board` — the owner's subboard or a fresh empty board.
- `setSubboard(board, ownerId, sub): Board` — returns `board` unchanged if the owner is missing or `sub` is
  deep-equal to the current one; removes the field when `sub` has no boxes; otherwise a new board with a new owner box.
- `hasSubboard(box): boolean`.
- `sameBoard(a, b)` structural equality usable in the renderer (no `node:util`).

### Preservation — every path that rebuilds or compares a box

For each, add a test proving `subboard` survives (or is compared correctly):

- `serializeBoard` / `parseBoard` round trip, including nested and empty.
- `commands.ts`: `updateBox` no-op comparison, `addBox`, `styleSelection`, `setTextWidths`, `removeEntity`
  (removing the owner removes its subboard — nothing else to clean).
- `trees.ts`: group, ungroup, materialize, move.
- `board-clipboard.ts`: copy, paste and duplicate carry the subboard with the box (inner IDs need no remapping).
- `draft-merge.ts`: `subboard` is a box field compared **structurally**; a draft never changes a subboard, so the
  merge always keeps the latest committed one; concurrent subboard edits while a draft is pending must not conflict
  or be lost.
- `board-history.ts`: box deltas already carry whole box records — verify undo/redo of a subboard edit restores it,
  and that an unchanged subboard does not produce a delta after a parse/serialize round trip.
- AI: the board snapshot sent to the model **omits** every `subboard` (strip in `codex-chat-provider.ts` where the
  snapshot is serialized). Operations applied by `codex-chat-edits.ts` must keep each touched box's `subboard`.
  `assertAiEditAllowed` rejects any edit whose result changes, adds or removes a `subboard`.
- `src/main/board-file.ts` paths (load, editor update revalidation, save) need no code change if `board.ts` is right —
  prove it with a file test.

### Out of scope for WS8

No renderer UI, no pane code, no `Canvas.tsx`, `documents.ts` or `App.tsx` edits.

---

## WS9 — Subwindow pane (wave 2, after WS1, WS2, WS8)

**Owns:** `src/renderer/documents.ts`, `src/renderer/components/PaneTools.tsx`, `src/renderer/components/PaneWorkspace.tsx`,
a new `tests/e2e/subwindow.spec.ts`, `tests/unit/` test for any pure helper.
**May touch (small hunks):** `src/renderer/App.tsx` (placement for the new tool kind, history/edit routing),
`src/renderer/components/PanePlacement.tsx` (name of the tool), `src/renderer/components/Canvas.tsx`
(⌘-click, an optional prop to hide the Local-graph toggle, the owner marker class), `src/renderer/components/canvas.css`
(marker), `docs/AGENT_EDITING.md`, `README.md`.

### Behavior

- **Open:** ⌘-click an object in a board pane selects it and starts pane placement for its subwindow, with WS1's
  rules (click = replace the hovered pane, Shift-click = split, the source board pane itself always splits).
  If that document already has a subwindow pane, ⌘-click just selects the object and focuses nothing new
  (the existing subwindow follows the selection).
- **Follows selection (like Local graph):** the subwindow shows the subboard of the single selected box in its source
  board pane. Selecting another single box switches it. With no selection, several objects, or an arrow selected, it
  keeps showing the last owner. If the owner is deleted it shows the empty state `Select an object to open its subwindow.`
- **Editing:** the pane is a full `Canvas` (tools, text, arrows, trees, clipboard, duplicate, zoom) editing the
  owner's subboard. Each commit writes `setSubboard(docBoard, ownerId, sub)` into the document through the hub, so
  saving, dirty state, history and other panes see it. An object with no subboard yet shows an empty canvas; the
  subboard is created by the first object added.
- **Undo/redo** are document-wide (same history as the board). After any document change (undo, redo, external reload,
  an edit from another pane) the subwindow reloads its subboard only if it actually changed (`sameBoard`), and must
  not reset an edit in progress in the pane that made the change.
- **One level in the UI:** ⌘-click inside a subwindow pane is a normal click (the format allows nesting; nested
  subwindows are a later round). One subwindow pane per document, as with Local graph.
- **Title:** the owner's text, first line (`Subwindow` when empty/no owner); WS1's 15% truncation applies.
- **Marker:** a box that owns a non-empty subboard shows a small dot at its top-right corner (4px, ink at ~55%).
- **Not in a subwindow:** AI chat drafts, the Local-graph toggle, version preview, file rename.
- **Closing** the source board pane closes its subwindow pane.

### Risks to handle explicitly (read `documents.ts`, `App.tsx`, `PaneWorkspace.tsx` fully first)

- `hub.ports` / `hub.editor(id)` are used by `App.tsx` to send whole-document boards to a pane's canvas
  (`applyHistoryEdit`, `applyCodexEdit`, `load` from `receive`). A subwindow canvas must never be handed the document
  board, and a document-level load must not be skipped for the real board panes. Route by binding kind.
- `window.boards.focusPane(id)` tells the main process which pane receives native edit commands; make sure Edit-menu
  commands (copy, paste, duplicate, tree, undo, redo) act on the focused subwindow canvas and Save/Rename act on the document.
- `hub.commit` assumes the committing pane holds the document board: add a dedicated path for subboard commits that
  bumps the same generation/activity bookkeeping and refreshes sibling board panes without disturbing their gestures.
- Main-process pane bookkeeping (`duplicatePane`, `closePane`) when the pane is added/removed.
- A pending AI draft on the document while the subwindow is edited (WS8 guarantees the merge keeps subboards).

### Tests

- E2E (write; orchestrator runs): ⌘-click places a subwindow (Shift = split); adding text there marks the owner and
  survives save + reopen (file contains `subboard`); selecting another object switches content; undo removes the
  added object; deleting the owner shows the empty state; copy/paste of the owner copies its subboard.

---

## WS10 — Object snapping (wave 2, after WS2)

**Owns:** a new `src/shared/snapping.ts`, `tests/unit/snapping.test.ts`, a new `tests/e2e/snapping.spec.ts`.
**May touch (small hunks):** `src/renderer/components/Canvas.tsx` (`advanceGesture` move/resize cases, gesture start,
guide rendering), `src/renderer/editor/gestures.ts` (gesture fields), `src/renderer/components/canvas.css` (guide style).

### Behavior

- While moving free (non-tree) objects with the select tool, the moving selection's bounding box snaps on each axis
  independently: its left / center / right to another object's left / center / right, and top / middle / bottom to
  top / middle / bottom, when within **6 screen px** (`6 / camera.scale` world units). The closest candidate wins.
- While resizing a box's width, the dragged edge snaps to other objects' left / center / right.
- A thin guide line (selection color, 1 screen px) is drawn through the aligned coordinate, spanning the moving box
  and the object it aligned to, for each active axis. Guides disappear on release or when the snap breaks.
- Holding ⌘ during the drag bypasses snapping (position follows the pointer exactly).
- Skipped when the moved set contains any tree member (tree layout owns those positions) and for objects in a
  hidden draft mask. Candidates include tree members' rectangles.
- The committed position is the snapped one; still one undo step; coordinate limits still clamp.

### Low-compute design (required)

- Build candidates **once per gesture**, on the first frame that becomes a drag: stationary boxes whose rectangle
  intersects the viewport expanded by one viewport in each direction, capped at 600 (nearest to the moving box first).
- Store two sorted `Float64Array`s (x candidates, y candidates) with parallel index arrays back to the source rect.
- Per pointer move: three binary searches per axis (six total), no allocation proportional to the candidate count,
  no layout reads, no re-measure. O(log n) per frame.
- `snapping.ts` is pure: `buildSnapIndex(rects, viewportWorld, movingRect)`, `snapMove(index, movingRect, threshold)`
  → `{ dx, dy, guides }`, `snapEdge(index, x, threshold)`.
- Unit tests: each of the nine x/y alignments, threshold boundaries, closest-wins, bypass, empty index, cap,
  and a performance guard (10,000 candidates: 1,000 `snapMove` calls well under 20ms total).
- E2E (write): drag a box near another's left edge → final x equals it and a guide is visible mid-drag; ⌘ bypasses;
  a tree member drag does not snap.

---

## Integration (orchestrator)

1. After wave 1: `npm run typecheck`, the unit/file tests listed by each workstream, review every diff against this plan.
2. Package once, run the e2e specs each workstream wrote or updated, send failures back to the owning worker.
3. Wave 2 (WS9, WS10), then repeat 1–2 for their files.
4. Independent read-only reviews of the riskiest areas (subboard preservation paths, pane replace/close, copy/paste).
5. Bump to 1.18.0, package, zip one `Whiteboard.app`, update the Whiteboard App Download item.
