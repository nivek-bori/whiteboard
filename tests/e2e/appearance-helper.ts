import { _electron as electron, type ElectronApplication, type Locator } from 'playwright';
import path from 'node:path';
import { binary, Desktop, expect } from './desktop';

export type Appearance = 'system' | 'light' | 'dark';
export type Palette = Exclude<Appearance, 'system'>;

export const color = {
  light: { canvas: '#f9fafb', ink: '#1d1d1d', panel: '#fcfcfc', accent: '#3182ed', activeGlyph: '#ffffff' },
  dark: { canvas: '#101011', ink: '#f2f2f2', panel: '#252528', accent: '#76afff', activeGlyph: '#101011' },
} as const;

export function rgb(hex: string) {
  return 'rgb(' + [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)).join(', ') + ')';
}

export function profilePath(desk: Desktop) {
  return path.join(desk.dir, 'profile');
}

export async function nativeAppearance(app: ElectronApplication, choice?: Appearance) {
  return app.evaluate(({ BrowserWindow, Menu, nativeTheme }, choice) => {
    const window = BrowserWindow.getAllWindows()[0];
    const view = Menu.getApplicationMenu()?.items.find((item) => item.label === 'View');
    const items = view?.submenu?.items.find((item) => item.label === 'Appearance')?.submenu?.items;
    if (!window || !items) throw new Error('Expected a window and View > Appearance menu');
    if (choice !== undefined) {
      const selected = items.find((item) => item.label.toLowerCase() === choice);
      if (!selected) throw new Error('Missing appearance menu item: ' + choice);
      // Run the Electron MenuItem click wrapper, including its radio-group behavior.
      selected.click(undefined, window, window.webContents);
    }
    return {
      menu: items.map(({ label, type, checked }) => ({ label, type, checked })),
      source: nativeTheme.themeSource,
      effective: nativeTheme.shouldUseDarkColors ? 'dark' as const : 'light' as const,
      background: window.getBackgroundColor().toLowerCase(),
    };
  }, choice);
}

export async function expectRendererPalette(desk: Desktop, palette: Palette) {
  const { page } = desk;
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches))
    .toBe(palette === 'dark');
  await expect(page.locator('html')).toHaveCSS('color-scheme', palette);
  await expect(page.locator('html')).toHaveCSS('background-color', rgb(color[palette].canvas));
  await expect(page.locator('body')).toHaveCSS('background-color', rgb(color[palette].canvas));
  await expect(page.locator('.wb-canvas-shell')).toHaveCSS('background-color', rgb(color[palette].canvas));
  await expect(page.getByRole('group', { name: 'Canvas tools' })).toHaveCSS('background-color', rgb(color[palette].panel));
}

export async function expectAppearance(desk: Desktop, choice: Appearance, palette?: Palette) {
  const effective = palette ?? (choice === 'system' ? (await nativeAppearance(desk.app)).effective : choice);
  await expect.poll(() => nativeAppearance(desk.app)).toEqual({
    menu: ['System', 'Light', 'Dark'].map((label) => ({
      label,
      type: 'radio',
      checked: label.toLowerCase() === choice,
    })),
    source: choice,
    effective,
    background: color[effective].canvas,
  });
  await expectRendererPalette(desk, effective);
  return effective;
}

export async function withRelaunchedProfile(desk: Desktop, check: (reopened: Desktop) => Promise<void>) {
  const app = await electron.launch({
    // Let Electron supply the actual native appearance during desktop tests.
    colorScheme: null,
    executablePath: binary,
    args: ['--user-data-dir=' + profilePath(desk), '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.context().setOffline(true);
    await page.getByTestId('canvas').waitFor();
    await check(new Desktop(app, page, desk.dir));
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
}

export async function expectContrast(
  foreground: Locator, background: Locator, minimum: number, property = 'color',
) {
  const rendered = await foreground.evaluate((node, property) => getComputedStyle(node).getPropertyValue(property), property);
  const surface = await background.evaluate((node) => getComputedStyle(node).backgroundColor);
  const luminance = (value: string) => {
    const opaque = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
    if (!opaque) throw Error('Expected an opaque computed RGB color, received ' + value);
    const [red, green, blue] = opaque.slice(1).map((channel) => {
      const srgb = Number(channel) / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const colors = [luminance(rendered), luminance(surface)].sort((a, b) => b - a);
  expect((colors[0] + 0.05) / (colors[1] + 0.05), `${property} ${rendered} on ${surface}`).toBeGreaterThanOrEqual(minimum);
}
