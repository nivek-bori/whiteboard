# Whiteboard 1.27 verification

## Behavior

- Navigator wheel input uses a bounded fractional target and a 65 ms frame-rate-independent exponential follow. No predicted trajectory, inertia projection or final row snap. Nearest displayed row is selected. Reduced motion applies input directly. Keyboard duration is doubled: 800 ms per single row, up to 2.7 seconds for larger jumps.
- Shift object dragging uses whichever absolute displacement is larger, changing between horizontal and vertical as the pointer moves. Snapping cannot add displacement on the other axis. Stationary Shift changes update the gesture. Selected tree/graph nodes remain pinned to the constrained pointer; their groups keep existing anchor and force rules.
- Escape saves and exits existing, new and linked text edits. Empty text still deletes the object on finishing. Invalid text remains open; explicit Cancel Edit can restore the editing baseline. Durable per-input undo and autosave remain intact.
- Control-Z fits selected boxes and arrow geometry. Empty selection does nothing. Command-Z remains undo; active text editors keep their native text behavior.
- Command-1 through Command-9 activates panes top to bottom within each left-to-right column. Command held alone for 500 ms shows centered badges. Releasing Command, blurring, or invoking another shortcut dismisses them. Switching finishes the current valid board edit first. Existing custom bindings displaced by reserved pane numbers migrate individually, preserving unrelated shortcuts.
- Left/right placement uses quarter-width requests in outer-quarter zones and half-width requests in middle zones. Top/bottom remain half height. Preview and committed placement share the same ratio and minimum-size clamp, including moving existing panes. Existing replace-versus-Shift-split behavior remains.
- White saving/unsaved dot appears to the right of zoom, driven by actual document state, including dirty untitled boards. Idle hides it. Equal zoom left and bottom insets use 1.25vmin, clamped to 6–18 pixels. Toolbar spacing remains height-based.

## Checks

- TypeScript and whitespace checks passed.
- 151 focused unit tests across navigator motion/frame, pane layout/shortcuts, native workspace bindings, gestures and snapping passed.
- 51 packaged scenarios passed across navigation, pane placement, axis dragging, selection fitting, Escape commits, text finishing, live autosave, save indicators and responsive bottom spacing. The initial run had one old title test assuming a half-width pane; its assertion now applies the existing physical-width exception in quarter panes and passes on the same build.
- Six additional packaged scenarios passed for native pane-number order, held-Command timing/dismissal, edit completion before switching, quarter/half preview geometry and moving existing panes. Two geometry assertions now await the resize observer before comparing exact final bounds. Total: 57 distinct packaged scenarios passed. The Command badge screenshot was visually reviewed against the supplied reference.
- Original and extracted signatures, ZIP integrity and isolated extracted-app launch passed.

## Release

Version 1.27.0. ZIP contains one Whiteboard.app and standard macOS resource metadata. Size: 121,870,937 bytes; SHA-256: `b14b208d8f3e8a416ae77642c6b77231dff0402c46ddf2a8b75cd8d20785bc40`. Delivered through the existing Whiteboard download item. Installed app and user boards were not replaced; no commit was made.
