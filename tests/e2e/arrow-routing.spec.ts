import path from 'node:path';
import { type Locator } from 'playwright';
import { quadraticChords, segmentIntersectsRect, type Point, type Rect } from '../../src/shared/geometry';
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

async function readRect(box: Locator): Promise<Rect> {
  return box.evaluate(el => ({
    x: parseFloat(el.style.left), y: parseFloat(el.style.top),
    w: parseFloat(el.style.width), h: parseFloat(el.style.height),
  }));
}

async function verifyEndpoints(path: Locator, source: Locator, target: Locator) {
  const d = (await path.getAttribute('d'))!;
  const commands = d.split(' M ')[0].match(/[MLQ][^MLQ]*/g)!;
  const values = commands.map(command => command.slice(1).trim().split(/\s+/).map(Number));
  const start = { x: values[0][0], y: values[0][1] };
  let at = start;
  let first: Point | undefined;
  let last: Point | undefined;
  for (let i = 1; i < commands.length; i += 1) {
    const control = commands[i][0] === 'Q' ? { x: values[i][0], y: values[i][1] } : undefined;
    const end = { x: values[i][control ? 2 : 0], y: values[i][control ? 3 : 1] };
    const incoming = { x: (control ?? end).x - at.x, y: (control ?? end).y - at.y };
    const outgoing = { x: end.x - (control ?? at).x, y: end.y - (control ?? at).y };
    if (!first && Math.hypot(incoming.x, incoming.y) > 1e-9) first = incoming;
    if (Math.hypot(outgoing.x, outgoing.y) > 1e-9) last = outgoing;
    at = end;
  }
  expect(first).toBeDefined();
  expect(last).toBeDefined();
  const from = await readRect(source);
  const to = await readRect(target);
  function verify(point: Point, outward: Point, box: Rect, other: Rect) {
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    const dx = other.x + other.w / 2 - cx, dy = other.y + other.h / 2 - cy;
    const sides = [
      { vertical: true, edge: box.x, normal: -1 },
      { vertical: true, edge: box.x + box.w, normal: 1 },
      { vertical: false, edge: box.y, normal: -1 },
      { vertical: false, edge: box.y + box.h, normal: 1 },
    ];
    const valid = sides.some(side => {
      if (Math.abs((side.vertical ? point.x : point.y) - side.edge) > 0.001) return false;
      const normal = side.normal * (side.vertical ? outward.x : outward.y);
      const tangent = side.vertical ? outward.y : outward.x;
      if (Math.atan2(normal, Math.abs(tangent)) * 180 / Math.PI <= 40) return false;
      const low = side.vertical ? box.y : box.x;
      const span = side.vertical ? box.h : box.w;
      const midpoint = low + span / 2;
      const denominator = side.normal * (side.vertical ? dx : dy);
      const projected = Math.abs(denominator) < 1e-9 ? midpoint
        : midpoint + (side.vertical ? dy : dx) * (side.vertical ? box.w : box.h) / 2 / denominator;
      const natural = Math.max(low, Math.min(low + span, projected));
      const position = side.vertical ? point.y : point.x;
      return position >= Math.min(natural, midpoint) - 0.001 && position <= Math.max(natural, midpoint) + 0.001;
    });
    expect(valid, JSON.stringify({ point, outward, box, other })).toBe(true);
  }
  verify(start, first!, from, to);
  verify(at, { x: -last!.x, y: -last!.y }, to, from);
  return { d, start, end: at, bends: commands.filter(command => command[0] === 'Q').length };
}

test('dragging a one-line box through a full orbit keeps both arrow endpoints continuous', async ({ desk }, info) => {
  test.setTimeout(90000);
  const { page } = desk;
  const file = path.join(desk.dir, 'Continuous attachments.whiteboard');
  await replaceFile(file, JSON.stringify({
    schemaVersion: 1,
    boxes: {
      source: { x: 450, y: 334, text: 'One line', width: 200 },
      target: { x: 730, y: 334, text: 'Moving', width: 160 },
      upper: { x: 50, y: -50, text: '.', width: 20 },
      lower: { x: 1050, y: 750, text: '.', width: 20 },
    },
    arrows: { forward: { from: 'source', to: 'target' }, reverse: { from: 'target', to: 'source' } },
  }));
  await desk.open(file);
  const source = page.locator('[data-box-id="source"]');
  const target = page.locator('[data-box-id="target"]');
  await expect(desk.arrows).toHaveCount(2);
  const fixed = (await source.boundingBox())!;
  const scale = fixed.width / 200;
  const center = { x: fixed.x + fixed.width / 2, y: fixed.y + fixed.height / 2 };
  const read = () => page.evaluate(() => {
    const boxes = ['source', 'target'].map(id => {
      const el = document.querySelector<HTMLElement>('[data-box-id="' + id + '"]')!;
      return { x: parseFloat(el.style.left), y: parseFloat(el.style.top) };
    });
    const positions = ['forward', 'reverse'].flatMap((id, index) => {
      const d = document.querySelector('[data-arrow-id="' + id + '"]')!.getAttribute('d')!;
      const commands = d.split(' M ')[0].match(/[MLQ][^MLQ]*/g)!;
      const numbers = (s: string) => s.slice(1).trim().split(/\s+/).map(Number);
      const first = numbers(commands[0]);
      const last = numbers(commands.at(-1)!).slice(-2);
      return [first, last].map((point, end) => ({
        x: point[0] - boxes[(index + end) % 2].x,
        y: point[1] - boxes[(index + end) % 2].y,
      }));
    });
    return [...positions, boxes[1]];
  });
  const grab = await interior(target, 0.5, 0.5);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.keyboard.down('Meta');
  await page.mouse.move(grab.x, grab.y + 12);
  await page.mouse.move(grab.x, grab.y);
  let previous = await read();
  for (let step = 1; step <= 720; step += 1) {
    const angle = step * Math.PI / 360;
    await page.mouse.move(center.x + 260 * scale * Math.cos(angle), center.y + 260 * scale * Math.sin(angle));
    const current = await read();
    expect(current[4].x).toBeCloseTo(470 + 260 * Math.cos(angle), 0);
    expect(current[4].y).toBeCloseTo(334 + 260 * Math.sin(angle), 0);
    for (let end = 0; end < 4; end += 1) {
      expect(Math.hypot(current[end].x - previous[end].x, current[end].y - previous[end].y), `${step / 2}°, endpoint ${end}`).toBeLessThan(14);
    }
    previous = current;
    if ([18, 90, 360].includes(step)) await page.screenshot({ path: info.outputPath(`orbit-${step / 2}.png`) });
  }
  await page.mouse.up();
  await page.keyboard.up('Meta');
  await verifyEndpoints(page.locator('[data-arrow-id="forward"]'), source, target);
  await verifyEndpoints(page.locator('[data-arrow-id="reverse"]'), target, source);
});

