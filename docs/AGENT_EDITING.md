# Edit a Whiteboard file

## Read the document

- Use the path of the existing `.whiteboard` file. Run the validator from the repository root with its dependencies installed.
- `boxes` maps stable IDs to text labels. Resolve an ID from the file before editing. Two boxes can display the same text and still have different IDs.
- `arrows` maps stable IDs to directed edges. Each edge stores `from` and `to` box IDs. The app derives the visible line and arrowhead from the boxes’ current layout.
- Use UTF-8 JSON. Preserve unrelated IDs, text, fields, and edges. Camera, selection, and connector routes belong to the running app.

```bash
npm run board:validate -- examples/two-boxes.whiteboard
```

## Apply the worked edit

Run this from the repository root. It copies the real example to a disposable location you can open in Whiteboard. To edit your own board, set `board_path` to its absolute path and adapt the IDs and edit in the Node block.

```bash
scratch_dir="$(mktemp -d)"
board_path="$scratch_dir/two-boxes.whiteboard"
cp examples/two-boxes.whiteboard "$board_path"
printf 'Board: %s\n' "$board_path"
```

The edit changes the claim’s text, moves the evidence horizontally, and adds a follow-up box and arrow. Run it with the board open or closed.

```bash
(
  set -eu
  snapshot="$(mktemp "${board_path}.before.XXXXXX")"
  replacement=""
  trap 'rm -f "$snapshot"; if [ -n "$replacement" ]; then rm -f "$replacement"; fi' EXIT
  replacement="$(mktemp "${board_path}.next.XXXXXX")"

  cp -p "$board_path" "$snapshot"
  npm run board:validate -- "$snapshot"
  cp -p "$snapshot" "$replacement"

  node - "$snapshot" "$replacement" <<'NODE'
const fs = require('node:fs');
const [source, destination] = process.argv.slice(2);
const board = JSON.parse(fs.readFileSync(source, 'utf8'));

for (const id of ['claim', 'evidence']) {
  if (!Object.hasOwn(board.boxes, id)) throw new Error(`Missing box: ${id}`);
}
for (const id of ['next', 'followup']) {
  if (Object.hasOwn(board.boxes, id) || Object.hasOwn(board.arrows, id) || Object.hasOwn(board.trees ?? {}, id)) {
    throw new Error(`ID already used: ${id}`);
  }
}

board.boxes.claim.text = 'Why did it change?';
board.boxes.evidence.x = 560;
board.boxes.next = { x: 720, y: 100, text: 'What changed?' };
board.arrows.followup = { from: 'claim', to: 'next' };
fs.writeFileSync(destination, JSON.stringify(board, null, 2) + '\n', 'utf8');
NODE

  npm run board:validate -- "$replacement"
  if ! cmp -s "$snapshot" "$board_path"; then
    printf 'Board changed during the edit. Reread it and reapply the edit.\n' >&2
    exit 1
  fi
  mv -f "$replacement" "$board_path"
)
```

Check that the result has three boxes and two edges. `supports` still points from `evidence` to `claim`. For a second edit, replace the Node block’s ID checks and mutations with a rename of `boxes.next.text` to `Why did it change?`. Both labels can now share text while the edge still points to `next`.

## Make other graph edits

| Operation | Change |
| --- | --- |
| Add a box | Choose an unused ID across the local box, arrow and legacy tree maps. Add `{ "x": 80, "y": 100, "text": "Question" }` to `boxes`. |
| Rename, move, or resize a box | Update its `text`, `x` and `y`, or `width`. Keep its ID and incident arrow records. Remove `width` to restore automatic width. |
| Connect two boxes | Choose a fresh arrow ID. Add `{ "from": "claim", "to": "next" }` to `arrows` if that ordered pair is available. |
| Reverse an edge | Swap its `from` and `to` values under the same arrow ID. If the reverse edge already exists, decide which arrow to keep. |
| Delete an edge | Remove its record from `arrows`. |
| Delete a box | Remove its record from `boxes` and every arrow whose `from` or `to` matches that box ID. Clean up any child-board or legacy metadata references in the same replacement. |

