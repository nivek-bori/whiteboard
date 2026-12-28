# Persistent spelling underlines

## Outcome and diagnosis

- Underline misspellings while editing and after clicking away, including loaded, pasted, and reopened text without an extra keystroke.
- Keep Add to Dictionary learning the exact chosen word in macOS and refresh all visible occurrences.
- Preserve text, formatting, selection, native undo, clipboard, and canvas interaction. No autocorrect or suggestions UI.

The delivered package was reproduced with a disposable profile: existing text has no underlines and an empty native misspelledWord; typing identical text produces native markers; committing and reopening removes them again. Session and DOM spellcheck are enabled. Editor initialization uses writeEditorText → replaceChildren, which does not trigger Chromium's typing spellcheck pass. Static labels are non-editable and never receive native markers.

Evidence: `/Users/kevinboriboonsomsin/tmp/blob/whiteboard_project/28817042-spelling/plan_spellcheck/`. Reliable general-probe.json cases are loaded, typed, and reopened, with corresponding screenshots. The exploratory loaded-after-space case replaced a selection and is not refresh evidence.

## Verified approach

- `webFrame.isWordMisspelled` works from the sandboxed preload before typing: true for mispeling/recieve, false for hello/Kevin/你好/résumé.
- CSS Custom Highlight DOM Ranges with spelling-error type and a red wavy underline render on static and editable text without changing content or selection. Whiteboard already uses this API for checked to-dos.
- `.wb-editor::spelling-error { text-decoration: none }` suppresses duplicate native painting in this Electron runtime while custom highlights remain.
- Keep `session.addWordToSpellCheckerDictionary`; it writes to macOS's native dictionary.

Use one custom underline layer, classified by the native macOS checker, across all canvas text. Keep editors spellcheck-enabled for native context information; display labels stay non-editable. No DOM wrapping, fake editable labels, subprocess, new dependency, or insert/delete-space workaround.

## Commit 1: native checks and range primitives

Files: shared/preload workspace-shell bridge, renderer rich-text helper, new focused renderer spelling utility.

1. Add a bounded checkSpelling(words) preload method calling webFrame.isWordMisspelled. Validate string arrays and retain exact case/Unicode.
2. Use Intl.Segmenter word segmentation and UTF-16 offsets. Check wordlike candidates, deduplicate repeated words, and process bounded batches rather than unbounded synchronous native calls.
3. Export a DOM Range constructor based on scanRichText so offsets map across formatting nodes without modifying document selection.
4. Record exact word, offsets, root identity, and text generation. Failure must not classify all text as erroneous.

## Commit 2: persistent decorations

Files: Canvas, renderer spelling utility, rich-label.css.

1. Mark actual text-label/editor roots with an explicit attribute; exclude images, measuring mirrors, search/filename fields, and menus.
2. Observe initial roots and child/text mutations, covering load, typing, paste, undo, commit, external updates, and editor replacement. Geometry/style-only changes must not repeat native checks; ranges follow pan/zoom/wrapping.
3. Register under one named wb-spelling Highlight. Each canvas owns/removes only its ranges so split panes coexist safely.
4. Cache word classifications by dictionary generation, check only changed text, coalesce typing updates, and reject late results for replaced roots/text. Cancel pending work and remove disconnected ranges on cleanup.
5. Pause updates during IME composition and refresh final content afterward.
6. Add red wavy highlight styling without text/background overrides or geometry changes. Suppress native editor spelling decoration to avoid duplicates. Verify coexistence with user underline and checked-to-do strike-through; set highlight priority if necessary.
7. Never rewrite editor children, wrap typos, change selection, or issue editing commands for spelling.

## Commit 3: dictionary action and invalidation

1. Hit-test custom misspelling ranges at actual context-menu client coordinates with Range.getClientRects; account for wrapping and zoom. Do not use an unrelated current selection or assume the first word.
2. Capture exact word, owner, offsets, and text generation in menu state. Offer Add to Dictionary for a marked word in editing and static-label menus, even when native misspelledWord is empty. Preserve other actions and editing selection restoration.
3. Before submission, verify the owner still exists and the same substring occupies the captured range; stale menus must not learn a different word.
4. Adapt learning IPC to accept the captured word through the existing trusted-renderer pattern. Validate sender/main frame and a bounded nonempty string without whitespace/control characters, then pass the exact word to Electron. The previous native-context-ID-only restriction cannot represent static-label actions; remove obsolete stored context state rather than adding a redundant preparation endpoint.
5. Retain native context delivery where useful for existing editing selection/menu behavior, but do not require native markers to offer learning.
6. After native success, broadcast spelling-changed to all canvases; invalidate that word and redraw every static/editing occurrence. Failure uses the existing operation error and does not hide markers optimistically.
7. Refresh dictionary generation on window focus to recognize words learned in other native apps. Dictionary download events are not macOS learned-word notifications.
8. Checking and learning must not dirty the board, change saved bytes, or consume a text undo step.

## Focused acceptance

- Open an existing board: static mispeling/recieve are visibly underlined; hello is not.
- Enter editing without typing; paste, type, commit, reopen, and relaunch: markings remain correct without extra keystrokes.
- Correct one typo: only its error disappears.
- Cover formatting-spanning words, accents/surrogate pairs, lists, wrapping, and zoom; content, geometry, styles, selection, and native undo remain intact.
- Learn a custom-marked word with empty native misspelledWord: the exact clicked word reaches the native API and all visible panes refresh.
- Cover stale menus, API failure, IME, pane cleanup, and bounded work on a larger board.
- Inspect CSS highlight ranges and native classification as well as screenshots. spellcheck=true alone is insufficient evidence.
- Run focused spelling tests, relevant existing context-menu/clipboard and inline-format regressions, and TypeScript; broaden only for new failures/concerns.
- Ordinary tests stub dictionary mutations. A real persistence smoke must use a previously-unlearned unique probe word and remove only that word afterward; disposable profiles do not isolate macOS's dictionary. Existing native API persistence evidence is in the parent scratch directory's native-smoke.json.

## Delivery

- Worktree: `/Users/kevinboriboonsomsin/.blob/worktrees/whiteboard-spellcheck-underlines`; branch: `fix/persistent-spellcheck-underlines`.
- Capture packaged editing/static screenshots and concise acceptance notes.
- Deliver `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_fix-persistent-spellcheck-underlines.app` and a matching zip.
- Native checking and CSS primitives are proven; integrated mapping, menu targeting, invalidation, and performance remain implementation acceptance work.
- Unicode segmentation may differ from Chromium's private paragraph heuristics for URLs/punctuation-heavy identifiers. Test representative text without inventing a custom dictionary. Persistence covers macOS spelling on this Mac, not separate Office dictionaries or cross-device sync.
