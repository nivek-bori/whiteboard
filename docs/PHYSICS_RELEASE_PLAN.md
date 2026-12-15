# Whiteboard 1.14 · Physics implementation and Quick switch study

This release implements section 4 of PHYSICS_AND_PANES_PLAN.md. Keep the native file list and history UI in place while the alternative navigation designs are under review.

## Work packages

1. Add the optional engine preference to the shared layout contract and profile. Existing profiles use Ranked. Settings provides Ranked and Physics, preserving the blend, the spacing and independent writes. No reset button. A switch changes geometry without saving the board or touching undo.
2. Feed each measured and ranked component into a deterministic relaxation pass after the existing seed and fan placement. Keep chains cheap. Calculate repulsion from rectangle distance, arrow tension between centers, weak component centering and rank restoration. Freeze the tick inputs before accumulating impulses. Enforce seeded order, row equality and real label widths. Retain a cap on work and return the legal seed on failure. Keep drag translation independent of solving.
3. Integrate the solver before existing spacing and component packing. Check routed geometry against the seed, reject unsafe results, score short connections and sibling spacing. Check layout caching, previews, local graph, drafts, copy and commit. Preserve file schema. Compare actual positions and performance on the examples and a private benchmark copy at multiple slider values. Investigate timing or obstacle regressions before shipping.
4. Separately derive four editable variations of design 01 in the existing design. Keep the screenshot and original screens intact. Explore vertical density, hierarchy of index versus title, and font weight. Anchor top controls and bottom action to the arc ends. Drop Navigate. Update the independent interactive sample with continuous, decelerating motion, a single settled selection, reduced-motion behavior and keyboard/search parity.
5. Verify only affected units and packaged Electron flows, typecheck, review captures and inspect the archive. Retain a rollback copy. Never interrupt an open board. Stage an updated download if the app is running.