- **IDs** Match `^[A-Za-z][A-Za-z0-9_-]{0,63}$`. Compare exact, case-sensitive strings.
- **Text and position** Preserve spaces and newlines. Text needs a non-whitespace character and can contain up to 32,768 Unicode code points. The box’s top-left `x` and `y` must be finite numbers from −1,000,000 through 1,000,000.
- **Layout** Optional `width` spans 16–16,384 world units. Optional `z` is a safe integer from 0 to 9,007,199,254,740,991 and defaults to 0. The app paints ascending by `z`, then ASCII ID.
- **Inline formatting** A box may include `formats`, an ordered list of disjoint ranges in its plain `text`. For example, `{"start":0,"end":4,"bold":true,"italic":true}` formats the first four UTF-16 code units. The end is exclusive. Keep each range within the string and clear of split surrogate pairs. Each range enables at least one of `bold`, `italic`, or `underline`. When rewriting text, adjust offsets for the part that moves.
- **Appearance** Boxes and arrows accept an optional `color`: `black`, `grey`, `light-violet`, `violet`, `blue`, `light-blue`, `yellow`, `orange`, `green`, `light-green`, `light-red`, or `red`. Boxes also accept `font`: `draw`, `sans`, `serif`, `mono`, or `times`. Omitted styles use the default ink and Times New Roman. Choose `times` for Times New Roman or `serif` for IBM Plex Serif. Omit `width` for a flexible box that grows with its text. Set `width` in canvas units for a fixed box with wrapping.
- **Lists** remain plain text, with indentation and `• `, positive decimal `. ` markers, or `☐ `/`☑ ` for to-dos. Inline format offsets still count the complete UTF-16 text, including markers and indentation. Indent and outdent actions move four spaces. Existing two-space indentation remains readable. The file stores plain text and optional inline format ranges. See [list editing](LIST_EDITING_GUIDE.md) for continuation, nesting, renumbering and literal-code behavior.
- **Edge validity** Both ends must exist and differ. An ordered pair can appear once. The opposite direction is a separate ordered pair.
- **Validation** Exit 0 means the CLI accepted the file. Exit 1 reports a location and what to correct. Fix the temporary file before replacing the original.

## Images

A box can show a picture instead of text. Its `image` field holds `{ "id": "<64 lowercase hex>", "w": 8064, "h": 6048 }`, where `w` and `h` are the upright pixels from when it was added, from 1 through 65,535. They set only the aspect ratio. The displayed height is `width × h / w`; without `width`, the display width is `w`. Height is never stored. The box's `text` is its label, used as alt text and plain-copy text.

The file's root `images` map holds each picture as a data URL keyed by its ID, for root, nested and detached boards alike. The app writes it **first**, so the file now **starts** with megabytes of base64. Read a board with `jq 'del(.images)' board.whiteboard`, never with `head` or `cat`.

- **Preserve both** Keep every `image` field and the whole `images` map on unrelated edits. Dropping the map destroys the pictures. Writing the edited board back without `images` keeps references with no bytes.
- **IDs** The ID is the SHA-256 of the original input bytes and never changes, even when the stored bytes do. A program that changes a picture must give it a **new ID**; otherwise the Mac that opens the board keeps showing its stored copy and can write that copy back to the file.
- **Privacy** Prohibit AI stops only the app's own chat from seeing a picture. It does not stop another program from reading the picture in the file.
- **Older apps** Older app builds and the old skill script refuse an image board with `images: unknown field; remove it`. Following that advice destroys the images; update the app instead.

## Coordinate with an open editor

- Keep the optional top-level `revision` string exactly as read. New app saves use a one-letter writer tag and a 24-digit hex hash of the canonical board. The hash covers the graph, including image IDs, and excludes embedded image bytes. It stays outside board content, undo frames, and nested boards. Older builds reject this field. Upgrade the app and writer together and use disposable copies for mixed-version testing.
- While the document is open the app keeps up to 8,192 prior snapshots or 32 MiB of compressed board data. A retained marker selects the exact common base. If a rewrite omits the marker or the base is unavailable, the app estimates changes from the last outside snapshot or opening board. An unmarked intentional revert may be treated as stale. Save from a fresh read when reverting a hand edit.
- Hand edits win simultaneous property changes. An app deletion removes the box and drops outside edits or arrows to it. An outside deletion loses to a simultaneous edit, an active editor, or a hand change in the last ten seconds. A new app edit with the same ID can restore a deleted box. Board undo includes outside changes.
- On macOS the writer stages and syncs a complete file, checks the original under a lock and atomically exchanges the files. The app checks the displaced inode before discarding it. A local extended attribute carries hashes of outside deletions and the original base of a refreshed marker across app instances. If two raw programs replace a file during the same recovery, Whiteboard preserves unexpected contents at the path shown in the save error. Use the supplied writer when possible, validate the whole document and re-read after saving. A raw program can overwrite another raw snapshot before the app sees it, or write to an old open descriptor after the exchange. Those changes cannot be reconstructed from the remaining file.
- If the board becomes invalid or disappears, the app keeps the last valid canvas. Repair or recreate the file, then use **Retry** if the app still reports a disk error.

