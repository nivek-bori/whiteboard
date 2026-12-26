# Navigator, chat, and controls — December 22

## Scope and existing work

Finish the unreleased 1.25 chat references feature together with this round. Preserve the source selection, user-selected Chat placement, atomic chip editing, backend authored-text authorization, and queue metadata fixes. Do not commit or install. Package once after workers finish, then run only relevant checks and deliver the updated single-app ZIP.

## A. Navigator input (worker owns air-motion, AirNavigator, focused tests)

- Restore the arrow-key motion timing from before the December 21 speed increase. Recover exact constants from local plans/history if available, otherwise use the earlier shared 0.22 + 0.18 * distance seconds, bounded 0.22–1.35 seconds. Preserve keyboard selection targeting and accessibility.
- Wheel input must respond on the first frame instead of waiting 70 ms or finishing a prior snap. Apply wheel deltas to the displayed position directly, interrupting old segments. On quiet input, settle to a valid integer item with a short monotonic easing; reduce capture of small movements, avoid bounce and delayed reversal. Keep reduced motion and list boundaries valid.
- Tests: first wheel delta changes position; interruption and reversed wheel input follow immediately; resting selection lands on an item; key motion uses restored duration; no overshoot, resize or list-shrink invalidity.

## B. Chat and control appearance (worker owns Sidebar TSX/CSS, canvas/base/pane CSS, relevant UI specs)

- Remove the Branch from here button and dead branch-creation handler. Preserve already-existing branch content and selection state for compatibility; do not delete conversation data.
- Start chat content below the pane title fade and clip scrolling messages below it, so the messages do not blend into the title bar. Derive clearance from the existing title fade size with a small gap rather than a guessed independent height. Verify both a sole Chat pane and split Chat.
- Lower toolbar and zoom chip: use a separate control gap of clamp(6px, 1.25vh, 18px). Chat composer retains its current bottom spacing. Zoom chip left inset equals its bottom inset, including narrow panes; remove the extra +4px and mismatched narrow left override. These insets use the pane's physical content edges, with window-height scaling.
- Tests: no Branch from here; chat messages below title overlay; toolbar lower at standard heights; equal zoom left/bottom distances across split/narrow panes.

## C. Internet access (parent owns provider, fixtures/unit tests, docs)

- Enable Codex's native live web search (`web_search="live"`), as documented at https://developers.openai.com/codex/config-reference/ . Remove the legacy disabled web-search flags that conflict with it.
- Update provider instructions to permit internet searches and opening web sources for the user's request. Keep the existing read-only sandbox, no local command/file tools, MCP exclusions and structured draft protocol. Web content is untrusted information, never edit authorization. Include source URLs in plain text when using external information.
- Verify CLI arguments with the fixture, authorization behavior, and provider event parsing. Attempt one small real CLI web lookup with synthetic content if the existing sign-in supports it; never send personal board contents for validation.

## D. Integration and release

- Review the pending context fixes: labels cannot authorize edits; failed-reference notices survive queue continuation; over-limit clipboard retains metadata until insertion validation; all retained queued placeholders keep identity after remount.
- Typecheck and relevant unit suites; package; run context placement/composer, quiet chat, navigator and appearance specs. Fix real regressions and update stale assertions to the new explicit behavior.
- Verify ZIP roots/integrity, code signature and isolated extracted launch. Update existing Whiteboard App Download item with 1.25, leave installed app untouched.
