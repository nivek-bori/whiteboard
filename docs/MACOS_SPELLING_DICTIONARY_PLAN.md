# macOS spelling dictionary from Whiteboard

## Confirmed outcome

- While editing a text box, right-click an underlined name and choose **Add to Dictionary**.
- The name is learned by macOS and remains recognized after Whiteboard restarts.
- Other applications using the macOS spelling service recognize the same learned name.
- Keep Whiteboard's existing editing context menu, its keyboard navigation, Copy/Cut/Paste, width action, and selection restoration.
- This is one PR. Do not add a spelling settings panel, app-only word list, dictionary editor, suggestions UI, or an option that disables spelling globally.

## Verified foundation

| Evidence | Consequence |
| --- | --- |
| `package.json` pins Electron 45.6.1. The installed Electron type declaration in the main checkout contains `Session.addWordToSpellCheckerDictionary`. | Use Electron's existing API; no native dependency is needed. |
| Electron's session documentation explicitly states that `addWordToSpellCheckerDictionary(word)` also writes to the OS custom dictionary on macOS and Windows. | This API satisfies the user's choice to share learned words with macOS. |
| The API returns a boolean and does not work with an in-memory session. | Preserve the app's existing persistent default session, and surface a failed addition rather than reporting success. |
| `src/main/index.ts` creates the BrowserWindow without a custom partition or disabled spellchecker. Electron enables spellchecking by default from version 9 onward. | Do not replace the spellchecker or create another session. |
| `Canvas.tsx` uses a contenteditable editor and calls `preventDefault()` for every `contextmenu`, then opens `CanvasContextMenu`. | The missing feature is in context-menu integration, rather than a custom spelling algorithm. |
| `openMenu()` captures a cloned DOM Range; `dismissMenu(true)` restores editor focus and that range. | Reuse this mechanism. Learning a word must not rewrite text or add a document undo step. |
| `workspace-shell.ts` already exposes trusted native editing commands through `WorkspaceShellBridge` and `preload-workspace-shell.ts`. | Extend this existing bridge for spelling context and the learn action. |

Sources:

