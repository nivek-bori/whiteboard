# Whiteboard command repeat

## Contract

- Whiteboard only: process held Undo/Redo and naturally repeatable workspace commands at the OS-supplied repeat cadence; do not change typing, Delete, system preferences, or initial repeat delay.
- No PR. Package `whiteboard_command-repeat.app` and its zip on `fix/command-repeat`.
- No new production comments, dependencies, timers, or synthetic input.

## Evidence

- `workspace-shell.ts:attachShortcuts` consumes workspace shortcuts then rejects every `isAutoRepeat` event.
- Undo/Redo bypass this handler and use native menu accelerators calling `index.ts:sendEdit`.
- `sendEdit` preserves focused-pane identity. `App.tsx:onEdit` routes to native text editing or canvas history while honoring shortcut recording and Typewriter restrictions.
- History steps already serialize through `queueFileAction`; no explicit repeat throttle was found. Renderer acknowledgments and disk observation can limit completed-action throughput.
- Native menu delay and physical held-key speed are unmeasured. The fix guarantees dispatch per incoming repeat, not a measured hardware speedup.

## Implementation

1. Add a required history callback `(action: 'undo' | 'redo') => void` as the third `attachShortcuts` parameter. Pass existing `sendEdit` at the production call site.
2. After recording/composition guards and chord normalization, intercept exactly `CommandOrControl+Z` and `CommandOrControl+Shift+Z`. Prevent default, call the history callback for initial and repeated keydowns, and return.
3. Preserve the menu items and their click handlers. Preventing the native event suppresses both renderer keydown and matching menu execution, avoiding duplicate history steps.
4. Keep macOS Control-Z available for Fit Selection; do not use a broad key-only matcher.
5. Allow auto-repeat for resolved `zoom-in`, `zoom-out`, and `duplicate` workspace actions, including remapped bindings. Keep all other actions single-shot, including toggles, New, close-pane, and dialogs.
6. Leave clipboard repeats unchanged: asynchronous paste ordering requires separate verification beyond this narrow fix.

## Verification

- Update `workspace-shell.test.ts` call sites with a history spy. Assert initial plus repeated Undo/Redo invokes it exactly once per event and consumes each event.
- Assert recording, composition, keyup, Alt combinations, and macOS Control-Z never dispatch history.
- Update existing Typewriter projection assertions because history is now intercepted; renderer Typewriter guards must remain intact.
- Assert default/remapped zoom and duplicate repeat; toggles, Settings, close-pane, and New remain single-shot. Typing, Backspace, and Delete pass through.
- Run this unit suite and typecheck.
- Parent: package, then run focused native-input Electron acceptance with initial and `isAutoRepeat` keydowns at 33 ms intervals, keyup, exact undo/redo counts, native text undo, and Typewriter protection. Existing Mac KeyRepeat=2 suggests 33 ms, but synthetic events are not physical keyboard proof.
- Keep screenshots and event/count timing evidence; do not claim unmeasured physical speed parity.

## Delivery

- Existing Electron Forge package/signature hook; copy bundle and zip to repository variation paths.
- No PR or merge. Audit the narrow diff and report test evidence and physical-keyboard verification limitation.
