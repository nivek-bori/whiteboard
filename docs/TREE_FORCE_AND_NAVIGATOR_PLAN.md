# Tree Force and Navigator Plan

## Navigator
- Reduce the arc's horizontal reach while keeping its endpoints flush with the window edge; preserve legible labels and confirmation controls.
- Reduce wheel speed and momentum, and strengthen the final snap without oscillation or rapid flashing. Preserve keyboard navigation and reduced-motion behavior.

## Tree model and movement
- Store an optional per-member offset vector on each tree; old boards without offsets remain valid. Keep offsets independent of the tree anchor and preserve them through serialization, clipboard operations, undo, tree edits, and whole-tree translation.
- Dragging a proper subset of a tree changes only those members' offset vectors by the shared drag delta. Dragging every member translates the tree anchor without modifying offsets. Moving an unrelated box remains unchanged. Respect coordinate limits and handle mixed selections.
- Interpret offsets as directional forces, not absolute positions: a node's final placement is determined by offset force, attraction to its layout position, repulsion, and the deadband. Use the same semantics in persisted placement and live animation.
- Do not couple ordinary node motion to connected neighbors via live springs; all nodes have equal mass and independent attraction to their own reference positions. Collision and arrow avoidance may still move nearby nodes when necessary.
- Use overdamped, capped, frame-rate-aware motion, attenuated as the remaining force falls; stop under a configurable force threshold without replacing the settled pose with the reference layout. Avoid abrupt separation, overshoot, and bounce wherever feasible.
- Keep computation bounded for dense or oversized trees and respect reduced motion and Ranked mode.

## Settings
- Add five independently persisted, bounded Physics controls: tree-position attraction, node repulsion, arrow repulsion, minimum moving force, and offset force. Existing preferences continue to load with defaults, partial changes preserve other settings, and invalid settings are rejected.
- Wire the resolved settings into placement and live motion, invalidate cached geometry when relevant settings change, and expose accessible sliders using existing settings conventions. Do not add reset buttons.

## Verification
- Run only relevant unit tests for navigator motion, tree solver, tree operations/schema and clipboard, and layout preferences. Cover partial and whole-tree drags, persisted offsets and undo, force controls and deadband, non-oscillating slowdown, bounded work, cache invalidation, and legacy data.
- Run focused packaged-app tests only if feasible without interrupting the user's work; use the isolated background profile. Report any verification that remains incomplete.
