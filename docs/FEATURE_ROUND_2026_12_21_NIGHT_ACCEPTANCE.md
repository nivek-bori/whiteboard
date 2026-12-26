# Whiteboard 1.24 — text, panes and guided trees

## Text and panes

- Native rich editing distinguishes Chromium's terminal caret filler from authored line breaks. Exact line-break, native undo/redo, formatting and empty-edit checks pass in the packaged app.
- Finishing an empty existing label removes it and incident arrows through the shared topology transaction. One Undo restores the original label and connections. Empty new/linked drafts leave no objects; Escape restores the editing baseline.
- Visible and native window titles omit the final `.whiteboard` suffix and Edited indicator. Chat captions use `Chat: {title}`. Titles reserve 25 graphemes when physical space permits, while retaining the 20% width target and existing single/split title placement.
- Vertical dividers that reach the pane stage's top extend visually through the application header. Nested dividers remain scoped to their split. The header extension does not intercept native drag controls or buttons.
- Pane/header fades are 24px with eased opacity stops and a shared animated hover color. The zoom chip has 8px by 14px padding and an 8px radius.
- Renderer reload rehydrates the latest pane layout and view state from existing live document bindings, preserving tokens and current content. Active valid text finishes before unloading. Running AI requests and drafts are cleared; chat panes reopen empty, with their source attachments intact.
- The AI answer instruction permits plain text and newlines, using spaces for hierarchy. Structured JSON edit operations and requested object styling remain supported. Prompt assertions verify the instruction; no paid model call was needed.

## Guided Tree / Graph

- Global Physics Tree/Graph settings share topology-aware grouping, connector creation, deletion and AI editing. Connected groups merge; removing bridges splits them; singletons become loose labels. Graph cycles are readable and editable. Switching to Tree/Ranked with grouped cycles is blocked with cycle details.
- Tab creates a child; Control+Tab creates a sibling and offers a parent choice for multiple parents. New labels immediately enter editing. Enter retains text-edit behavior.
- Selecting every text member moves the whole tree; partial drags pin only selected labels. Neighbors react while the group anchor stays fixed. Release carries bounded momentum and permits new sibling ordering. Valid uneven parent-relative vertical gaps are retained instead of forcing every branching layout into exact rows. No new manual offset force is saved.
- Settled coordinates save through a geometry-only path without adding Undo entries. Pose overlays preserve history and named snapshots; close flushes the displayed pose and pauses motion during save/capture. Cancelling close resumes motion.
- Valid-start transitions use checked coordinated paths rather than unchecked independent glides. Exact user pins and label growth may temporarily create contacts; those recover after release. Infeasible or over-budget transitions use a finite safe final pose.

## Measured limits

- The 26-node example and 104-node supplied board settled after the measured local pin/release in about 0.6–1.2 simulated seconds, with no fallback in those four Tree/Graph cases. Warm reopen drift was zero in this run.
- Sampled transitions between clear Graph/Tree layouts on those fixtures produced zero label overlap. Graph-to-Tree took approximately 4.3s for 26 nodes and 11.3s for 104 nodes; this exceeds the plan's 3s tuning target. Coordinated clearance and the configured speed limits take priority over a faster transition.
- Live animation is bounded at 384 members; larger groups and Reduced Motion use static placement. Static solve limits and safe fallback remain explicit. These are local measurements, not a guarantee for arbitrary graphs or hardware.

## Verification and release

- Typecheck, whitespace checks, and 569 targeted unit/file tests across 32 suites pass.
- 76 distinct packaged-app scenarios pass across the integration batches. After fixing a rich-paste leading-line regression, all 53 final text, list, clipboard, Typewriter, guided-creation and workspace-reload checks passed again on the final package. Earlier checks cover the unchanged title chrome, routing/large-tree geometry, accepted AI deletion, topology clipboard, and pose persistence paths.
- Native blank-line cases preserve intentional Enter/Shift+Enter, Markdown paste and format ranges. Timing-sensitive tests now wait for autosave and initial layout settling rather than reading an intermediate file or clicking an old screen position.
- Screenshots were reviewed in light and dark appearances, including a minimum-width board beside Chat. The visible fade, title names, full-header divider and enlarged zoom chip match the requested changes.
- The final 121,529,001-byte ZIP contains exactly one top-level Whiteboard.app. Archive integrity, original/extracted code-signature verification, and an isolated launch of the extracted 1.24.0 app all pass. SHA-256: `29f752803a7f99ed53911645dae8504caa9ebb9dc9645e6cbea25b30402f686d`.
- Tests used isolated profiles and background Electron windows. The installed application and user boards were not replaced. Source changes remain uncommitted.

Plans: [Tree overhaul](TREE_OVERHAUL_IMPLEMENTATION_PLAN.md), [night refinements](FEATURE_ROUND_2026_12_21_NIGHT_PLAN.md).
