import path from 'node:path';
import { type Locator } from 'playwright';
import { quadraticChords, segmentIntersectsRect, type Point } from '../../src/shared/geometry';
import { test, expect, disk, drag, interior, replaceFile } from './desktop';

function svgPoints(d: string): Point[][] {
  return d.split('M ').filter(Boolean).map(part => {
    const points: Point[] = [];
    for (const command of part.trim().split(/(?=[LQ] )/)) {
      const values = command.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi)!.map(Number);
      const first = { x: values[0], y: values[1] };
      if (command.startsWith('Q')) {
        const end = { x: values[2], y: values[3] };
        for (const [, next] of quadraticChords(points.at(-1)!, first, end)) points.push(next);
      } else points.push(first);
    }
    return points;
  });
}

async function verifyStroke(path: Locator, obstacle: Locator) {
  const rect = await obstacle.evaluate(el => {
    const { left, top, width, height } = el.style;
    return { x: parseFloat(left), y: parseFloat(top), w: parseFloat(width), h: parseFloat(height) };
  });
  const width = await path.evaluate(el => parseFloat(getComputedStyle(el).strokeWidth));
  await expect.poll(async () => svgPoints((await path.getAttribute('d'))!)[0].length).toBeGreaterThan(2);
  const points = svgPoints((await path.getAttribute('d'))!);
  for (const subpath of points) {
    for (const [index, end] of subpath.slice(1).entries()) {
      expect(segmentIntersectsRect(subpath[index], end, rect, 4 + width / 2)).toBe(false);
    }
  }
}

test('tree router shares bends between pointer previews, canvas selection and the switcher', async ({ desk }) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Routing.whiteboard');
  const board = {
    schemaVersion: 1,
    boxes: {
      source: { x: 100, y: 140, text: 'Source', width: 70 },
      target: { x: 490, y: 140, text: 'Target', width: 70 },
      wall: { x: 225, y: 110, text: 'A wide\nblocking\nlabel', width: 185 },
      sealed: { x: 280, y: 140, text: 'Sealed', width: 75 },
    },
    arrows: { blocked: { from: 'sealed', to: 'target' } },
    trees: {
      from: { x: 135, y: 140, members: ['source'] },
      buried: { x: 317.5, y: 140, members: ['sealed'] },
    },
  };
  await replaceFile(file, JSON.stringify(board));
  await desk.open(file);
  await desk.app.evaluate(({ app }) => app.hide());
  const blocked = page.getByTestId('blocked-connectors');
  await expect(blocked).toHaveAttribute('data-blocked-count', '1');
  await expect(page.locator('[data-arrow-id="blocked"]')).toHaveCount(0);
  const box = (id: string) => page.locator(`[data-box-id="${id}"]`);
  const wall = box('wall');
  const source = await interior(box('source'), 0.5, 0.5);
  const target = await interior(box('target'), 0.5, 0.5);
  const targetLeft = (await box('target').boundingBox())!.x;
  const preview = page.locator('.wb-preview');
  const view = page.getByTestId('canvas');
  await view.evaluate(el => el.focus());
  await desk.tool('a');
  await page.mouse.move(source.x, source.y);
  await page.mouse.down();
  await page.mouse.move(targetLeft - 20, target.y, { steps: 8 });
  await verifyStroke(preview, wall);
  expect(svgPoints((await preview.getAttribute('d'))!)).toHaveLength(1);
  await page.mouse.move(target.x, target.y);
  await expect(page.locator('.wb-target')).toBeVisible();
  await verifyStroke(preview, wall);
  const bound = (await preview.getAttribute('d'))!;
  expect(bound).toContain(' Q ');
  await page.mouse.up();
  const arrow = desk.arrows.first();
  await expect(arrow).toHaveAttribute('d', bound);
  const id = (await arrow.getAttribute('data-arrow-id'))!;
  await expect.poll(async () => (await disk(file)).arrows).toEqual({
    ...board.arrows, [id]: { from: 'source', to: 'target' },
  });

  await desk.tool('v');
  const shaft = svgPoints(bound)[0];
  const lengths = shaft.slice(1).map((point, i) => Math.hypot(point.x - shaft[i].x, point.y - shaft[i].y));
  const longest = lengths.indexOf(Math.max(...lengths));
  const [a, b] = await arrow.evaluate((el, line) => {
    const transform = (el as SVGPathElement).getScreenCTM()!;
    return line.map(point => {
      const { x, y } = new DOMPoint(point.x, point.y).matrixTransform(transform);
      return { x, y };
    });
  }, [shaft[longest], shaft[longest + 1]]);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const tangent = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const normal = { x: -tangent.y, y: tangent.x };
  const center = await interior(wall, 0.5, 0.5);
  const direction = (mid.x - center.x) * normal.x + (mid.y - center.y) * normal.y >= 0 ? 1 : -1;
  const outside = {
    x: mid.x + direction * normal.x * 24 - tangent.x * 12,
    y: mid.y + direction * normal.y * 24 - tangent.y * 12,
  };
  const inside = {
    x: mid.x - direction * normal.x * 5 + tangent.x * 12,
    y: mid.y - direction * normal.y * 5 + tangent.y * 12,
  };
  await page.mouse.click(mid.x, mid.y);
  await expect(arrow).toHaveAttribute('data-selection', 'true');
  await page.mouse.click(outside.x, outside.y);
  await expect(arrow).not.toHaveAttribute('data-selection', 'true');
  await drag(page, outside, inside);
  await expect(arrow).toHaveAttribute('data-selection', 'true');

  await page.getByRole('button', { name: 'Switch Whiteboard', exact: true }).click();
  const switcher = page.getByRole('region', { name: 'Whiteboards', exact: true });
  await expect(switcher).toBeVisible();
  const thumbnail = switcher.locator(`[data-preview-arrow-id="${id}"]`);
  await expect(thumbnail).toBeVisible();
  expect(svgPoints((await thumbnail.getAttribute('d'))!)[0].length).toBeGreaterThan(2);
  await expect(switcher.locator('[data-preview-arrow-id="blocked"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('canvas').dispatchEvent('wheel', {
    ctrlKey: true, deltaY: 500, clientX: target.x, clientY: target.y, bubbles: true, cancelable: true,
  });
  await expect(page.getByRole('button', { name: 'Zoom 10%' })).toBeVisible();
  await verifyStroke(arrow, wall);
  await expect(blocked).toHaveAttribute('data-blocked-count', '1');
});
