# Persistent spelling underlines acceptance

The packaged app underlines native-classified misspellings in loaded static labels and active editors. Checks use CSS Highlight ranges without altering board content. Add to Dictionary also works when Chromium has not supplied native typing markers.

## Evidence

A disposable loaded board containing `mispeling recieve hello` produced exactly two ranges, `mispeling` and `recieve`, before typing and while editing. `hello` remained unmarked.

![Static loaded text](evidence/spelling-static.png)

![Editing loaded text](evidence/spelling-editing.png)

## Checks

- TypeScript check passed.
- Final audit updated the existing IPC tests for exact-word learning; workspace-shell unit tests passed (50), including trusted sender, invalid words, failed writes and same-session refresh broadcasts.
- Unicode segmentation unit tests passed (2).
- Packaged spelling e2e passed (3), covering loaded, editing, committed and reopened text, native-context-empty dictionary fallback, static exact-word dictionary action, Copy selection, failure handling and formatting-only DOM replacement.
- Persisted undo regression passed (1).
- Four text-finishing checks passed; two tree cleanup cases failed at tree/blank-draft assertions outside spelling changes and remain unresolved.
- Unique words are classified in bounded batches and cached. Pan/zoom/style attribute changes do not invoke classification; canvas cleanup removes only owned ranges.

## Delivery

`whiteboard_fix-persistent-spellcheck-underlines.app` and matching `.zip` are in `/Users/kevinboriboonsomsin/Github/whiteboard`.

The native dictionary API retains previously verified macOS persistence. Routine tests stub learning without changing the user's dictionary. Separate app dictionaries and cross-device synchronization are outside the feature.

Final production commit: 8815bae. Bundle signature verified after copying final package.
