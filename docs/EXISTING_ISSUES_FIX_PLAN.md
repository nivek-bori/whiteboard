# Existing issues: focused fix and validation plan

## Scope and ownership

- Work on `fix/existing-issues`; preserve other agents' changes, all user boards, and unrelated `.tree-reference*` scratch directories. No reverts, broad cleanup, new algorithms, architecture changes, or code comments.
- Merged image-support worktree/branch and `whiteboard_image-support.app` / `.zip` cleanup is already complete; verify absence without repeating destructive cleanup.
- This planning task changes only this document. Implementation, testing, packaging, installation, commits, and merge belong to the parent/implementation worker.

| Owned file | Planned change |
| --- | --- |
| `tests/unit/air-frame.test.ts` | Correct compact range; assert four-slot visibility and selection invariants. |
| `src/renderer/components/Canvas.tsx` | Remove redundant renderer history-in-flight suppression. |
| `tests/e2e/canvas.spec.ts` | Retain cancellation regression; correct rendered endpoint assertions and capture proof. |
| `tests/e2e/rapid-history.spec.ts` (new) | Deterministic rapid undo/undo, redo/redo, and mixed-direction coverage. |
| `docs/EXISTING_ISSUES_FIX_PLAN.md` | Record scoped implementation and acceptance gates. |

Implementer A owns `src/renderer/components/Canvas.tsx` and the new `tests/e2e/rapid-history.spec.ts`. Implementer B owns `tests/unit/air-frame.test.ts` and `tests/e2e/canvas.spec.ts`. Parent owns integration, final validation, packaging, and release. Production scope is strictly removal of `historyInFlight`; no new queue or algorithms.

Read-only integration references: `src/renderer/components/PaneWorkspace.tsx`, `src/main/index.ts`, `src/shared/commands.ts`, `src/shared/geometry.ts`, `src/renderer/components/air-frame.ts`, `src/renderer/components/air-motion.ts`, and `tests/e2e/desktop.ts`.

## 1. Compact wheel expectation

- For position approximately `9.13695884` and four slots, `round(position - (4 - 1) / 2) = 8`; the exclusive range is `[8, 12)`, not `[7, 11)`.
- Assert `compact.slots === 4`, `end - start === 4`, visible row indices `[8, 9, 10, 11]`, and `activeIndex === 9` within that range.
- Compare rendered-row membership with `visibleAirRows`; retain finite geometry and verify positive visibility for these rows and an interactive selected row.
- After settling, assert the same range and selected item with `moving: false`. Preserve existing boundary coverage: ranges may contain fewer than four rows near list ends.
- Change the test only; the existing presentation formula is correct.

## 2. Preserve rapid history inputs

- Remove `historyInFlight` at `Canvas.tsx`'s ref declaration, input guard, assignment, and `finally` reset. Retain `onHistoryStep(action).catch(showOperationError)` and existing menu/error handling.
- Keep native text-editor routing and all gesture, composition, draft, inactive/inert pane, shortcut-recording, workspace-control, and typewriter guards.
- Reuse the existing path: `PaneWorkspace` submits token/direction/path immediately; the main handler captures the source and queues through `queueFileAction`, including file open/close, with per-request error handling. Do not introduce a second renderer queue or callbacks that resolve document identity later.
- Add deterministic tests that hold the first history operation, deliver a second keyboard command while it is pending, then release it. Cover undo/undo, redo/redo, and mixed direction ordering; assert exact board identities and final history state, not only counts.
- Gate through public Electron APIs: temporarily withhold the first `webContents.send` on `boards:editor` whose payload action is `finish`, then forward it. Release within the five-second renderer-response timeout and restore/release in `try/finally`. No private `_invokeHandlers`, frozen preload mutation, production test hooks, or fixed sleeps. The worker owns the precise fixture implementation.
- Document-switch and failure regressions are optional only if a concise existing seam covers a concrete risk. The main queue, captured document identity, and per-request failure semantics remain unchanged; do not expand the fixture or production scope to add these cases.
- Keep the chain deletion test's rapid second undo. Duplicate connections and canceled connections/moves must still add no history; restore original IDs, redo deletion, then undo twice to one arrow. Do not hide the dropped-input bug by adding a wait between shortcuts.

## 3. Correct endpoint assertions using confirmed runtime evidence

