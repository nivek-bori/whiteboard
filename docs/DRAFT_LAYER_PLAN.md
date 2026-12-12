# Whiteboard 1.8 implementation plan

## Draft layer lifecycle

1. Send captures the document token and committed board. The user can keep typing, dragging and saving while the agent works. An edit request produces validated operations against that snapshot and a session-local proposal. The live graph, undo history and autosave receive nothing until Apply.
2. Draw the difference in a pointer-transparent layer on the same camera as the live canvas. Use muted ink plus dashed outlines/connectors, and distinguish deletions with a strike or removal mark. Include reflow and changed relationships. Show Apply and Discard near the composer. Closing chat can hide the composer without losing the outstanding draft. Switching documents clears the proposal and conversation.
3. A follow-up revises the pending proposal against its candidate graph. The previous proposal survives a failed or stopped revision. A question can get a text reply without modifying the draft. Instruct the model to return an empty answer unless the user asks a question or requests prose; no generated acknowledgements for ordinary edit requests. Operational errors remain visible.
4. Keep history collapsed initially; a keyboard-accessible expand/collapse control reveals previous prompts and any requested answers. Never render empty assistant bubbles. Provide a visible answer for an explicit question, even with history collapsed.
5. Apply revalidates the proposal against the latest live graph. Three-way merge compatible changes by stable ID and field, preserve unrelated edits, reject incompatible writes, ID collisions, deleted endpoints, new incident edges on a deleted object, and invalid final graphs. Gate Apply on current document identity, generation/revision, external conflicts and active input at commit time. A conflict leaves the draft available for discard/revision. One successful Apply is one undoable commit. Discard only clears the preview. Stop, duplicate Apply and late IPC results must not write twice or affect a different board.

## Tree layout and routing

Keep Compact branches and Fewer crossings as endpoints. Migrate the retired Short connections preference. Offer a persisted 0–100 blend if a bounded deterministic interpolation can preserve usable clearance and ordering. For every tree, including forests, align the top edge of all nodes of equal longest-path depth. Separate successive ranks by the tallest measured label on the preceding rank and 1.10 times its former compact inter-rank gap. Keep node rectangles disjoint.

For arrows with a tree endpoint, route around every unrelated object's measured, expanded rectangle. Validate the complete path and arrowhead. Use deterministic bends when a straight connector fails. Share the routed geometry between drawing, preview, hit tests, marquee and thumbnails. If endpoints are physically sealed by overlapping obstacles and no legal route exists, omit that connector visually, preserve its graph record and indicate the obstruction. Compare on the existing 83-node private snapshot, outside the release.

## Whiteboard switcher

Use four equal grid columns. Pin the current matching board first with a two-column, two-row tile, with other cards occupying one cell each. Include the current untitled board. Keep filename filtering, Enter/Escape, lazy previews and navigation, accounting for actual tile positions. Display home-relative paths with ~ throughout cards, tooltips and descriptions. Retain real paths for file IO.

## Verification

Run targeted checks for chat/draft, layout/preferences, routing/hit-testing/minis, and catalog/switcher. Run typecheck, build, and only affected packaged Electron scenarios. Keep the signed release and source together. Preserve open app windows.
