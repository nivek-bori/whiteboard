# Independent subwhiteboards acceptance

## Build

- macOS Apple Silicon packaged application: `out/Whiteboard-darwin-arm64/Whiteboard.app`.
- `npm run typecheck`: passed.
- `npm run package`: passed.
- `codesign --verify --deep --strict`: passed.
- Download ZIP integrity check (`unzip -tq`): passed.
- Installed `/Applications/Whiteboard.app` was not replaced or stopped.

## Packaged application

18 focused scenarios passed across the final run and isolated reruns:

| Test file | Scenarios |
| --- | ---: |
| `board-history.spec.ts` | 3 |
| `chat-subboard-protection.spec.ts` | 1 |
| `chat-subboards.spec.ts` | 2 |
| `history-relaunch.spec.ts` | 2 |
| `pane-shortcuts.spec.ts` | 5 |
| `subboard-independence.spec.ts` | 2 |
| `subwindow-data.spec.ts` | 1 |
| `zen-position.spec.ts` | 1 |
| `subwindow.spec.ts`, “uses its own history” | 1 |

The deletion scenario deletes an owner, edits its child, opens and edits a grandchild while ancestors are deleted, quits, relaunches, traverses child and parent undo independently, and previews/restores a child-only named version. Restoring a parent retains the child's latest contents. The empty-child scenario verifies the title survives deletion before the child's first edit.

Zen checks assert object screen-center displacement below one CSS pixel in root, child, and version-preview panes, in both toggle directions. Badge checks verify two-thirds geometry and the darker background.

The final 17-test run initially had one fixture setup failure: shrinking the test window put its access object under the native drag strip. Explicitly fitting that fixture before opening the child corrected the setup; the isolated scenario passed. The additional existing subwindow history scenario also passed after its expectation was updated to independent history.

## Focused unit coverage

- Detached owner serialization, empty detached boards, reattachment, and nested preservation.
- Scoped undo, redo, named versions, untitled recovery, Save As, and rename, including unopened scoped histories.
- Scoped drafts and independent AI protection, with protected child geometry still enforced.
- Duplicate views of the same child, independent pane closure, scoped version bindings, and per-scope graphs.
- Legacy root histories skip frames containing only child changes.

## Evidence

- Final test log: `/tmp/codex-5db14f63-independence/final-acceptance.log`.
- Deletion, relaunch, and child-version screenshots: `/tmp/codex-5db14f63-independence/relaunch-acceptance/`.
- Zen and badge screenshots: `/tmp/codex-5db14f63-independence/final-acceptance/`.

## Limits

- Existing unrelated `tests/unit/air-frame.test.ts:41` still fails its visible-row range assertion. Its implementation and test are unchanged from the pre-round snapshot.
- Chat text and pending drafts remain session-only, matching normal whiteboards. Chat panes retain their board association across relaunch.
- No physical-device input assessment was performed for this feature round.
