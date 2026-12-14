# Selection inspector reference

## Measurements

| Element | CSS px | Retina px at 2× |
| --- | ---: | ---: |
| Panel width | 148 | 296 |
| Color button width, height, and pitch | 36 | 72 |
| Font button width × height | 28.8 × 36 | 57.6 × 72 |
| Selected and hovered tile | 32 × 32 | 64 × 64 |
| Tile corner radius | 6 | 12 |
| Icon box | 18 × 18 | 36 × 36 |
| Visible swatch diameter | 15.6 | 31.2 |
| Section divider | 1 | 2 |

- The 12 colors use the board’s tldraw v5.7.0 solid theme colors in the default palette order. Convert the supplied Color LCD screenshot’s ICC profile to sRGB before sampling its colors. [Default theme](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/editor/src/lib/editor/managers/ThemeManager/defaultThemes.ts) · [Style options](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/styles.tsx)
- The panel, tile, separator, and icon sizes follow the color and font sections of the upstream panel. The font group appears for text selections, during text editing, and before placing a new text box. Its five buttons share the panel width. The Arrow tool shows the color group before drawing. [UI layout](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/tldraw/src/lib/ui.css) · [Light and dark UI values](https://github.com/tldraw/tldraw/blob/v5.7.0/packages/editor/editor.css) · [Upstream icon geometry](https://github.com/tldraw/tldraw/tree/v5.7.0/assets/icons/icon)
- The Times New Roman button uses the system font to draw its own glyphs. The Draw icon is a local handwritten outline. The three typeset icons are vector outlines generated from the `A` and `a` glyphs of IBM Plex Sans, Serif, and Mono Semibold. The vectors are used as icons, with the existing board typefaces used for text. [IBM Plex source](https://github.com/IBM/plex/tree/ba3013d72a8419a22c758cc51c44e04ac7ea565b/packages) · [SIL Open Font License](https://github.com/IBM/plex/blob/ba3013d72a8419a22c758cc51c44e04ac7ea565b/LICENSE.txt)

## Screenshot targets

- **Panel** `[data-selection-inspector]` or `getByRole('complementary', { name: 'Selection style' })`.
- **Groups** `getByRole('group', { name: 'Color', exact: true })` and `getByRole('group', { name: 'Font', exact: true })` for a single text box. Mixed groups append `, mixed` to their accessible name.
- **Selected options** `[aria-pressed='true'][data-board-color]` and `[aria-pressed='true'][data-board-font]` within the panel. Select a text box using `font: 'serif'` and the default ink color to show both selected tiles. Move the cursor outside the panel for a capture without hover.
