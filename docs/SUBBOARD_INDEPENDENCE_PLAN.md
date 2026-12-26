# Independent subwhiteboards, Zen position and pane badges

## Behaviour

- A subwhiteboard is reached through its parent object. Nothing else links the two.
- Deleting the parent keeps an open subwhiteboard pane, its chat, and its nested panes fully editable, across save and relaunch. Undoing the deletion reattaches the current contents.
- Each whiteboard has its own undo, redo, version history, named versions, restore, chat drafts and local graph.
- AI protection applies to an object's own fields and geometry. Protecting an access object does not protect its independent child board; protected objects inside that child remain protected.
- Toggling Zen keeps every object at the same screen position.
- The Command-number badge is darker and two thirds of its former size.

## Data

- `Board.detached` holds deleted owner boxes that still have a subwhiteboard, keyed by box ID at the level where they lived. The file stores them with the same `subboardRef` pointers as live owners.
- `boardAtPath` always resolves: live owner, then detached owner, then an empty board.
- `setBoardAtPath` never lets a parent edit change a subwhiteboard. `keepSubboards` retains current contents for existing boxes, detaches removed owners, and reattaches returning ones.
- Open empty children retain their former owner's label when detached. Empty detached board records survive serialization.

## History

- `HistorySession` records each board level on its own track, keyed by file path plus owner path. A level's track ignores nested contents.
- Undo, redo, restore, version list, preview and naming take a board path.
- Save As copies scoped histories; renaming moves them. Untitled workspace recovery includes scoped journal identities. Legacy root histories project their frames onto root contents and skip child-only changes during undo.

## Rendering

- `BoardView` renders both root boards and subwhiteboards. The separate `SubwindowPane` is removed.
- The canvas and version preview offset their camera by the pane body's change in top position, before paint.

## Checks

- Unit: detach, reattach, nested orphans, file round trip, independent undo, scoped draft apply.
- Packaged app: delete a parent with its pane open, edit, relaunch, undo; undo isolation; versions in a subwhiteboard; Zen position in single and split panes; badge size.