- [Electron spellchecker tutorial](https://www.electronjs.org/docs/latest/tutorial/spellchecker)
- [Electron Session API](https://www.electronjs.org/docs/latest/api/session#sesaddwordtospellcheckerdictionaryword)
- [Electron context-menu event](https://www.electronjs.org/docs/latest/api/web-contents#event-context-menu)
- [Electron implementation](https://github.com/electron/electron/blob/main/shell/browser/api/electron_api_session.cc): `AddWordToSpellCheckerDictionary` invokes the platform spellchecker and the persistent custom dictionary.

## Technical gate: native context delivery

Before committing implementation, run a focused packaged-app probe against a disposable board and profile:

1. Attach a temporary `webContents` `context-menu` listener through the Electron test harness; collect only `isEditable`, `misspelledWord`, coordinates, and event count.
2. Type a clearly unknown probe word followed by a space into the real canvas editor. Right-click inside that word while the current renderer handler still calls `preventDefault()`.
3. Record whether the Electron event arrives and whether its `misspelledWord` is the clicked word. Also exercise Shift+F10 with that word selected.
4. If the event arrives, retain the current renderer menu opening and prevention. Enrich that particular menu with native spelling context, correlated to its invocation and editor.
5. If `preventDefault()` suppresses the event, allow the default context event only for the active canvas editor. Capture the existing range and location, but let the Electron context event trigger the custom menu through the preload bridge. Electron does not supply a browser-style default popup automatically; do not construct a second native menu.
6. Confirm the non-prevented path emits the native event before shipping it. Correctly spelled text must still open the existing editing menu, even when `misspelledWord` is empty.

Prefer the path established by this probe. Do not guess the word from the current text selection: a right-click can target a different word, and a selection can span multiple words. Do not introduce a second tokenization engine or manually edit macOS dictionary files.

Observed gate result: renderer prevention suppresses the Electron event. Allowing the default event while keeping the editor focused supplies the correct native word, so implementation uses step 5. Opening the custom menu before native delivery moves focus and loses the spelling context. macOS does not emit this event for Shift+F10; that shortcut keeps its original immediate menu without dictionary learning.

## Implementation plan

### Commit 1: native spelling context and guarded learning

Files:

- `src/shared/workspace-shell.ts`
- `src/preload-workspace-shell.ts`
- `src/main/workspace-shell.ts`
- `src/main/index.ts`

Changes:

1. Add a small typed spelling-context payload and two bridge operations: subscribe to native spelling contexts; request learning for the captured context ID. Include client coordinates, an invocation ID, and `misspelledWord`; include a keyboard-source flag if needed for the existing keyboard menu path.
2. Attach the Electron `context-menu` listener to each newly created workspace window. Add a specifically named attach method alongside `attachShortcuts`, rather than changing keyboard shortcut behavior.
3. Accept context only from the current window and its main frame. Capture `params.misspelledWord` directly from Electron. Forward editable contexts with an empty word too, so ordinary editing menus work on the event-driven path.
4. Keep only the latest native context in the main process. A learning request supplies its ID; the main process uses its own captured word, never a renderer-supplied replacement string.
5. Guard the invoke handler with the existing `trusted(event)` predicate. Reject unknown/stale IDs and empty words. Consume a successful action once, and clear context when a new context replaces it, the renderer navigates/crashes, or the window is destroyed.
6. Call the current window's `webContents.session.addWordToSpellCheckerDictionary(word)`. Treat `false` as a failure unless an explicit dictionary lookup establishes that this exact word was already learned. Return a small success/error result or throw an error consistent with `nativeEdit`.
7. Do not read, write, relocate, or synchronize `LocalDictionary` directly. Do not run a subprocess for the production feature.

### Commit 2: add the action to the existing editing menu

Files:

- `src/renderer/components/Canvas.tsx`
- `src/renderer/components/CanvasContextMenu.tsx`
- `src/renderer/components/canvas-context-menu.css` only if a separator requires a style

Changes:

1. Explicitly keep the canvas contenteditable spellcheck-enabled if needed for a clear contract; do not change filename/search inputs that intentionally disable spellchecking.
2. Connect the native context to the matching editor invocation, using the approach selected in the technical gate. In a workspace with several panes, only the pane containing the originating editor may open or enrich its menu.
3. Capture the menu's editor ID, range, and location before menu focus moves. Ignore a late native reply if the editor ended, another menu replaced it, a pane switched, or an IME composition is active. An empty native word must clear any previous spelling action.
4. Add **Add to Dictionary** only when the current editing menu has a nonempty native misspelled word. Place it above the existing editing actions. Retain the existing house menu, gray highlight, arrow-key movement, Escape/Tab behavior, and focus restoration.
5. On activation, capture that menu's context ID, restore the editor/range through the existing dismissal path, and invoke the guarded learning operation. Route failure through `showOperationError` while preserving all text and formatting.
6. Let Electron/macOS refresh spelling markers. Confirm the underline disappears without modifying `innerHTML`, creating a replacement text input, clearing the selection, or adding a board history item. If the platform requires an explicit recheck, investigate a spelling-only refresh and prove that it preserves content, selection, and native undo; do not ship a text rewrite workaround.
7. Leave non-editing object/arrow/blank-canvas menus on their existing path. Do not expand scope into chat, search, image-label, or settings menus in this PR.

### Commit 3: focused regression coverage and packaged evidence

Likely files:

- `tests/e2e/spelling-dictionary.spec.ts`
- The smallest unit test next to existing main-process tests, only if needed for context validation
- `docs/MACOS_SPELLING_DICTIONARY_ACCEPTANCE.md`

Use the existing Electron Playwright harness and packaged app. Tests can stub the session API to cover the ordinary UI path without teaching real words to the user's Mac. Do not add tests that merely repeat a type declaration or implementation detail.

Acceptance coverage:

| Scenario | Required result |
| --- | --- |
| Right-click the middle of an unknown name | The custom menu includes Add to Dictionary, associated with that clicked name. |
| Selection covers another word or several words | The action learns only the native misspelled word under the pointer; never the whole selection. |
| Correct word, whitespace, or non-editing canvas | Existing menu remains usable; no stale spelling action appears. |
| Keyboard menu on a selected misspelling | The original clipboard/width menu remains available and restores focus/range; Add to Dictionary is restricted to pointer invocation. |
| Learning succeeds | Text, inline formats, caret/selection, geometry, document bytes, and undo history remain unchanged. |
| Learning fails | A visible error appears; the word remains editable and other menu actions still work. |
| Stale/replayed request or wrong sender/frame | No new dictionary mutation occurs. |
| Split panes and rapidly replaced menus | The action belongs to the originating active text editor only. |
| IME composition | No disruptive menu focus or learning occurs during an unfinished composition. |
| Existing clipboard/width actions | `text-width-style.spec.ts` editing-context case and the relevant markdown-editor copy case still pass. |

Native macOS acceptance must be a separate deliberate smoke check:

1. Create a unique temporary probe word and establish that macOS has not already learned it. A separate short-lived AppKit `NSSpellChecker` query through JXA can establish OS state without changing a user's document.
2. In the packaged app, trigger **Add to Dictionary** through the real UI, without mocking the Electron API.
3. Confirm the word is accepted in a new edit and after a complete Whiteboard relaunch using the same persistent profile.
4. Query the native learned-word state from a fresh process, or verify in a fresh native text field, to distinguish macOS persistence from Chromium-only persistence. Apps with their own spelling engines are outside this guarantee.
5. Capture the actual menu and the result as direct evidence. Record the observed native result and restart result in the acceptance document.
6. Remove only the unique probe word introduced by this check, through Electron's remove-word API, and verify cleanup. Never remove or reset pre-existing learned words. A separate `--user-data-dir` does **not** isolate the macOS spelling dictionary.

Run only the focused new test plus relevant existing editing-menu/clipboard cases, and the TypeScript check. Broaden only if a failure or further code change warrants it.

## Packaging and delivery

- Work in `/Users/kevinboriboonsomsin/.blob/worktrees/whiteboard-46919529`; the main checkout is a different working branch.
- This worktree currently has no `node_modules`. Install/use dependencies in the task worktree through the project workflow; do not mutate the main checkout to build this branch.
- Use the existing Forge package command and capture evidence against the resulting `.app`.
- Deliver the branch variation as `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_<variation>.app` and a matching `.zip` in the user's app reply, following the user's packaging convention.
- The repository now has `origin` at `https://github.com/nivek-bori/whiteboard.git`; create the PR after the implementation is reviewed and packaged. Do not merge as part of this planning task.

## Remaining technical risks

- Native context delivery was verified with the packaged app: the renderer must allow the default event and retain editor focus until Electron responds. Shift+F10 retains the original menu because macOS supplies no native spelling context for it.
- Underline refresh timing is controlled by Chromium/macOS. Verify it visually and after restarting; a successful API boolean alone is insufficient proof of the requested behavior.
- macOS may cache learned words in already-open native text fields. Verify with a fresh text field/process and report that scope precisely.
- The supported promise is other apps using macOS spellchecking on this Mac. Microsoft Office custom dictionaries, browser-enhanced checkers, and cross-device/iCloud synchronization are separate systems.
- Do not add suggestions solely to exercise `dictionarySuggestions`; this request needs only learning the clicked name, and empty suggestion lists on macOS need not block it.

## Completion criteria

- Native Add to Dictionary works from Whiteboard's existing editing menu.
- The same word is demonstrably learned by macOS and survives a Whiteboard restart.
- Focus, selection, formatting, native undo, and the existing menu actions pass focused regression checks.
- A packaged variation, zip, screenshot evidence, and concise acceptance notes are available for review.
