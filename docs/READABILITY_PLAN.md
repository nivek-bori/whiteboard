# Whiteboard 1.9 implementation plan

## Layout and spacing

Compare the same 83-node tree at 0%, 25%, 50%, 75% and 100% structure blend. Capture the entire board and its productivity fan. Measure sibling edge-to-edge gaps, parent-to-child fan angles, drawn connector crossings, detours, blocked routes and clearance. Preserve shared-depth rows, tree anchors, fixed label sizes, individual selection, whole-tree motion and deterministic ordering.

Distribute unconstrained siblings through available space between neighbouring branch anchors. Centre a family under its parent when possible. Evaluate a bounded shortlist of horizontal arrangements using actual obstacle-routed paths. Penalize overlapping departures, crossings, excessive bends and long detours. Keep hard label separation and preserve the compact/crossings tradeoff. Use graph relationships and measured label bounds; do not special-case example text.

Add a separate Node spacing slider with visible minus and plus ends. Use a linear multiplier of 0.5 to 1.5, midpoint 1.0. Apply the same multiplier to horizontal and vertical whitespace, leaving font size and routing clearance in world units. Preserve the existing structure preference and board file compatibility. Apply the preference in the canvas, draft layer, file previews, and agent layout calculations.

## Connector geometry

Use a consistent head size at a given zoom regardless of final detour leg length. Preserve a minimum legible screen size and avoid consuming tiny connectors. Round direction changes using clearance-checked curves; route with room to turn instead of cutting a curve across an obstacle. Use the same geometry in the canvas, drafts, thumbnails, hit-testing and marquee selection. Keep the no-route indication for genuinely blocked paths.

## Draft layer and validation

Exercise the existing AI draft layer through the current package: edit request, visible preview, history, Apply, Discard, compatible concurrent edit, and undo. Include draft-only connectors in the rendering change. Test only changed behaviours and their integration. Compare successive packaged renders, correct visible issues and repeat across the blend, including the extremes of node spacing. Package and verify the signed release after visual review.
