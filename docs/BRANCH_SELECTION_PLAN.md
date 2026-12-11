# Whiteboard 1.5 — branching trees, pointer selection, quiet chat

## Layout

Use the supplied example’s wide branching silhouette: independent families occupy separate horizontal spans, sibling subtrees sit together, and a parent sits over its descendants. Continue to compute each rank from its deepest parent. Shared children appear once. Use actual non-arrow drawable bounds, stable layout order, and enough horizontal clearance for wide labels and vertical clearance for fan-out. Prefer central positions for high-child-count siblings where branch cohesion allows. A new edge may change placement; repeated layouts with the same inputs must agree. Handle disconnected components, very deep chains, cycles, undo and existing documents. Remove rank lines entirely from the main canvas and switcher previews. Keep arrows and labels in the existing board style; the screenshot is the spacing reference.

## Pointer and keyboard

Use the Select pointer (V) for two-finger trackpad panning and primary-button drag selection. Keep pinch-to-zoom and Space-drag panning. Dragging an object still moves it, including its tree. Remove the separate Hand button. Dragging empty canvas beyond the existing screen-space drag threshold shows a light selection rectangle. On release, select every intersected label or visible arrow segment/arrowhead, including partial and edge contact, in every drag direction. Hit-test in world coordinates after pan and zoom. A blank click clears selection, Shift-drag adds to the starting selection, and Escape or pointer cancellation restores it. Text editing and chat keep their normal pointer behavior.

Cmd+T invokes the same Tree/Untree command as the context menu on the current selection. Mixed or separate groups can be combined; selected members already in one group can be released. Ignore the command on an empty selection, in text inputs and in other screens. Show it in Settings and keep it rebindable with existing collision detection and migration.

## Chat

The empty, connected sidebar has no product heading, connection badge, greeting, placeholder sentence, or visible author branding. Keep an accessible composer and the essential chat controls. Use neutral names for chat controls and assistant replies throughout the workspace. While probing, keep the empty pane quiet. On a confirmed connection failure display **Error: no Codex connection** once in the chat. Connection configuration and detailed diagnostics remain in Settings. Keep Send/Stop, actual chat responses, editing error feedback, board edits and undo functional.

## Delivery gates

1. Implement independent tree, canvas gesture and chat work. Integrate native menu/shortcut routing.
2. Test ordinary branching, independent subtrees, uneven label widths, shared children, stable ordering and line-free previews.
3. Exercise overlap selection, additive selection, cancellation, tree movement, trackpad scroll, zoom, Cmd+T, and chat with connected and missing providers in the packaged app.
4. Review Light and Dark screenshots against the reference, run the complete suite, then update the macOS build and download. Preserve open user documents.
