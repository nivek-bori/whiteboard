# Edit a Whiteboard file

## Read the document

- Use the path of the existing `.whiteboard` file. Run the validator from the repository root with its dependencies installed.
- `boxes` maps stable IDs to text labels. Resolve an ID from the file before editing. Two boxes can display the same text and still have different IDs.
- `arrows` maps stable IDs to directed edges. Each edge stores `from` and `to` box IDs. The app derives the visible line and arrowhead from the boxes’ current layout.
- Use UTF-8 JSON. Preserve unrelated IDs, text, fields, and edges. Camera, selection, and calculated layout belong to the running app.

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
  if (Object.hasOwn(board.boxes, id) || Object.hasOwn(board.arrows, id)) {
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
| Add a box | Choose an unused ID across both maps. Add `{ "x": 80, "y": 100, "text": "Question" }` to `boxes`. |
| Rename, move, or resize a box | Update its `text`, `x` and `y`, or `width`. Keep its ID and incident arrow records. Remove `width` to restore automatic width. |
| Connect two boxes | Choose a fresh arrow ID. Add `{ "from": "claim", "to": "next" }` to `arrows` if that ordered pair is available. |
| Reverse an edge | Swap its `from` and `to` values under the same arrow ID. If the reverse edge already exists, decide which arrow to keep. |
| Delete an edge | Remove its record from `arrows`. |
| Delete a box | Remove its record from `boxes` and every arrow whose `from` or `to` matches that box ID in the same replacement. |

- **IDs** Match `^[A-Za-z][A-Za-z0-9_-]{0,63}$`. Compare exact, case-sensitive strings.
- **Text and position** Preserve spaces and newlines. Text needs a non-whitespace character and can contain up to 32,768 Unicode code points. The box’s top-left `x` and `y` must be finite numbers from −1,000,000 through 1,000,000.
- **Layout** Optional `width` spans 16–16,384 world units. Optional `z` is a safe integer from 0 to 9,007,199,254,740,991 and defaults to 0. The app paints ascending by `z`, then ASCII ID.
- **Inline formatting** A box may include `formats`, an ordered list of disjoint ranges in its plain `text`. For example, `{"start":0,"end":4,"bold":true,"italic":true}` formats the first four UTF-16 code units. The end is exclusive. Keep each range within the string and clear of split surrogate pairs. Each range enables at least one of `bold`, `italic`, or `underline`. When rewriting text, adjust offsets for the part that moves.
- **Appearance** Boxes and arrows accept an optional `color`: `black`, `grey`, `light-violet`, `violet`, `blue`, `light-blue`, `yellow`, `orange`, `green`, `light-green`, `light-red`, or `red`. Boxes also accept `font`: `draw`, `sans`, `serif`, `mono`, or `times`. Omitted styles use the default ink and Times New Roman. Explicit `serif` uses Georgia. With no `width`, the box fits its text up to the user’s local maximum auto-width. An explicit `width` overrides that preference. The active tree layout is a local application preference.
- **Edge validity** Both ends must exist and differ. An ordered pair can appear once. The opposite direction is a separate ordered pair.
- **Validation** Exit 0 means the CLI accepted the file. Exit 1 reports a location and what to correct. Fix the temporary file before replacing the original.

## Coordinate with an open editor

- Finish active app gestures and edits before replacing the document. A clean app reloads a valid changed board and keeps its camera. During local editing, the app pauses autosave to the original and offers **Save My Copy…** or **Use Disk Version**.
- Publish with a same-directory rename after validating the complete replacement and comparing the original bytes with the snapshot. A different process can still write between comparison and rename, so coordinate simultaneous edits with the person using the app.
- If the board becomes invalid or disappears, the app keeps the last valid canvas. Repair or recreate the file, then use **Retry** if the app still reports a disk error.

## Tree membership and hierarchy

A tree in `trees` records an ordered list of drawable IDs, its world-space center `x`, and the top of its first row `y`. A drawable may belong to one tree. Arrows are separate records. Internal arrows point from parent to child and must form an acyclic graph. Cross-tree and standalone arrows keep their ordinary bindings.

- Add or remove an internal arrow in the document to reflow its tree on the open canvas. A node occupies the row below its deepest parent. Visual placement depends on the selected layout. All nodes at the same longest-path depth share a top coordinate across the tree. Bent arrow paths are derived from measured object bounds. Shared children keep every incoming arrow.
- Move a whole tree in a raw JSON edit by changing its anchor. Members' stored x/y coordinates are useful fallback positions; the editor derives exact positions from this anchor, arrows and measured extents. A UI edit materializes current positions in the next committed snapshot.
- To detach a node in a raw edit, remove its ID from the membership list and preserve its last displayed position. Remove an empty group. Never place an arrow ID in the member list. Use version 1.4 or newer for grouped boards and 1.6 or newer for files containing colour or font attributes.
- The AI draft layer can propose `group-tree` and `ungroup-node` alongside the existing box and arrow operations. See [the branching fixture](../examples/field-study.whiteboard).
