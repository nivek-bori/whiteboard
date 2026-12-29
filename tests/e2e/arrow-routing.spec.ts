import path from 'node:path';
import { type Locator } from 'playwright';
import { clipArrowShaft, quadraticChords, segmentIntersectsRect, type Point } from '../../src/shared/geometry';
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

test('midpoint attachments preserve a spread of branching and converging arrows', async ({ desk }, info) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Midpoint attachments.whiteboard');
  const boxes = {
    hub: { x: 100, y: 40, text: 'Shared starting point\nSeveral paths leave this item\nEach keeps its own position', width: 380 },
    ...Object.fromEntries([-180, -10, 160, 330, 500].map((x, i) => [
      `target${i}`, { x, y: 350, text: ['Research', 'Sketches', 'Prototype', 'Feedback', 'Delivery'][i], width: 140 },
    ])),
  };
  const arrows = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`edge${i}`, { from: 'hub', to: `target${i}` }]));
  const board = { schemaVersion: 1, boxes, arrows };
  await replaceFile(file, JSON.stringify(board));
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(5);
  const rect = (id: string) => page.locator(`[data-box-id="${id}"]`).evaluate(el => ({
    x: parseFloat(el.style.left), y: parseFloat(el.style.top),
    w: parseFloat(el.style.width), h: parseFloat(el.style.height),
  }));
  const hub = await rect('hub');
  const midpoint = hub.x + hub.w / 2;
  const starts: Point[] = [];
  const oldStarts: Point[] = [];
  for (let i = 0; i < 5; i += 1) {
    const old = clipArrowShaft(hub, await rect(`target${i}`))!;
    const shaft = svgPoints((await page.locator(`[data-arrow-id="edge${i}"]`).getAttribute('d'))!)[0];
    expect(shaft).toHaveLength(2);
    expect(shaft[0].y).toBeCloseTo(hub.y + hub.h);
    expect(Math.abs(shaft[0].x - midpoint)).toBeLessThan(Math.abs(old.start.x - midpoint));
    starts.push(shaft[0]);
    oldStarts.push(old.start);
    if (i) expect(starts[i].x - starts[i - 1].x).toBeGreaterThan((oldStarts[i].x - oldStarts[i - 1].x) / 2);
  }
  await page.getByRole('button', { name: /^Zoom \d+%$/ }).click();
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.screenshot({ path: info.outputPath('midpoint-branching.png') });
  await replaceFile(file, JSON.stringify({ ...board, arrows: Object.fromEntries(
    Object.entries(arrows).map(([id, edge]) => [id, { from: edge.to, to: edge.from }]),
  ) }));
  for (let i = 0; i < 5; i += 1) {
    await expect.poll(async () => {
      const shaft = svgPoints((await page.locator(`[data-arrow-id="edge${i}"]`).getAttribute('d'))!)[0];
      const end = shaft.at(-1)!;
      return Math.hypot(end.x - starts[i].x, end.y - starts[i].y);
    }).toBeLessThan(0.000001);
  }
  expect((await disk(file)).boxes).toEqual(boxes);
});

test('a near-equal detour uses roomy right-angle bends and an interior approach after movement', async ({ desk }, info) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Corner routing.whiteboard');
  const board = {
    schemaVersion: 1,
    boxes: {
      source: { x: 128, y: 67, text: 'node 1', width: 96 },
      left: { x: 64, y: 168, text: 'node 2', width: 96 },
      right: { x: 201, y: 168, text: 'node 3', width: 96 },
      target: { x: 238, y: 266, text: 'asfdsadf', width: 120 },
    },
    arrows: {
      edge0: { from: 'source', to: 'left' },
      edge1: { from: 'source', to: 'right' },
      edge4: { from: 'source', to: 'target' },
    },
  };
  await replaceFile(file, JSON.stringify(board));
  await desk.open(file);
  const arrow = page.locator('[data-arrow-id="edge4"]');
  await expect(arrow).toBeVisible();
  async function verifyDetour() {
    const d = (await arrow.getAttribute('d'))!;
    const commands = d.split(' M ')[0].match(/[MLQ][^MLQ]*/g)!;
    let at = { x: 0, y: 0 };
    let lastStraight = 0;
    let bends = 0;
    const axisAligned = (a: Point, b: Point) => expect(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeLessThan(0.000001);
    for (const command of commands) {
      const values = command.slice(1).trim().split(/\s+/).map(Number);
      const first = { x: values[0], y: values[1] };
      if (command.startsWith('L')) {
        axisAligned(at, first);
        lastStraight = Math.hypot(first.x - at.x, first.y - at.y);
      } else if (command.startsWith('Q')) {
        const end = { x: values[2], y: values[3] };
        axisAligned(at, first);
        axisAligned(first, end);
        expect((first.x - at.x) * (end.x - first.x) + (first.y - at.y) * (end.y - first.y)).toBeCloseTo(0);
        expect(Math.hypot(first.x - at.x, first.y - at.y)).toBeGreaterThanOrEqual(8);
        expect(Math.hypot(end.x - first.x, end.y - first.y)).toBeGreaterThanOrEqual(8);
        bends += 1;
        at = end;
        continue;
      }
      at = first;
    }
    expect(bends).toBeGreaterThan(0);
    expect(lastStraight).toBeGreaterThanOrEqual(10.5);
    const target = await page.locator('[data-box-id="target"]').evaluate(el => ({
      x: parseFloat(el.style.left), y: parseFloat(el.style.top), h: parseFloat(el.style.height),
    }));
    expect(at.x).toBeCloseTo(target.x);
    expect(at.y - target.y).toBeGreaterThan(8);
    expect(target.y + target.h - at.y).toBeGreaterThan(8);
    await verifyStroke(arrow, page.locator('[data-box-id="left"]'));
    await verifyStroke(arrow, page.locator('[data-box-id="right"]'));
    return d;
  }
  const initial = await verifyDetour();
  await page.screenshot({ path: info.outputPath('corner-detour.png') });
  board.boxes.source.x += 6;
  board.boxes.target.x += 20;
  board.boxes.target.y -= 4;
  await replaceFile(file, JSON.stringify(board));
  await expect(arrow).not.toHaveAttribute('d', initial);
  await verifyDetour();
});

test('tree router shares bends between pointer previews and canvas selection', async ({ desk }) => {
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
  await page.mouse.move(targetLeft - 40, target.y, { steps: 8 });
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

  await page.getByTestId('canvas').dispatchEvent('wheel', {
    ctrlKey: true, deltaY: 500, clientX: target.x, clientY: target.y, bubbles: true, cancelable: true,
  });
  await expect(page.getByRole('button', { name: 'Zoom 5%' })).toBeVisible();
  await verifyStroke(arrow, wall);
  await expect(blocked).toHaveAttribute('data-blocked-count', '1');
});
