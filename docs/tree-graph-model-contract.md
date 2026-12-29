# Whiteboard v2 model contract

## Versions and storage

- `Board` is `LegacyBoard | ActiveBoard`, discriminated by `schemaVersion`.
- `parseBoard`, `parseBoardFile`, `serializeBoard`, and `validateBoard` preserve the version. `validateActiveBoard` validates and narrows a complete v2 board.
- Subboards, including detached owners' subboards, use the root's version. `emptyBoard(version)` constructs an empty board of that version. The default is v1 during integration.
- Both versions use the `boxes`, `arrows`, `trees`, and `detached` maps. Component `x`, `y`, and optional `offsets` are compatibility fields. Box coordinates govern placement.

## Active components

- Each weakly connected group of at least two boxes has one record in `trees`. An isolated box has no component record.
- Each Tree has `layout: "tree"` and `order: { roots, children }`. Roots list every zero-indegree member. Children map non-leaf IDs to their immediate target IDs. A shared child occurs once under each parent.
- Each Graph has `layout: "graph"` and omits `order`. Directed cycles of length three or more are legal in Graphs. Both modes reject self-loops, repeated ordered edges, and reverse pairs.
- Tree cycle failures report the closed box sequence and its arrow IDs in path order.

## Model entry points

- `preflightTopology(board, edit)` accepts `{kind: "connect", id, arrow}`, `{kind: "redirect", id, from, to}`, `{kind: "remove", ids}`, and `{kind: "set-mode", id, layout}`. The last operation identifies a component ID.
- `TopologyResult` returns `{ok: true, board}` or `{ok: false, code, message, witness?}`. A successful board is an immutable update of the input. A failed edit leaves the original untouched.
- The source's pre-edit component supplies mode and ID on merge. An ordinary source inherits the destination's mode and ID. Two ordinary endpoints form Graph.
- `normalizeActiveTopology(board)` accepts final boxes and arrows with trusted reference component metadata whose members or order may be stale. Use it for induced fragments or already resolved draft changes. It rejects a merge with conflicting reference modes.
- Splits preserve the old ID on the surviving group with the smallest member ID. Retained order preserves relative order, and newly exposed entries are seeded by saved x-coordinate and ID.
- `migrateLegacyBoard(board)` returns `{board, removedEdges}`. Each removal contains `scopePath`, `arrowId`, and `reason` (`"reverse-pair"` or `"cycle"`). Call it only at explicit legacy activation. It converts every connected group to Tree and preserves box coordinates.
