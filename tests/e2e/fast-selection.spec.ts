import { test, expect, type Desktop } from './desktop';

async function prepare(desk: Desktop) {
  await desk.create('First selected label', 190, 150);
  await desk.create('Second selected label', 470, 290);
  await desk.tool('v');
  await desk.page.mouse.click(100, 100);
  const rects = await desk.boxes.evaluateAll(nodes => nodes.map(node => {
    const r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }));
  return {
    from: { x: Math.min(...rects.map(r => r.left)) - 20, y: Math.min(...rects.map(r => r.top)) - 20 },
    to: { x: Math.max(...rects.map(r => r.right)) + 20, y: Math.max(...rects.map(r => r.bottom)) + 20 },
  };
}

test('fast marquee survives pointer capture transfer while the button remains held', async ({ desk }) => {
  const { page } = desk;
  const { from, to } = await prepare(desk);
  await page.evaluate(() => {
    const canvas = document.querySelector<HTMLElement>('[data-testid=canvas]')!;
    canvas.addEventListener('gotpointercapture', event => {
      canvas.releasePointerCapture(event.pointerId);
    }, { once: true });
  });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x - 2, to.y - 2);
  await expect(page.locator('[data-marquee]')).toBeVisible();
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  await expect(page.locator('[data-marquee]')).toHaveCount(0);
  await expect(page.locator('[data-box-id][data-selection=true]')).toHaveCount(2);
});

test('marquee uses pointer-up geometry even when no intermediate frame paints', async ({ desk }) => {
  const { page } = desk;
  const { from, to } = await prepare(desk);
  await page.getByTestId('canvas').evaluate((canvas, { from, to }) => {
    const dispatch = (type: string, point: { x: number; y: number }, buttons: number) =>
      canvas.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId: 77, pointerType: 'mouse', isPrimary: true,
        button: 0, buttons, clientX: point.x, clientY: point.y,
      }));
    dispatch('pointerdown', from, 1);
    dispatch('pointerup', to, 0);
  }, { from, to });
  await expect(page.locator('[data-box-id][data-selection=true]')).toHaveCount(2);
  await expect(page.locator('[data-marquee]')).toHaveCount(0);
});

test('real pointer cancellation restores the pre-marquee selection', async ({ desk }) => {
  const { page } = desk;
  const { from, to } = await prepare(desk);
  await desk.box('First selected label').click();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y);
  await expect(page.locator('[data-box-id][data-selection=true]')).toHaveCount(2);
  await page.getByTestId('canvas').dispatchEvent('pointercancel', { pointerId: 1, bubbles: true });
  await page.mouse.up();
  await expect(page.locator('[data-box-id][data-selection=true]')).toHaveCount(1);
  await expect(desk.box('First selected label')).toHaveAttribute('data-selection', 'true');
});
