# Background editing options

## Current behaviour

The agent already reasons asynchronously. It receives a snapshot of the board on Send. A text-only answer can return after an edit. For a proposed mutation, the app checks the document token, disk revision and local generation. A change anywhere since Send rejects the batch. An active editor gesture, draft or file conflict can also block applying it. Keeping a chat visible and safely applying its late result are separate concerns.

## Three approaches

| Approach | During inference | At completion | Benefit | Cost |
| --- | --- | --- | --- | --- |
| Optimistic merge with preconditions | Keep editing anywhere. Record stable IDs plus the fields or relationships the task depends on. | Reapply proposed operations to the latest graph. Validate that their assumptions still hold. Commit a valid batch as one undo step. Offer a focused comparison if anything conflicts. | Unrelated edits land automatically. Moving a box and renaming that same box can coexist. | Dependencies must cover meaning as well as writes. A summary based on a branch can become stale when its membership changes. |
| Draft branch with preview | The agent works on a private copy. The live board continues accepting input. | Overlay additions, moves and deletions on the current board. Accept a whole draft or a dependency-complete subset after a three-way comparison. | Good for a redesign. Review the new graph before accepting any of it. | Requires review even for simple edits. The longer a draft lives, the harder the comparison can become. |
| Reserve a selection | Give the agent a named branch or selection for the task. Show the reserved objects. All other objects remain editable. | Apply atomically inside that scope. A user can reclaim an object immediately, which pauses or cancels affected work. Release reservations on completion, cancellation or a crash. | Predictable ownership and simple conflict handling. Useful for delegated, scoped cleanup. | A reservation can interrupt a user. Cross-boundary arrows, shared children and tree reflow complicate where the boundary belongs. |

## Recommended first version

Use optimistic merging for ordinary edits and a draft overlay for conflicts or broad reorganizations.

- **Independent edits.** If the user moves Launch while the agent adds Risks beneath it, resolve Launch by ID, recompute layout from the current graph and apply the new node and arrow together.
- **Conflicting intent.** If both rename Launch, present both names. If the user deletes Launch, hold the dependent branch. Never recreate the deleted node by assumption.
- **Active input.** Treat a draft text field as locally owned. Defer commits that could move the user's active drag target or reflow its tree until pointer-up, then recheck preconditions. Let unrelated writes proceed.
- **Graph integrity.** Check endpoint existence, ID collisions, memberships, duplicate edges and DAG cycles. Apply a connected set of dependent operations atomically. Give every accepted agent transaction one undo entry on the current history.
- **Board identity and persistence.** Bind each job to the original document, observe external replacements before committing, and use the normal save/conflict path. A switch to another board must never redirect the result into it.

The five proposed chat surfaces can use the same merge policy. See [Whiteboard chat concepts](CHAT_CONCEPTS.pdf).
