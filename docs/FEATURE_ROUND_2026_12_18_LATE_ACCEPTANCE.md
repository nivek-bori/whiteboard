# Whiteboard 1.19.0 acceptance

## Scope

- Tree grouping creates a separate tree for every weakly arrow-connected component, including isolated nodes. Untree works across a selection spanning multiple trees. Existing files are not silently regrouped on load.
- Physics centers each unforced direct-child family on its parent using arithmetic node centers. Shared DAG children minimize local direct-family centroid errors within clearance limits. Ranked retains its existing geometry.
- Horizontal and vertical spacing are independently adjustable and persistent. Legacy spacing initializes both axes. Distinct trees do not exert layout forces on one another.
- Live maximum jerk is 1.9 rather than 0.095; the independent acceleration ceiling is removed. Speed limiting and no-overshoot arrival remain.
- Named files autosave valid active text and formatting immediately. Writes are serialized, coalescing only in-flight generations. Document history records one completed text session; native text undo remains available while editing.
- Live previews retain stored tree coordinates. A real completed text change materializes positions; cancellation and undo-to-baseline preserve original coordinates and Redo even for imported trees.
- Newly typed or pasted label text converts `--` to `—`, preserving supported marks, caret positions and native undo. Unrelated existing text and structured object copies are not rewritten. Composition defers conversion until commit.
- Split panes carry actual titles; only a truly single-pane workspace uses the window header. Chat's internal header, Undo button and divider are removed. Composer bottom padding is 20px; draft visibility remains controllable from its row.
- Both proposed arrow-key resizing shortcuts were cancelled by the user and are absent. Existing navigation, divider and text-selection shortcuts remain.

## Wheel computation

Motion functions, timing and curvature are unchanged. React renders only structural/selection changes; moving frames update at most seven mounted rows, and stationary frames skip React and DOM changes. Listing notifications are coalesced.

Parent verification used production React with an in-memory DOM, 10,000 entries, 1000×800 viewport, synthetic 120Hz timestamps, four warmups and 16 measured repetitions:

| Matched workload | Median JS time before | After | Improvement | React renders |
| --- | ---: | ---: | ---: | ---: |
| Quiet burst: 240 steps, 54 wheel events | 1.0605ms | 0.0952ms | 11.14× | 109 → 2 |
| Moving swipes: 420 steps, 7 events | 9.2565ms | 1.6452ms | 5.63× | 392 → 16 |

Geometry, selection, hit-testing styles and RAF counts matched frame by frame. These timings exclude browser layout and paint. The requested 100× target was not reached and is not claimed.

## Verification and delivery

- Typecheck and `git diff --check` pass; 294 focused unit/file tests pass across 18 suites.
- The integration app run passed 99 of 101 checks. One assertion still expected disconnected boxes to share one tree; another sampled native resize geometry before it settled. Both were updated to the intended behavior.
- A separately reproduced imported-tree cancellation bug was fixed and its regression added. All 55 affected checks passed on the final packaged build, including live autosave, IME, formatting, external writes, history, subwindows, grouping, physics and settings.
- Navigator refresh/hit-testing, unchanged motion, caption placement, chat chrome and two-axis settings passed app checks; captured dark-mode UI was visually reviewed.
- The archive has exactly one top-level `Whiteboard.app`. ZIP integrity, the extracted bundle's signature, version 1.19.0 and launch into the canvas were verified.
- Untitled boards still need a first save location. Blank or overlong draft text never replaces the valid on-disk board. The installed app and user boards were not replaced; repository edits remain uncommitted.

Implementation plan: [Late feature round](FEATURE_ROUND_2026_12_18_LATE_PLAN.md).
