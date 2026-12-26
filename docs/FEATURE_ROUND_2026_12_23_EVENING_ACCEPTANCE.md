# Whiteboard evening acceptance — 2026-12-23

## Scope

See [implementation plan](FEATURE_ROUND_2026_12_23_EVENING_PLAN.md). The final user correction removes the proposed a/b settings; only the mouse-wheel exponent above 100% changes. Tests use isolated temporary profiles and a local fixture CLI, never a live model request or the user's installed application.

## Unit and persistence checks

| Check | Result |
| --- | --- |
| TypeScript `npm run typecheck` | Passed after integration |
| List editing, navigation, Markdown paste, inline formatting | 59 tests passed |
| AI protection, ordinary connector routing, clipboard, history, board, commands, draft merge, gestures, geometry, Local Graph, marquee, nested merge, selection, snapping, proposals, board files and history sessions | 296 tests passed in 17 files |
| Chat orchestration, web activity, sidebar model, document targeting/replacement/subwindows/workspace, pane layout, shortcut migration, titles, workspace persistence | 207 tests passed in 11 files; one additional source-close regression passed afterward |
| `git diff --check` | Passed |

## Packaged checks

Initial packaged checks proved isolated root and child prompts/drafts, concurrent application preserving the sibling's edits, full recursive path strings, flush pane geometry, all twelve todo colors with faint strike, and dark-only settings. Native shortcut tests use Electron `sendInputEvent`: browser-synthesized Control+C does not exercise Electron's accelerator path.

A native editor regression inserted an extra trailing space on the preceding line during a four-space indent. The insertion now uses raw spaces for a whitespace-only insertion instead of wrapping that insertion in an outer span; non-whitespace and formatted replacements retain their existing native transaction. The final packaged regression run records the corrected behavior below.

## Final packaged results

All 53 selected scenarios passed across the initial run and focused corrections. The initial 53-case run passed 43; the failures were resolved by the native lost-pointer-capture fix and test updates for the new full-path captions, Control+C accelerator, dark divider color, native title-control reservation, and existing inactive-selection/draft-preview behavior.

- Full selected run: `WHITEBOARD_E2E_BACKGROUND=1 npx playwright test tests/e2e/{evening-refinements,lists,lists-clipboard,canvas-navigation,appearance,subwindow-data,subwindow,chat-subboards,chat-subboard-protection,pane-zones,quarter-panes,divider-highlight,workspace-relaunch,branch-selection}.spec.ts --workers=1`.
- Pane corrections: 8/8 in `subwindow.spec.ts` and `divider-highlight.spec.ts`.
- Narrow title and measured protected-connector checks: 1/1 each.
- Final rebuilt package: 15/15 across `canvas-navigation.spec.ts`, `workspace-relaunch.spec.ts`, and `evening-refinements.spec.ts`.
- Final typecheck, whitespace check, and `codesign --verify --deep --strict` passed.
- Archive contains one `Whiteboard.app`, built for macOS Apple Silicon. No app installation or running-user-app replacement occurred.

## Direct visual evidence

- Recursive paths and flush captions: `/tmp/codex-5db14f63-refinements/final-results/evening-refinements-recurs-be896-tions-touch-their-pane-tops/recursive-paths.png`.
- Independent parent/child chats and applied edits: `/tmp/codex-5db14f63-refinements/final-results/evening-refinements-root-a-e751a-t-drafts-and-composer-state/independent-chats.png`.
- Every palette color with checked and unchecked todos: `/tmp/codex-5db14f63-refinements/final-results/evening-refinements-list-p-7fe87--checked-colors-are-derived/checked-todo-colors.png`.

The Electron list checks also prove one-step marker selection, native clipboard text, four-space indentation, exact undo, and checked decorations that never become saved format marks. The screenshots alone do not prove those keyboard contracts.

## Limits

Physical mouse/trackpad feel has not been measured. Automated wheel checks exercise normalized Electron input and Chromium pinch gestures. Chat service behavior is checked with a local fixture provider. Historical tree metadata remains readable as inert compatibility data; no runtime tree layout or physics remains.
