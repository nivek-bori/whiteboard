# Whiteboard 1.6 implementation plan

## Layout experiments

Offer three deterministic global layout preferences in Settings. Apply the choice on change and on restart, including preview cards. Switching is a view operation and must not dirty the board or create undo entries. Continue to materialize current effective positions on subsequent edits and detach. Preserve the existing tree membership and cycle rules.

| Choice | Primary goal | Method |
| --- | --- | --- |
| Compact branches | Follow one family at a time | Pack subtrees by occupied contours, centre parents over children, and reuse empty vertical bands between independent branches. |
| Short connections | Keep connected boxes close | Use parent/child neighbour medians and alternating order/coordinate sweeps, balancing total edge length with local separation and a secondary preference for busy nodes near the centre. |
| Fewer crossings | Trace shared descendants | Order ranks by alternating barycentres and score adjacent exchanges to reduce crossings, then compact coordinates. |

All three must use measured rectangles, keep connected children below parents, allow unrelated depths to overlap vertically when horizontally disjoint, and prevent node collisions. Keep weak components local. Use bounded work and deterministic ties. On a read-only snapshot of testing.whiteboard, group the 83-node connected component for the comparison. The file also contains eight standalone objects and currently has no explicit tree group. Do not write the original or include its contents in the release. Compare actual rendered images, crossings, arrow lengths and node overlaps at matched settings.

## Selection inspector and lines

Use a compact floating style panel for selected objects. Offer twelve semantic tldraw colours in the reference order, with light/dark values. Show four fixed font choices for selected text (Draw, Sans, Serif, Mono). Colour applies to selected text and connectors. Support mixed selection and one undo step per change. Persist optional validated attributes through serialization, editing, copy/paste and previews; existing files retain their appearance. Keep the font size fixed. Measure text using the selected font.

Draw connectors as native-resolution vectors in viewport coordinates, keep a minimum legible screen stroke at distant zoom, preserve normal scale weights, round caps, endpoint clipping and accurate input geometry. Keep arrows behind boxes, selection and editors. Verify far zoom in both appearances.

## Switcher, chat and settings

Prune confirmed missing or replaced-by-directory files from recents and previews. Keep readable malformed boards discoverable with the normal fallback; distinguish transient filesystem failures. Remove action buttons from the switcher. Preserve access to New/Open via File and move Add Folder to the File menu. Keep a single integrated filename search and actionable preview cards. Typing from elsewhere in the switcher focuses search and retains the first character, including when the grid is empty. Preserve native editing, input methods, clipboard, arrow navigation, Return and Escape. Grow Settings and switcher content by approximately 10%, including typography, while keeping small windows scrollable and traffic lights clear.

Give chat a distinct neutral surface in both appearances. Clicking the composer should produce a neutral editing state without a blue outline. Retain a visible neutral focus indicator and native text selection.

## Ownership and acceptance

- Layout worker owns shared layout algorithms, geometry tests and numeric scoring. Integration owns Settings preference and threading it through the renderer, previews and relevant clipboard/Codex code.
- Style worker owns optional schema/model fields, palette, inspector, text measurement and selected-label/arrow colour integration, clipboard round trips and preview styles. Coordinate narrow edits with integration in Canvas.tsx and shared preview files.
- Switcher worker owns catalog pruning, search behaviour, responsive switcher styling and switcher tests. Integration owns the native File menu hook and parent wiring.
- Integration owns connector rendering, shared preference flow, Settings scale, chat surface, real-board review and release. Run typecheck, unit/filesystem tests and the packaged Electron suite, including new interactions. Verify the signed bundle and distributable archive. Keep the running installation alone.