## AI protection

Boxes and arrows may contain `"aiProtected": true` (Whiteboard 1.17 or newer). Omitted or false means AI edits are allowed. Preserve this metadata on unrelated edits and copies. Older app builds reject files containing this field.

In-app AI proposals cannot change protection flags, modify or remove protected records, change a protected node's connections, or move/resize a protected arrow's endpoints. Adding or moving an unrelated obstacle is also rejected if it would reroute or hide a protected connector. Edits to unrelated objects remain available when protected geometry is preserved. Checks run when proposing a draft and again against the current board when applying it; a visible canvas also verifies its measured geometry and zoom. Protection changed during generation is checked before staging a preview, and protecting a node also blocks older pending drafts.

Humans can continue editing protected objects. Use **Edit → Prohibit AI** / **Allow AI**, or the selection's context menu, to change protection. This is enforced for the application's AI draft workflow; it does not restrict another program's filesystem access.

Protection is local to each board. Protecting a parent access object protects its own fields and connections; it does not lock the independent subboard. Protected objects inside a subboard remain protected after its parent is deleted.

## Subboards and storage

The current file format stores nonempty subboards in a root-level `subboards` registry. An owner box identifies its child with a `subboardRef` string. Each registry record is a board with `schemaVersion: 1`, `boxes`, `arrows`, and optional legacy `trees`.

- **References** Resolve the owner’s `subboardRef` against the root registry at each level. Every entry needs exactly one parent. References must exist, form an acyclic ownership structure, and reach at most eight levels below the root. Keep existing reference strings when renaming labels or moving boxes.
- **Local IDs** A child may reuse IDs from its ancestors or siblings. Arrows and legacy tree members resolve within their own board. The same text, coordinate, width, formatting and endpoint rules apply at every level.
- **Legacy inline boards** Older files use a `subboard` object directly on the owner. The app reads this form and saves it using registry references.
- **Retain child content** Preserve the child reference when editing other owner fields. Removing an owner must preserve its child: move the owner record from `boxes` to that board’s `detached` map under the same ID, retaining its reference and registry entries. Detached owners are not rendered and cannot be arrow endpoints. Restoring the owner moves it back to `boxes`, with the child's latest contents. Nested boards use the same rule.
- **Validate the whole file** Use `npm run board:validate -- <file>` to check both the registry and each board.

### In-app Chat scope

**Control-C** opens Chat for the current root board or subboard. The application tracks the scope by document and owner-ID path internally. Each proposal uses IDs from that board and an empty operation `boardPath`. Prompts contain the assigned board’s immediate boxes and arrows. Ancestors, siblings and descendants stay outside the proposal’s scope. Deleting an owner detaches its child without changing the child's contents. Draft acceptance checks protection and merges compatible edits only within the assigned board. Each board has its own undo, redo, and version history.

## Legacy tree metadata

Older files can carry a `trees` map. These records are inert. Box coordinates determine placement, and ordinary arrows may form directed cycles, subject to the rules for self-loops and duplicate ordered edges.

- **Preserve existing records** Keep each record’s ordered `members`, anchor `x` and `y`, optional `layout` (`"tree"` or `"graph"`) and optional `offsets` on unrelated edits. A member is a local box ID and can appear in at most one record. Offsets are keyed by member ID.
- **Move or connect** Change only the relevant box coordinates or arrow endpoints. Existing metadata never controls positions, connections or grouping during normal editing.
- **Delete a member** Remove its ID from the member list and its entry from `offsets`. Remove an empty record. Leave surviving boxes and their coordinates in place.
- **Copy a complete group** Copy the record only if all of its members are copied. Remap member IDs and offset keys to their new box IDs.
