# Whiteboard 1.26 verification

## Delivered behavior

- Relevant Chat answers propose board additions by default. Explicit Chat-only instructions and protected objects remain respected; proposals still require Accept. Reference labels and web content cannot supply edit authorization.
- Every valid text input is journaled, with at least 1,000 steps preserved across quits. Named history remains unbounded. Native editing retains its usual undo grouping while the editor is open; board history retains individual input states after finishing or reopening.
- Untitled boards retained with Keep in Workspace preserve their own undo/redo journals. Recovery validates the saved snapshot and resumes the live journal cursor and board together, including after an interrupted session.
- Automatic versions run hourly or after 200 edits, with one current-state catch-up on overdue opening/resume. Undo-only changes qualify; identical content and pose-only movement do not create duplicate checkpoints.
- Failed history binding prevents save-and-close from discarding the journal. Save As and rename preserve exact open version references, including markers sharing a frame but holding different poses.
- Tree is absent from the native menu. Command-T and the canvas context menu cycle ungrouped → Tree → Graph → ungrouped. Selecting any member cycles the entire group. Mixed selections advance independently; arrows remain intact. Isolated loose nodes remain loose; cyclic loose selections can be grouped directly as Graphs.
- Tree/Graph mode is saved per group and survives clipboard, history, nested boards, splitting and relaunch. Legacy groups inherit Default layout. New saved layout fields require Whiteboard 1.26 or newer.
- Motion limits are speed 930, acceleration 2700 and jerk 21000, with damping 17. The controlled solver study improved 104-node Graph→Tree settling from 11.250 to 10.317 seconds and clear Graph release from 0.858 to 0.800 seconds. These are solver measurements, not a claim that every interaction is faster. See TREE_PHYSICS_TUNING_RESULTS.md.

## Verification

- TypeScript and whitespace checks passed.
- Combined focused unit/file run: 338 tests across 12 suites passed. Worker totals overlap and are not summed.
- All 47 distinct packaged scenarios passed. The initial run passed 43; four stale tests were corrected and passed on the same build. Corrections cover per-input cancellation history, the per-group cycle warning, fitting moved Graph nodes before editing, and checking committed connector clearance against settled geometry instead of a pre-enrollment preview path.
- Verified packaged flows include per-keystroke Undo/Redo across quits, retained untitled history after forced exit, hourly catch-up, Save As version restore/relaunch, board-first AI with Accept/Chat-only, mixed-mode cycling, cyclic Graphs under Ranked, clipboard, and settled poses.
- Reviewed packaged field-study screenshots. Separate solver measurements verify exact drag pins, bounded momentum, overlap-free valid transitions and unchanged warm-reopen poses.

## Release

Version 1.26.0. The staged ZIP contains one Whiteboard.app plus standard macOS resource metadata. Original and extracted signatures, archive integrity and isolated extracted launch passed. Size: 121,869,119 bytes. SHA-256: `9c74a39670014eebe101f173a325e4dda6611ba7aa049d9e05ecfd78a04d044e`.

The installed app and user boards were not replaced. No commit was made. The verified ZIP is delivered through the existing Whiteboard download item.
