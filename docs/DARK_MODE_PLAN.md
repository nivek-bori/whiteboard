# Dark mode implementation plan

**Outcome.** Whiteboard follows macOS appearance on first launch. A user can choose a permanent Light or Dark appearance from **View → Appearance → System / Light / Dark**. The menu choice applies immediately to the open canvas and future windows. It belongs to the app profile, so an agent and a person can open the same board with different appearances.

## 1. Native preference and first paint

1. Add a small main-process appearance module. Accept exactly `system`, `light`, or `dark`. Store the choice as `{"appearance":"dark"}` (or the other allowed value) in `appearance.json` under Electron’s active `userData` directory. A missing, malformed or unsupported preference falls back to System. Use the existing `--user-data-dir` override during tests.
2. Load the preference and set `nativeTheme.themeSource` before creating the first window or installing the menu. Put the three options in one native radio group. Its checkmark represents the saved choice, including System when the effective palette happens to be dark. Write a changed choice atomically in the same directory, and keep the checked choice, actual theme and stored preference consistent when a write fails.
3. Use `nativeTheme.shouldUseDarkColors` to set the native window background before display and update it on `nativeTheme.updated`. Use Chromium’s `prefers-color-scheme` media query and CSS `color-scheme` for the renderer. Ensure the initial document and native surface paint in the chosen color during startup, including a saved Dark choice on a light system. Theme changes update colors in place without reloading the renderer or moving focus. [Electron nativeTheme](https://www.electronjs.org/docs/latest/api/native-theme)

## 2. Palette and coverage

The canvas and drawing ink follow tldraw’s dark theme. Keep all application colors in semantic CSS custom properties. Preserve current light values and the established typography, geometry and layout. [tldraw v5.7.0 theme](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/editor/src/lib/editor/managers/ThemeManager/defaultThemes.ts)

| Role | Light | Dark |
| --- | --- | --- |
| Canvas and first paint | `#f9fafb` | `#101011` |
| Drawing ink, editor text/caret, UI text | `#1d1d1d` | `#f2f2f2` |
| Toolbar, zoom menu, handles, file-status panel | `#fcfcfc` | `#252528` |
| Hover surface / secondary button surface | `#edf0f3` / `#ffffff` | `#36363b` / `#303036` |
| Focus, selection and binding preview | `#3182ed` | `#76afff` |
| Active tool background / glyph | `#3182ed` / white | `#76afff` / `#101011` |
| Target fill | Existing translucent blue | Selection blue at 18% opacity |
| Warning background / text / border | Existing warm colors | `#38261f` / `#ffd5bf` / `#99674f` |

- Cover the body and canvas, SVG strokes and open heads, targets and width guides, resize handles, focused and hovered controls, inline editing/selection, zoom popover, over-limit warning, file conflict/error controls, and disabled actions. Use theme-appropriate borders and shadows on floating controls.
- Confirm normal text has at least 4.5:1 contrast against its surface and meaningful graphical controls/focus indicators have at least 3:1 in dark mode. Measure the rendered colors. UI theme changes must preserve box measurements, arrow paths, camera, selected tool, undo history, current text draft and on-disk board bytes.

## 3. Implementation and verification

| Step | Deliverable | Acceptance |
| --- | --- | --- |
| Native integration | Preference reader/writer, startup ordering, View menu and window-background update | First launch selects System; selecting each option synchronizes the menu, native theme and rendered palette; explicit choices survive quit/relaunch in the same profile. |
| Renderer styling | Tokenize base, canvas and file-status styles; match first paint to the effective theme | Review light and dark screenshots of the same connected board. Inspect the targeted connector, active tool, text edit, zoom and recovery surfaces in dark. |
| Independent tests | Unit cases for invalid/missing settings and read/write behavior; packaged Electron cases for menus, painting and persistence | Test on isolated profiles; use system mode and media emulation to exercise both system palettes without modifying the Mac’s global settings. Verify a live appearance switch preserves document/interaction state and file bytes. |
| Release | Bump to 1.1.0, update README and acceptance evidence; package the Apple Silicon app and update the existing download | Run typecheck, full unit/filesystem and desktop suites, verify the ad-hoc signature, inspect the screenshots, and verify the app and source in the ZIP. |
