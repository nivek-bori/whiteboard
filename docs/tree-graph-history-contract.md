# Tree and Graph history contract

## Versioned tracks

| Track | v1 path key | v2 path key |
| --- | --- | --- |
| Named root | Canonical absolute file path | `v2:` + the v1 key |
| Named subboard | `scope:[<JSON canonical path>,<JSON owner path>]` | `v2:` + the v1 key |
| Untitled | Null path, UUID track and workspace recovery identity | Null path, independent UUID track and workspace recovery identity |

- All tracks use the profile's existing `board-history.sqlite`. The prefix is outside the canonical absolute-path and legacy scoped-key spaces. No existing v1 path or payload is rewritten. Untitled recovery accepts a matching board and schema version.
- A new v2 track starts with a compressed full board at distance zero and a null parent. Subsequent deltas use the existing representation within that version. Each root and subboard cursor traverses independently.
- Initializing a named v2 track copies the corresponding v1 marker rows and their frozen pose BLOBs. Copies reference the original frame IDs. Direct aliases and aliases inherited from earlier Save As operations preserve existing pane marker references. Legacy previews decode and apply their pose in v1, preserving recorded edges and coordinates. For a migrated untitled board, the copied markers use independent parentless v1 archive snapshots. Original marker and frame identities remain valid for pane references, while disposing of the original v1 history can still delete its own rows. Editable restore migrates the preview copy only.
- Save As forks the active cursor, redo, live poses and marker aliases. Binding a named or untitled v2 board over a path with v1 history copies the destination's markers, poses and aliases into the active tracks, including scopes present only in the destination. When the destination has only v1 history, a separate marker captures its pre-replacement cursor and pose. Rename moves the active binding. Untitled recovery retains its own cursor and pose. A copied v1 marker has no place in the active Undo/Redo chain.

## Isolated developer activation

- `--tree-graph-v2` enables v2 only with an explicit `--user-data-dir=<path>` whose canonical path is below the operating system's temporary directory. Without the switch and isolated profile, the app creates and edits v1 documents as before. Raw format readers remain version-preserving.
- On the isolated path, new documents and named v2 reopens use v2. An explicit v1 file open creates an active v2 candidate while retaining the accepted v1 revision and digest as the disk baseline. The app reports removed arrow IDs, scopes and reasons with the actual backup path. It leaves the original bytes in place until Save or the first accepted edit schedules persistence.
- Activation reads and hashes source bytes against the accepted revision, writes an exact copy, and uses SQLite online backup for the WAL-consistent profile history. A uniquely named private directory inside the history directory contains `source.whiteboard`, `board-history.sqlite`, and `receipt.json`. The receipt associates both copies with the accepted source path and digest. Files and directories are synced before creating active tracks.
- In-place write verifies the original digest again. A changed v1 source blocks in-place save and retains active edits. A valid v2 replacement may load through the ordinary external-change fence. Save As can write to a different destination. V1 editor and reload payloads cannot replace the active board, and a disk v1 replacement cannot downgrade it.
- Untitled workspace conversion backs up `last-workspace.json` as read and the associated SQLite history before installing active boards. It can recover newer journal edits and preserve scoped legacy marker aliases. It checks the backed-up workspace digest before writing the upgraded envelope on close. An existing embedded v2 board reopens as stored. An ordinary launch that cannot edit an embedded untitled v2 board keeps the entire prior workspace and its SQLite recovery references in place, even if the workspace also contains v1 panes. Named documents that last accepted a v2 disk revision carry that format in the workspace, so automatic reopen reports a v1 replacement without activating it.
- The existing file replacement checks the content before rename. The filesystem check and rename remain separate operations. The backup receipt preserves rollback material and does not serve as an acknowledgement ledger for later layout amendments.

## Verification and activation gates

- Focused tests cover parentless baselines, frozen legacy cycles and poses, editable restore, immutable legacy rows, independent scope traversal, recovery and binding, named and untitled Save As over legacy history, rename, exact source copies, WAL backup, and source conflicts.
- A scratch verification ran the original history reader and v1 validator from baseline `91a91f1` on a profile shared with the new implementation. The original code reopened and modified v1 history after a v2 write. The v2 cursor and named marker survived the old writer.
- Production activation remains deferred. Only the isolated developer launch can migrate fixtures or edit and reopen v2 files. The packaged flow opens a legacy cycle, checks the exact backup, saves and reopens v2, previews the original v1 version, then restores its converted copy.