- Parent's completed runtime probe located the failure at crossover, not resize. Initial placement, text reflow, and resize all produced straight, correctly attached arrows. No production geometry bug was found; do not repeat the investigation or modify geometry/layout code.
- Crossover shaft: `M671.4988 390 L562.6094 277.8062 Q562.6094 270.9392 556.0799 273.0657 L541.5078 277.8116`, followed by a separate `M` arrowhead subpath. Source rectangle `(x, y, width, height)` is `(650, 390, 200.21875, 161.992)`; target is `(490, 270, 51.5078, 32.3984)`.
- True start `(671.4988, 390)` lies on the source top border; true end `(541.5078, 277.8116)` lies on the target right border. The first four numbers instead select an intermediate bend as the target endpoint. Global center collinearity is invalid for this bent route, explaining the false residual of approximately `35.6`.
- Update the test to extract the first shaft subpath's start and final endpoint, excluding the arrowhead subpath and curve control points. Use the commands actually emitted by this renderer; do not build a general SVG parser or change routing to satisfy the assertion.
- Transform both shaft endpoints through the path's screen CTM. At initial placement, text reflow, resize, and crossover, assert each endpoint lies on its corresponding current rectangle border and within its bounds using the existing `0.15`-pixel tolerance. Wait on observable completed geometry when necessary; do not relax tolerance to mask stale layout.
- For the first three stages, explicitly assert a direct shaft and retain both center-line collinearity and border checks. At final crossover, assert the bent shaft remains present and check its true endpoints against the borders; do not require global collinearity or straighten the route. Preserve the `0.15`-pixel tolerance throughout.
- Preserve persisted arrow identities/references. Rename the general test to describe border attachment rather than universal collinearity; the existing stages provide both direct and bent coverage without a new routing fixture or production change.

## Validation and runtime proof

1. Follow the two implementer scopes above. Reuse the parent's completed runtime probe as baseline evidence; final-package validation remains required.
2. Run `npm run typecheck` and `npm test -- tests/unit/air-frame.test.ts tests/unit/air-motion.test.ts` after edits. Shared/main history and production geometry remain unchanged; no unrelated unit suites are required.
3. Once final source changes are complete, run `npm run package` once. The existing Forge hook signs and verifies the arm64 bundle. Do not rebuild for staging or zip creation. If final runtime checks require another source correction, the prior package is no longer final: fix, rebuild, and validate before release.
4. Against that final package, run `npm run test:e2e -- tests/e2e/canvas.spec.ts tests/e2e/rapid-history.spec.ts tests/e2e/persistent-text-undo.spec.ts`. Use isolated temporary boards/profiles and coordinate desktop focus with other agents. No Air panes run is needed: the wheel change corrects only a stale unit expectation, with no UI change.
5. Retain runtime screenshots via Playwright output paths: restored chain, result of rapid undo/redo, and endpoints after reflow/resize/crossover (including a bent route). Pair screenshots with assertions/diagnostic data; pictures alone do not prove request ordering or subpixel attachment.
6. Acceptance: all three original failures pass, deterministic undo/undo, redo/redo, and mixed-direction held-request regressions pass, cancellation adds no history, persistent text undo remains correct, and no unexpected renderer errors occur. Record commands, results, screenshots, and any optional cases not exercised in the final handoff.

## Release handoff after acceptance

- Stage the verified bundle as `/Users/kevinboriboonsomsin/tmp/blob/whiteboard_project/whiteboard.app` and its matching archive as `/Users/kevinboriboonsomsin/tmp/blob/whiteboard_project/whiteboard.zip`. Produce the zip from that staged bundle with macOS bundle-preserving tooling; verify archive contents and signature. These are the single final app/zip deliverable pair; `out/` remains build output, not another release pair.
- Update `/Applications/Whiteboard.app` from the same verified bundle only after checking it is not running. If running, defer installation and report that condition; do not terminate the user's app or overwrite a live bundle. Never touch its boards or profile.
- Review the scoped diff and stage only owned changes. Parent commits and merges `fix/existing-issues` into `main` after verification, preserving unrelated work; verify the merge before deleting that temporary branch. No branch deletion before its changes are safely merged, no force reset, and no deletion of scratch worktrees.
- Verify the staged app/zip correspond to the tested source, the merged image-support duplicates remain absent, and all user boards and unrelated scratch files remain intact. Final handoff names the release pair, test evidence, merge result, and installation status.
