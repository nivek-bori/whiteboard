export const colors = {
  black: 'Black',
  grey: 'Grey',
  'light-violet': 'Light violet',
  violet: 'Violet',
  blue: 'Blue',
  'light-blue': 'Light blue',
  yellow: 'Yellow',
  orange: 'Orange',
  green: 'Green',
  'light-green': 'Light green',
  'light-red': 'Light red',
  red: 'Red',
} as const;

export const fonts = {
  draw: 'Draw',
  sans: 'Sans',
  serif: 'Serif',
  mono: 'Mono',
  times: 'Times New Roman',
} as const;

export const selectableFonts = ['draw', 'sans', 'serif', 'mono'] as const satisfies readonly (keyof typeof fonts)[];

export type BoardColor = keyof typeof colors;
export type BoardFont = keyof typeof fonts;
export type SelectableFont = (typeof selectableFonts)[number];
export type BoardStyle = { color?: BoardColor; font?: BoardFont };

export const defaultColor: BoardColor = 'black';
export const defaultFont: BoardFont = 'times';

/** `times` is a legacy alias of `serif`, and a box without a font renders as the default. */
export function selectableFont(font: BoardFont | undefined): SelectableFont {
  const resolved = font ?? defaultFont;
  return resolved === 'times' ? 'serif' : resolved;
}