test('branching and converging arrows obey current-layout endpoint rules without moving items', async ({ desk }) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Endpoint rules.whiteboard');
  const boxes = {
    hub: { x: 100, y: 40, text: 'Shared starting point\nSeveral paths leave this item\nEach keeps its own position', width: 380 },
    ...Object.fromEntries([-180, -10, 160, 330, 500].map((x, i) => [
      'target' + i, { x, y: 350, text: ['Research', 'Sketches', 'Prototype', 'Feedback', 'Delivery'][i], width: 140 },
    ])),
  };
  const arrows = Object.fromEntries(Array.from({ length: 5 }, (_, i) => ['edge' + i, { from: 'hub', to: 'target' + i }]));
  const board = { schemaVersion: 1, boxes, arrows };
  await replaceFile(file, JSON.stringify(board));
  await desk.open(file);
  await expect(desk.arrows).toHaveCount(5);
  const box = (id: string) => page.locator('[data-box-id="' + id + '"]');
  for (let i = 0; i < 5; i += 1) await verifyEndpoints(page.locator('[data-arrow-id="edge' + i + '"]'), box('hub'), box('target' + i));
  const before = (await desk.arrows.first().getAttribute('d'))!;
  await replaceFile(file, JSON.stringify({ ...board, arrows: Object.fromEntries(
    Object.entries(arrows).map(([id, edge]) => [id, { from: edge.to, to: edge.from }]),
  ) }));
  await expect(desk.arrows.first()).not.toHaveAttribute('d', before);
  for (let i = 0; i < 5; i += 1) await verifyEndpoints(page.locator('[data-arrow-id="edge' + i + '"]'), box('target' + i), box('hub'));
  expect((await disk(file)).boxes).toEqual(boxes);
});

test('the reported staircase keeps a straight middle with valid soft endpoint bends', async ({ desk }, info) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Straight first.whiteboard');
  const board = {
    schemaVersion: 1,
    boxes: {
      source: { x: 128, y: 67, text: 'node 1', width: 96 },
      left: { x: 64, y: 168, text: 'node 2', width: 96 },
      right: { x: 176, y: 168, text: 'node 3', width: 96 },
      target: { x: 320, y: 145, text: 'asfdsadf', width: 120 },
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
  const source = page.locator('[data-box-id="source"]');
  const target = page.locator('[data-box-id="target"]');
  await expect(arrow).toBeVisible();
  const first = await verifyEndpoints(arrow, source, target);
  expect(first.bends).toBeLessThanOrEqual(2);
  await page.screenshot({ path: info.outputPath('straight-first-routing.png') });
  board.boxes.target.x += 12;
  board.boxes.target.y += 4;
  await replaceFile(file, JSON.stringify(board));
  await expect(arrow).not.toHaveAttribute('d', first.d);
  expect((await verifyEndpoints(arrow, source, target)).bends).toBeLessThanOrEqual(2);
});

test('obstructed routes keep valid endpoints and immediately simplify when the corridor clears', async ({ desk }, info) => {
  const { page } = desk;
  const file = path.join(desk.dir, 'Detour rules.whiteboard');
  const board = {
    schemaVersion: 1,
    boxes: {
      source: { x: 128, y: 67, text: 'node 1', width: 96 },
      left: { x: 64, y: 168, text: 'node 2', width: 96 },
      right: { x: 201, y: 168, text: 'node 3', width: 96 },
      target: { x: 238, y: 266, text: 'asfdsadf', width: 120 },
    },
    arrows: { edge: { from: 'source', to: 'target' } },
  };
  await replaceFile(file, JSON.stringify(board));
  await desk.open(file);
  const arrow = desk.arrows.first();
  const box = (id: string) => page.locator('[data-box-id="' + id + '"]');
  await expect(arrow).toBeVisible();
  const initial = await verifyEndpoints(arrow, box('source'), box('target'));
  expect(initial.bends).toBeGreaterThan(0);
  expect(initial.bends).toBeLessThanOrEqual(3);
  await verifyStroke(arrow, box('left'));
  await verifyStroke(arrow, box('right'));
  await page.screenshot({ path: info.outputPath('minimal-detour-routing.png') });
  board.boxes.right.x = 176;
  board.boxes.target.x = 320;
  board.boxes.target.y = 145;
  await replaceFile(file, JSON.stringify(board));
  await expect(arrow).not.toHaveAttribute('d', initial.d);
  expect((await verifyEndpoints(arrow, box('source'), box('target'))).bends).toBeLessThanOrEqual(2);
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
