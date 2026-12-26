# Chat focus and Zen controls plan — 2026-12-23

## Requested outcome

- Clicking non-interactive space in a chat pane puts the caret in that pane’s composer.
- Zen mode removes title strips and their spacing, so each board reaches its pane’s top edge and the upper row reaches the application top.
- Native macOS traffic lights and the top-right Settings/actions group have compact solid-black backplates, including in Zen mode.
- Keep the current visual style, board/chat association, saved workspace, and normal-mode layout. Preserve the dirty worktree; add no code comments or dependencies.

## Research basis

`CodexSidebar` owns its composer ref, last editor range, and transcript DOM. `PaneWorkspace` currently activates a clicked pane without moving DOM focus. Zen currently hides title text with `visibility`, leaving 32px captions, title fades, chat clearance, and the single-pane native drag strip in place. Pane placement already uses complete pane bounds, and canvas sizing observes its container; no new layout math is required.

## Chat interaction contract

1. Cover the entire owning chat pane, including its blank title-clearance area. Use a pane-scoped bubble click handler in `PaneWorkspace` for chat sections, looking up only that section’s Message composer. Do not use a document-wide selector or duplicate focus handlers. An unmoved caption click can focus the composer; caption dragging must remain intact.
2. Let pointer-down and native text selection occur normally; do not prevent default on pointer-down to force focus. The existing pane capture handler continues to activate the correct pane first.
3. On an ordinary primary click outside controls and the composer, focus the composer with `preventScroll: true`. Empty transcript and log space count as chat background, even if their ancestor has `tabIndex`.
4. Exclude button, link, input, textarea, select, summary and contenteditable targets, including descendants. Preserve existing control actions, keyboard focus, and the caret when clicking inside the composer.
5. Preserve transcript selection: skip focus transfer for multi-click selection, a pointer drag, or a noncollapsed selection inside the transcript. A normal single click on transcript text may focus the composer when it creates no selection.
6. Track only the small amount of pointer state needed to distinguish a click from dragging. Ignore cancelled gestures and scrollbar interactions; a scroll during the candidate gesture invalidates background focusing. Do not interfere with wheel/touch scrolling.
7. Reuse existing composer range helpers if restoring the previous insertion position is needed. Do not move the caret to the start or end unconditionally, rewrite its DOM, or alter native text undo.
8. Do not autofocus hidden, inert or unavailable chat panes through this handler. Existing explicit open/focus behavior remains.

## Zen geometry and hit areas

1. Replace the Zen title-text-only rule with `display: none` on pane captions and the window filename container. This releases the caption’s 32px flex height and removes hidden title drag targets.
2. Make the Zen global header background transparent and remove its fade pseudo-element. Its full-width area must remain pointer-inert; only the compact controls/drag islands may intercept input.
3. Restrict `.wb-workspace-drag` to the left 82px native-control reservation in Zen, matching the existing split-window rule. The rest of the top row must hit the canvas or the corresponding pane content.
4. Zero the Zen chat title clearance and pane-body top margins, including the single-pane chat/Local Graph rule. Board, subboard, version and graph content must not retain a phantom title gap.
5. Use selectors strong enough to override the existing single/split rules without changing non-Zen behavior. Do not alter pane split ratios, camera coordinates, global pane placement calculations or divider sizes.
6. Toggle Zen off and restore the original titles, header fade, margins, rename targets and title dragging. Keep the existing persisted Zen preference and inspector-reveal behavior.

## Black control backplates

1. Add a decorative, `aria-hidden` native-controls backplate to `WorkspaceHeader` only on macOS, using its existing `isMac` value. Keep the actual Cocoa buttons and their configured `{x:15,y:13}` position unchanged.
2. Position the native plate near `left:7px; top:5px; width:76px; height:34px`, covering the traffic-light group with small padding. Use solid `#000`, no shadow or new border, and the incumbent small corner radius.
3. The decorative plate has `pointer-events:none`; it must neither cover native button interaction nor create a new focus target. Keep it behind the native controls and within the left reservation.
4. Give the existing top-right actions group the same solid-black backing and small radius. Its Switch Whiteboard and Settings buttons retain their current hit targets, tooltips, hover/focus states and no-drag behavior.
5. Backplates remain visible in normal and Zen modes. Hide neither the actions group nor the native controls when removing titles.

## Ownership

One implementation worker owns `CodexSidebar.tsx`, `PaneWorkspace.tsx`, `WorkspaceShell.tsx`, `WorkspaceShell.css`, `pane-workspace.css`, and directly necessary related styles; plus focused new/updated E2E coverage. Avoid editing `Documents`, IPC, native window options, or pane layout algorithms unless a concrete integration defect requires it. The parent handles packaging, final verification, screenshot inspection and updating the existing single-app ZIP.

## Focused acceptance

- Chat background and empty transcript click → correct composer focused; typing enters only that board’s composer. Check with two visible board-scoped chats.
- Clicking inside the composer preserves its selection; transcript drag/double-click selection survives; buttons/links and scroll gestures retain their behavior.
- In single and split layouts, Zen pane captions have no box and each pane-body top equals its pane top. The top-center hit test reaches canvas content. Verify a subboard and a chat alongside the root.
- Controls retain their positions and clickable hit areas, with computed black backplate backgrounds. Check Settings and Switch Whiteboard still open their interfaces.
- Toggle Zen off → titles, normal spacing and title dragging return; saved Zen survives relaunch using the existing persistence path.
- Replace obsolete expectations in `workspace.spec.ts` that Zen keeps title strips, and in `appearance.spec.ts` that Zen retains title fades. Update any checks asserting a transparent actions-group background.
- Run typecheck, only the related interaction/appearance tests, and the packaged app with `WHITEBOARD_E2E_BACKGROUND=1` in an isolated profile. Capture normal/Zen screenshots and direct geometry/focus evidence. Do not stop or replace the user’s installed application.

## Verification results

- `npm run typecheck`, `git diff --check`, and packaged signature verification passed.
- Five existing packaged scenarios passed: Zen shortcut/menu toggling, caption removal/restoration and dragging, Zen relaunch persistence, narrow title/control hitboxes, and navigator action controls.
- Two new `chat-zen.spec.ts` scenarios passed: separate root/child composer focus with preserved middle caret and transcript selection; single/split Zen geometry, zero title gaps, top-edge hit testing, native control positions and black backplates.
- Two existing composer regressions passed: atomic reference chips with clipboard/undo, and queued references surviving Stop/remount.
- Native traffic-light placement remained `{x:15,y:13}`. The macOS backplate is `{x:7,y:5,width:76,height:34}` with black fill and no pointer events. Native Cocoa buttons themselves do not appear in web-content screenshots.
- The first new focus test exposed Chromium resetting the caret on ordinary focus after an outside click. A composer-local event now restores the existing saved range; it changes neither text nor native undo history.
- Screenshots: `/tmp/codex-5db14f63-refinements/chat-zen/new-results/chat-zen-Zen-mode-makes-pa-b39d8-eserves-both-control-plates/{single-normal,single-zen,split-normal,split-zen}.png` and `/tmp/codex-5db14f63-refinements/chat-zen/focus-proof/chat-zen-chat-background-f-fe670-ving-selection-and-controls/chat-focus.png`.
- All app checks used temporary profiles and the packaged app; the installed running app was not replaced.
