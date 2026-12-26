# Whiteboard 1.28 verification

## Behavior

- A vertical splitter's body and matching header continuation share hover, keyboard-focus and captured-drag feedback, reaching the top of the application. Lower nested dividers do not highlight unrelated panes. Pointer release outside a clamped divider now clears stale hover/focus feedback.
- Wheel zoom uses half the previous logarithmic coefficient and the exact scale^1.3 incremental flow. Sensitivity grows with zoom level; the three-detent input cap and 5–400% scale limits remain. Inverse motion and partitioned input agree away from caps.
- Modifiers no longer suppress scrolling. Precise scroll pans, detented wheel zooms, and Ctrl-wheel retains Chromium's pinch interpretation. Shift-horizontal input also navigates the file wheel.
- Pinch keeps continuous fractional deltas and applies a 1.15 response gain without a dead zone. Native Chromium's synthesized 0.1% pinch was verified, including inverse motion, pointer anchor and unchanged browser page scale.
- File-wheel keyboard duration is the previous duration divided by 1.2, approximately 667 ms for one row, with smooth-in/smooth-out easing. Wheel following is capped at 12 rows/second. After 50 ms quiet, remaining travel is quartered, velocity halves and exponential decay doubles; release following caps at 6 rows/second. No final row snap or predicted future path.
- Control-Z fits the selection at 85% of the previous target scale, centered with more padding. A 200 ms smooth-in/smooth-out animation is interruptible by camera input, object gestures, document changes and repeated fitting. Reduced motion is immediate; Command-Z still undoes edits.

## Verification

- Typecheck and whitespace checks passed.
- 87 focused unit tests across navigation, navigator motion/frame and pane layout passed. Worker totals overlap and are not added.
- 36 distinct packaged Electron scenarios passed across pane splitter feedback, selected-object fit, modified wheel/pinch navigation, Local Graph, Version Preview, and file navigator behavior.
- The first run passed 33 scenarios. It exposed stale splitter feedback after a captured release, which was fixed and both splitter scenarios rerun. The pinch fixture's large gesture was reduced to avoid the 400% clamp while retaining its 0.1% check. The Local Graph keyboard-focus fixture uses linked free boxes and explicitly establishes its post-split camera; it no longer depends on tree settling or an intermediate camera.
- Reviewed the full-height and nested splitter screenshots. The blue continuation reaches y=0 and lines remain aligned after pane scrolling.
- Controlled wheel model: a one-row isolated input settles in 183 ms versus 404 ms previously; a 0.4-row input settles in 158 ms versus 345 ms. Actual travel is intentionally shorter after release. These are model measurements, not physical-device measurements.

## Limitations

Physical trackpad feel was not measured. DOM wheel input has no reliable finger-lift signal here, so release is inferred after 50 ms without events. Device classification still uses Chromium tick patterns and timing; ambiguous smooth mice or isolated detent-like trackpad events retain the documented limitations. Local Graph pointer anchoring remains constrained by its native scroll bounds.

## Release

Version 1.28.0. One Whiteboard.app plus standard macOS resource metadata in the ZIP. Original and extracted signatures, archive integrity and isolated extracted-app launch passed. Size: 121,871,788 bytes. SHA-256: `a96da5c797b8fd25aa390394d244436af25caef2abea8b7d3394ef93ebb6c6c2`.

The existing download item is updated. Installed app and user boards were not replaced; no commit was made.
