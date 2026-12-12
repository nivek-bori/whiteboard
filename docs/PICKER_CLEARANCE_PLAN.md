# Whiteboard 1.7 implementation plan

## Selected styles

Match the colour and font sections of tldraw’s style panel using the supplied reference, upstream layout measurements and icon shapes. Use a four-column palette of circular swatches and one row of four representative typeface glyphs. Remove visible group titles and font-name labels. Keep accessible names, tooltips, keyboard focus, selected tile and mixed selection semantics. Retain the fixed text size and supported style fields.

## Tree layout

Promote Fewer crossings to the default. Preserve explicit saved preferences and the other two choices in Settings. Give the chosen tree layout a modest increase in node spacing and visible breathing room between text and attached arrows. Reuse the same arrow geometry for rendering, arrow drafts, hit testing, marquee and thumbnails. Preserve centre aiming and small segments; retain the existing clipping behaviour for ordinary ungrouped connectors. Use a disposable copy of the same 83-node graph to compare with 1.6 for box overlap, crossings, dimensions, and the shaft-to-label clearance. Check arrows passing unrelated text, and account for their clearance where feasible.

## Proposed chat behaviour

Deliver separately as design notes. Compare background changes using optimistic merging, separate preview branches, and targeted reservations; explain how conflicts, drafts, undo, deletes and tree reflow work. Provide five distinctly different chat surfaces with an example interaction and trade-off for each. Keep the running app’s chat and concurrency behaviour unchanged.

## Integration and release

Independent work streams cover the picker and tree geometry. Integration checks the full unit/filesystem and packaged Electron suites, the private comparison graph, the release signature and archive. Keep the private graph out of the distribution. Do not interrupt either existing app window.
