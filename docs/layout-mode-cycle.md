# Selection layout controls

## Behavior

- G and the toolbar cycle Graph → Tree → None → Graph for complete connected selections. T remains Text.
- None preserves every object and arrow and disables automatic movement of that component. Direct dragging and resizing remain available.
- The toolbar names the selected mode. The context menu offers checked Graph, Tree and None choices.
- Every touched component must be completely selected. A mixed selection displays Mixed; its first cycle selects Graph for all selected components.
- A directed cycle rejects the entire Tree conversion and highlights the actual cycle. G stays in Graph, without skipping to None.
- Mode changes are undoable and survive save, reopen, clipboard operations and component edits.

## Acceptance

- Model and runtime tests cover all three modes, atomic cycle rejection, manual positions, secondary contacts, topology edits and serialization.
- Packaged UI checks cover G, T, editable text, partial/mixed selections, checked context items, undo, manual drag and reopen.
- The delivered preview opens with controls enabled in its own persistent profile. Ordinary production builds retain their existing profile and activation policy.
- Independent review covers persistence, integration and preview isolation before delivery. No merge or global activation is included.

## Storage and preview boundary

- The unreleased v2 component enum now includes `none`. Legacy v1 validation is unchanged. Earlier experimental v2 builds reject boards containing None; use this preview or a newer build to reopen those boards.
- The exported preview carries a `tree-graph-preview` resource marker. An ordinary unmarked build retains the existing activation policy.
- A marked preview opens its own `Whiteboard Layout Preview` profile under Application Support, including browser storage. It does not import the ordinary app's workspace automatically.
- A supplied profile only enables the preview when it passes the existing temporary-profile isolation check. Opening a legacy file explicitly still uses the existing backed-up migration workflow.
- None arrows use ordinary obstacle routing. They are routed before Tree arrows so the Tree crossing-angle constraint still holds.

## Review

- Independent review covered schema, clipboard, draft merge, history, runtime transitions, collision handling, input guards and cycle rejection.
- Review found and resolved None/Tree routing order and a keyboard bypass of the draft-mask disabled state.
- Dense cold-layout convergence and performance remain separate open gates; this change does not claim to complete the entire Tree/Graph plan.

## Verified delivery — 2026-12-30

- TypeScript and `git diff --check` passed.
- 241 focused tests passed across model, routing, physics, runtime, history, clipboard and persistence boundaries.
- All 17 packaged layout/routing/migration/legacy UI checks passed together. Three additional exported-preview checks passed: ordinary first launch, creating and converting an arrow-connected group without feature flags, and refusing preview activation for a supplied non-temporary profile.
- The default preview profile did not exist before the first-launch check. Both user data and browser session data resolved to the dedicated preview profile afterward.
- Inspected the rendered toolbar and checked context-menu state in the packaged preview.
- Signed app: `/Users/kevinboriboonsomsin/tmp/blob/whiteboard/fa2a788a-2287-4c84-b3f1-3678f5baac31/artifacts/whiteboard-layout-modes.app`.
- Verified ZIP: same path with `.zip`; 120707601 bytes; SHA-256 `46ca0920150efc25bbdaacda049248f04f0c581d45b6cb050687f2190d3949a3`.
- Packaging script and screenshots are retained beside the session's artifacts. This preview is not installed over the production app, and the branch is not merged.
