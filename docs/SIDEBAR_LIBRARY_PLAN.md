# Board navigation and conversation design study

## Desktop behavior
- The left sidebar has two mutually exclusive views. The folder button opens Whiteboards. The history button uses a clock with a returning arrow. Place the two icon buttons above the active search field. Give each a tooltip, an accessible name and a visible selected state.
- Move the existing live board library into this pane. Keep the current board’s double-size preview, proportionally smaller previews for the remaining entries, filename filtering, missing-file pruning, open guards and keyboard navigation. Adapt the grid to the narrower pane. Keep type-to-search local to navigation when working on the board.
- Preserve the switcher and version-history shortcuts. Each selects its view from anywhere allowed by the existing shortcut rules, and toggles the panel when its own view is active. Escape dismisses from the pane. Keep selection and camera intact when opening navigation. Clear the historical preview when returning to the library. Keep named versions and restore available from history.
- Test the packaged app with the library and history open, including geometry beside the canvas, focus, toggling views, filename search, multi-column navigation, switching boards and preview cancellation. Deliver a signed local build and updated archive.

## Chat proposals
- Create two editable design sheets with four distinct artboards each. One explores selection-anchored conversations, the other the full-height right sidebar. These are proposals.
- Use the current near-black board, muted anchor colors, serif labels, neutral composer and explicit draft/apply behavior as the baseline. Use one synthetic graph scenario for comparison. Show realistic prompts, answers or proposed changes inside each design and the next action.
- Cover four interaction patterns per surface, drawing on public first-party examples from OpenAI, Anthropic and Google. Cite the source and explain what was adapted and the principal tradeoff for each. Review visual legibility and verify the eight artboards.
