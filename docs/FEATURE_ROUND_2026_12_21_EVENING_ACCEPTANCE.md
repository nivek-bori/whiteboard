# Whiteboard 1.23.0 acceptance

## Pane reopening

- Normal Quit and native window close followed by macOS activation restore the pane arrangement, split ratios, kinds/source attachments, active pane, camera/selection and window geometry. Current named-file contents remain authoritative, and individually closed panes stay closed.
- These close paths already passed on 1.22.0. No separate normal-close failure was reproduced; the existing safe capture/close lifecycle remains in use.
- Chat panes reopen empty. New snapshots omit chat content and legacy chat payloads are ignored. Closing/reopening Chat within an open window still preserves that conversation. Board version history and the explicit Keep in Workspace / Discard behavior for untitled boards remain unchanged.
- Recovery is verified for normal close and Quit, not force termination or crashes.

## Zoom and input

- Detent zoom is exponential: `next = clamp(current × 1.10^(-signedDetents), 0.05, 4)`. One inward notch takes 100% to 110%, 20% to 22%, or 5% to 5.5%; outward steps use the inverse ratio. Normalization recognizes legacy ticks and common pixel, line and page deltas, with a three-notch event cap.
- Pointer anchoring is retained. Chromium's Ctrl-wheel pinch path uses `exp(-deltaY / 100)` to follow the fingers' scale ratio independently of mouse-wheel gain.
- Shift-scroll is suppressed before navigation/device classification on boards, subwindows, version previews, Local Graph and the file selector, including Ctrl+Shift wheel. Ordinary two-finger pan and middle-button pan remain available.
- [Zoom reference](ZOOM_REFERENCE.md) cites pinned tldraw 5.7.0 and Chromium source and distinguishes tldraw's relative wheel update from Whiteboard's symmetric logarithmic steps. Existing ambiguity between smooth mice and isolated detent-shaped trackpad events remains; physical hardware was not directly tested.

## Typeface

- The default serif uses the bundled Medium and MediumItalic faces instead of Regular and Italic. Their WOFF2 OS/2 weight classes were read and verified: 400 → 500. Existing Bold remains 700.
- The normal/700 CSS convention is retained for inline formatting. Default/omitted, `times` and `serif` resolve consistently; other families are unchanged. Font readiness, measured tree layout and inline formatting passed app checks.

## Verification and release

- Typecheck, whitespace checks and 75 targeted unit/file tests across eight files pass.
- All 40 packaged-app checks pass, including a real Chromium mouse-source synthesized pinch (no skipped pinch test), native wheel/Shift cases, pointer anchoring, window-close/reactivation, Quit/relaunch, empty reopened chats, legacy snapshots, large-tree readability and font/layout checks.
- Testing used isolated profiles and background Electron windows. The installed app and real user boards were not replaced; source edits remain uncommitted.
- The 121,500,315-byte release ZIP has exactly one top-level Whiteboard.app. Archive integrity and original/extracted code-signature checks pass; extracted-launch verification is recorded with the release.

Plan: [Evening December 21 round](FEATURE_ROUND_2026_12_21_EVENING_PLAN.md).
