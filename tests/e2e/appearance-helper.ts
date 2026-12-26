import { _electron as electron, type ElectronApplication, type Locator } from 'playwright';
import path from 'node:path';
import { binary, Desktop, expect } from './desktop';

export const color = {
  dark: { canvas: '#0f0f11', ink: '#f2f2f2', panel: '#0f0f11', tray: '#202124', accent: '#76afff', activeGlyph: '#0f0f11' },
} as const;

export function rgb(hex: string) {
  return 'rgb(' + [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)).join(', ') + ')';
}

export function profilePath(desk: Desktop) {
  return path.join(desk.dir, 'profile');
}

export async function nativeAppearance(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, Menu, nativeTheme }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const view = Menu.getApplicationMenu()?.items.find(item => item.label === 'View');
    return {
      hasAppearanceMenu: view?.submenu?.items.some(item => item.label === 'Appearance') ?? false,
      source: nativeTheme.themeSource,
      effective: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
      background: window.getBackgroundColor().toLowerCase(),
    };
  });
}

export async function expectAppearance(desk: Desktop) {
  await expect.poll(() => nativeAppearance(desk.app)).toEqual({
    hasAppearanceMenu: false, source: 'dark', effective: 'dark', background: color.dark.canvas,
  });
  await expect(desk.page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await expect(desk.page.locator('html')).toHaveCSS('background-color', rgb(color.dark.canvas));
  await expect(desk.page.locator('body')).toHaveCSS('background-color', rgb(color.dark.canvas));
  await expect(desk.page.locator('.wb-canvas-shell')).toHaveCSS('background-color', rgb(color.dark.canvas));
  await expect(desk.page.getByRole('group', { name: 'Canvas tools' })).toHaveCSS('background-color', rgb(color.dark.tray));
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
