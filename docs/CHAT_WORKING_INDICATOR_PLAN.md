# Chat padding and working indicator

## Scope and decisions

- Add 16px of top padding inside each chat pane. Put this on `.codex-sidebar`, outside the independently scrolling transcript, so messages retain clearance while the transcript scrolls. Keep existing horizontal and bottom padding.
- While a request is active, show a gray `Working` line under its question and any web activity. Treat this as temporary presentation, not an assistant answer or saved exchange.
- Interpret the requested 0.3-second cycle as one complete 300ms loop: empty dots for 60ms, one dot for 60ms, two dots for 60ms, and three dots for 120ms. Three dots occupy 40% of each cycle.
- Use existing per-chat `incoming` state. It already tracks the request lifecycle and clears on completion, failure, and stop. No new state, timers, dependencies, or backend changes are needed.

## Implementation

1. In `src/renderer/components/CodexSidebar.css`, change the outer `.codex-sidebar` padding to `16px var(--chat-gutter) var(--wb-bottom-space)`.
2. In `src/renderer/components/CodexSidebar.tsx`, append a `div.codex-sidebar-working` after `WebActivity` within the existing conditional `incoming` list item. Give it literal text `Working` followed immediately by an empty `span.codex-sidebar-working-dots` with `aria-hidden="true"`.
3. Style `.codex-sidebar-working` with the existing `var(--chat-muted)` gray. Inherit the chat font and spacing; do not add an assistant heading, icon, background, or another status region.
4. Make the decorative span an inline block with a fixed `3ch` width. Its `::after` pseudo-element renders the dots using a `300ms step-end infinite` animation. Set content at 0% to `""`, 20% to `"."`, 40% to `".."`, and 60% and 100% to `"..."`. Set the default pseudo-element content to `"..."`.
5. Under `prefers-reduced-motion: reduce`, disable this animation and retain the static three dots. Screen readers receive stable `Working` text through the existing chat log; the decorative animation remains hidden from accessibility APIs.
6. Leave the existing `role="status"` element unchanged. It continues reporting errors, connection state, and stop notices. A queued prompt does not get a separate indicator until it becomes the active `incoming` request.

## Focused acceptance

Extend `tests/e2e/chat-web-progress.spec.ts`, reusing its gated fake provider rather than adding a fixture or production test hook.

- Before a request, no `.codex-sidebar-working` exists. During the gated request, exactly one indicator is visible, contains stable `Working` text, and uses the muted gray. The existing absence of an Assistant message during processing still holds.
- Confirm the chat sidebar has 16px top padding and the transcript begins at least 16px below the sidebar's top. Confirm the top clearance in Zen mode as well, using the existing native shortcut helper if needed.
- Inspect the pseudo-element CSS animation through `getAnimations({ subtree: true })`. Pause its animation, set `currentTime` to 30, 90, 150, 210, 270, and 330 milliseconds, and read computed pseudo-element content. Expect empty, one, two, three, three, and empty dots respectively. Also assert duration 300ms and unchanged indicator width across samples. Avoid timed sleeps.
- Emulate reduced motion and verify no animated dots remain and the pseudo-element displays three dots. Restore the default motion preference afterward.
- Capture a real screenshot with the pending request and visible three-dot state. Resume any paused animation before proceeding with lifecycle checks.
- Confirm the indicator disappears once the gated request succeeds and queued work finishes. In the existing failure/stop test, assert it is visible while pending and absent after each terminal state. Retain existing recovery and error assertions.
- In the first existing `tests/e2e/quiet-chat.spec.ts` test, add only visibility and removal assertions around its non-web `Wait` request and Stop action. This verifies ordinary AI work shows the indicator without depending on a web-activity event.

## Ownership and delivery

The implementer owns only `CodexSidebar.tsx`, `CodexSidebar.css`, and focused additions to `tests/e2e/chat-web-progress.spec.ts` and the first `quiet-chat.spec.ts` test. Do not add code comments or change any unrelated dirty files. Run typecheck and report the edits. The parent rebuilds the packaged app, runs the two web-progress tests and first quiet-chat test, inspects the screenshot, and refreshes the existing single-app ZIP.

## Acceptance results

- Typecheck, package build, signature verification, and whitespace checks passed.
- All three focused packaged tests passed: active web work and queued completion, failure and Stop recovery, and ordinary non-web waiting.
- The running app confirmed 300ms timing, 60/60/60/120ms dot states, stable width, reduced-motion fallback, and 16px clearance in normal and Zen layouts.
- Screenshots captured the actual pending chat, including a compact view of its top padding and Working indicator.
