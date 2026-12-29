# macOS dictionary acceptance

Verified on macOS with the packaged Electron 45.6.1 application on 2026-12-27, production commit `c6c9242`.

## Requested behavior

While editing a text box, right-click an underlined name and choose **Add to Dictionary**. Electron learns its native misspelled word in both the persistent app dictionary and the macOS custom dictionary. Text, formatting, and board content are not rewritten.

The existing custom menu retains Copy, Cut, Paste, and its width action. The audit corrected selection capture to run after Chromium selects the clicked word; Copy now uses the word visibly selected by the native spelling context, including when a different word had been selected before the right-click. Shift+F10 retains its original menu without Add to Dictionary because macOS does not provide a native spelling context for that keyboard invocation.

## Verification

| Check | Result |
| --- | --- |
| TypeScript check | Passed. |
| `tests/unit/workspace-shell.test.ts` | 55 passed, including trusted context, stale/replayed IDs, invalid frames, and native failure. |
| `tests/e2e/spelling-dictionary.spec.ts` | Passed: real pointer context, stubbed native learning success/failure, unchanged document, preserved focus/range, pointer Copy of the visibly selected typo, ordinary-word and object menus, existing keyboard Copy. The test does not modify the OS dictionary. |
| Markdown editor context-menu Copy regression | Passed. |
| Text-width editing-menu regression | Copy, focus, range, and width restoration passed. The final grouped-undo assertion fails at line 104 because bold formatting remains after width undo. The identical test fails against the pre-feature packaged application, so this is a preexisting failure. |
| Forge package and final bundle signature verification | Passed; delivered app and archive refreshed from the audited package. |
| Native dictionary persistence smoke | Passed using the actual menu and a fresh persistent profile, then a complete app relaunch. |

Focused UI command:

```sh
WHITEBOARD_E2E_BACKGROUND=1 npx playwright test tests/e2e/spelling-dictionary.spec.ts tests/e2e/text-width-style.spec.ts tests/e2e/markdown-editor.spec.ts --grep 'native spelling contexts|editing context menu preserves|Copy from the label context menu'
```

## Native persistence proof

The temporary probe name was `zorvexalquinn`. Before testing, a fresh AppKit `NSSpellChecker` process reported that it was not learned. The real menu action was used without mocking Electron's dictionary API.

| Observation | Value |
| --- | --- |
| Native learned state before action | `false` |
| Native learned state after action, queried from a fresh process | `true` |
| App dictionary contains the name after action | `true` |
| Native learned state after a complete Whiteboard relaunch | `true` |
| App dictionary contains the name after relaunch | `true` |
| Add to Dictionary item after relaunch | Absent; the word is recognized. |
| Probe removal result | `true` |
| Native learned state after cleanup | `false` |

Only the probe name was removed during cleanup. No preexisting learned words were changed. The fresh AppKit check establishes macOS dictionary persistence; applications that use their own spelling engines and synchronization to other devices are outside this feature's scope.

[Native state output](evidence/macos-spelling-state.json)

### Menu before learning

![Add to Dictionary on the underlined name](evidence/macos-spelling-menu.png)

### After restarting Whiteboard

![The learned name has no spelling underline after relaunch](evidence/macos-spelling-relaunch.png)

## Delivered variation

- App: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_blob-46919529.app`
- Archive: `/Users/kevinboriboonsomsin/Github/whiteboard/whiteboard_blob-46919529.zip`
- Branch: `blob/46919529`

No separate IME or rapid multi-pane interaction test was run; those paths are guarded in the implementation. The native mouse flow, unchanged keyboard menu, and native persistence were exercised directly.
