import { describe, expect, it } from 'vitest';
import {
  closeLeaf, paneDrop, firstPane, metrics, movePane, nextFocus, paneMinHeight, paneMinWidth, panes, paneShortcutOrder, replaceLeaf, replacePane,
  resizePane, splitPane,
  type Layout, type Pane, type Side, type Split,
} from '../../src/shared/pane-layout';

function split(root: Layout, target: string, id: string, side: Side): Layout {
  const result = splitPane(root, target, id, side);
  if (!result) throw new Error(`Could not split ${target} ${side} as ${id}`);
  return result;
}

function grid(cols: number, rows: number, prefix = 'g'): Layout {
  if (cols === 1 && rows === 1) return { kind: 'leaf', id: `${prefix}-leaf` };
  const axis = cols > 1 ? 'x' : 'y';
  const before = axis === 'x' ? Math.floor(cols / 2) : Math.floor(rows / 2);
  const after = axis === 'x' ? cols - before : rows - before;
  const a = axis === 'x' ? grid(before, rows, `${prefix}-a`) : grid(cols, before, `${prefix}-a`);
  const b = axis === 'x' ? grid(after, rows, `${prefix}-b`) : grid(cols, after, `${prefix}-b`);
  return { kind: 'split', id: `${prefix}-split`, axis, ratio: 0.5, a, b };
}

function leafIds(layout: Layout): string[] {
  return layout.kind === 'leaf' ? [layout.id] : [...leafIds(layout.a), ...leafIds(layout.b)];
}

function expectMinimumLeaves(layout: Layout, width: number, height: number) {
  const geometry = panes(layout, width, height);
  for (const box of geometry.leaves.values()) {
    expect(box.w).toBeGreaterThanOrEqual(paneMinWidth);
    expect(box.h).toBeGreaterThanOrEqual(paneMinHeight);
  }
  return geometry;
}

describe('pane shortcut order', () => {
  it('reads visual columns top to bottom even when the split tree visits rows first', () => {
    let layout = split(firstPane, 'main', 'bottom-left', 'bottom');
    layout = split(layout, 'main', 'top-right', 'right');
    layout = split(layout, 'bottom-left', 'bottom-right', 'right');
    const { leaves } = panes(layout, 900, 600);
    expect(leafIds(layout)).toEqual(['main', 'top-right', 'bottom-left', 'bottom-right']);
    expect(paneShortcutOrder(leaves)).toEqual(['main', 'bottom-left', 'top-right', 'bottom-right']);
  });

  it('uses the displayed left edge to order panes with staggered dividers', () => {
    let layout = split(firstPane, 'main', 'bottom-left', 'bottom');
    layout = split(layout, 'main', 'top-right', 'right');
    layout = split(layout, 'bottom-left', 'bottom-right', 'right');
    layout = resizePane(layout, 'split-top-right', .65);
    layout = resizePane(layout, 'split-bottom-right', .35);
    expect(paneShortcutOrder(panes(layout, 1000, 600).leaves))
      .toEqual(['main', 'bottom-left', 'bottom-right', 'top-right']);
  });
});

describe('pane layout split geometry', () => {
  it.each([
    ['left', 'x', 'incoming', 'main'],
    ['right', 'x', 'main', 'incoming'],
    ['top', 'y', 'incoming', 'main'],
    ['bottom', 'y', 'main', 'incoming'],
  ] as const)('%s creates the expected orientation and child order', (side, axis, a, b) => {
    const layout = splitPane(firstPane, 'main', 'incoming', side)! as Split;
    expect(layout).toMatchObject({ kind: 'split', axis, ratio: 0.5, a: { id: a }, b: { id: b } });
    expect(metrics(layout)).toEqual({ cols: axis === 'x' ? 2 : 1, rows: axis === 'y' ? 2 : 1, depth: 1 });
  });

  it('rounds odd pixel spans deterministically while preserving the one pixel divider', () => {
    const horizontal = split(firstPane, 'main', 'right', 'right');
    const x = panes(horizontal, 500, 300);
    expect(x.dividers[0]).toMatchObject({ axis: 'x', range: 499, offset: 250, low: 244, high: 255 });
    expect(x.leaves.get('main')).toMatchObject({ x: 0, w: 250 });
    expect(x.leaves.get('right')).toMatchObject({ x: 251, w: 249 });
    expect(x.leaves.get('main')!.w + x.leaves.get('right')!.w + 1).toBe(x.w);

    const vertical = split(firstPane, 'main', 'lower', 'bottom');
    const y = panes(vertical, 300, 400);
    expect(y.dividers[0]).toMatchObject({ axis: 'y', range: 399, offset: 200 });
    expect(y.leaves.get('main')).toMatchObject({ y: 0, h: 200 });
    expect(y.leaves.get('lower')).toMatchObject({ y: 201, h: 199 });
    expect(y.leaves.get('main')!.h + y.leaves.get('lower')!.h + 1).toBe(y.h);
  });

  it('replaces only in the middle fifth of the middle-height band', () => {
    for (const [x,y] of [[40,100/3],[50,50],[59.99,66.66]]) {
      expect(paneDrop(x,y,100,100)).toEqual({mode:'replace'});
    }
    expect(paneDrop(100,50,200,100)).toEqual({mode:'replace'});
  });

  it('uses exact third boundaries for half-height splits', () => {
    expect(paneDrop(50, 99.999, 100, 300)).toEqual({ mode: 'split', side: 'top', incomingRatio: .5 });
    expect(paneDrop(50, 100, 100, 300)).toEqual({ mode: 'replace' });
    expect(paneDrop(50, 199.999, 100, 300)).toEqual({ mode: 'replace' });
    expect(paneDrop(50, 200, 100, 300)).toEqual({ mode: 'split', side: 'bottom', incomingRatio: .5 });
  });

  it.each([
    [-1,20,100,100], [20,101,100,100], [1,1,0,100],
    [1,1,100,-1], [NaN,1,100,100], [1,Infinity,100,100], [1,1,Infinity,100],
  ])('ignores invalid or out-of-bounds geometry (%s,%s,%s,%s)', (x,y,width,height) => {
    expect(paneDrop(x,y,width,height)).toBeNull();
  });

  it.each([
    [0,50,'left',.25], [19.99,50,'left',.25], [20,50,'left',.5], [39.99,50,'left',.5],
    [60,50,'right',.5], [79.99,50,'right',.5], [80,50,'right',.25], [100,50,'right',.25],
    [0,0,'top',.5], [100,24.99,'top',.5], [0,75,'bottom',.5], [100,100,'bottom',.5],
  ])('targets (%i, %i) as a %s split with incoming share %s', (x, y, side, incomingRatio) => {
    expect(paneDrop(x,y,100,100)).toEqual({mode:'split',side,incomingRatio});
  });

  it.each([['left', .25], ['right', .75]] as const)(
    'places the incoming %s pane at quarter width while enforcing minimums', (side, ratio) => {
      const split = splitPane(firstPane, 'main', 'incoming', side, .25)! as Split;
      expect(split).toMatchObject({ axis: 'x', ratio });
      expect(panes(split, 1001, 400).leaves.get('incoming')?.w).toBe(250);
      const narrow = expectMinimumLeaves(split, 620, 400);
      expect(narrow.leaves.get('incoming')?.w).toBe(paneMinWidth);
    },
  );

  it('lays out nested staggered splits with stable leaf IDs and valid minimum dimensions', () => {
    let layout = split(firstPane, 'main', 'right', 'right');
    layout = split(layout, 'main', 'lower-left', 'bottom');
    layout = split(layout, 'right', 'far-right', 'right');
    expect(metrics(layout)).toEqual({ cols: 3, rows: 2, depth: 2 });
    expect(leafIds(layout)).toEqual(['main', 'lower-left', 'right', 'far-right']);
    const geometry = expectMinimumLeaves(layout, 900, 600);
    expect(geometry.leaves.get('main')!.y).toBe(0);
    expect(geometry.leaves.get('lower-left')!.y).toBeGreaterThan(0);
    expect(geometry.leaves.get('right')!.x).toBeGreaterThan(geometry.leaves.get('main')!.x);
    expect(geometry.leaves.get('far-right')!.x).toBeGreaterThan(geometry.leaves.get('right')!.x);
    expect(geometry.dividers).toHaveLength(3);
  });
});

describe('pane layout limits and resizing', () => {
  it('admits a balanced 4 by 4 grid and rejects fifth rows, columns, and split levels', () => {
    const full = grid(4, 4);
    expect(metrics(full)).toEqual({ cols: 4, rows: 4, depth: 4 });
    expect(leafIds(full)).toHaveLength(16);
    expect(splitPane(full, leafIds(full)[0], 'fifth-column', 'right')).toBeNull();
    expect(splitPane(full, leafIds(full)[0], 'fifth-row', 'bottom')).toBeNull();
    expect(splitPane(full, leafIds(full)[0], 'fifth-level', 'left')).toBeNull();
    expect(splitPane(full, 'missing-pane', 'unreachable', 'right')).toBeNull();
  });

  it('clamps ratios and divider offsets to retain the minimum pane size', () => {
    const original = split(firstPane, 'main', 'side', 'right') as Split;
    const atZero = resizePane(original, original.id, -10) as Split;
    const atOne = resizePane(original, original.id, 10) as Split;
    expect(atZero.ratio).toBe(0);
    expect(atOne.ratio).toBe(1);
    expect(panes(atZero, 900, 400).dividers[0]).toMatchObject({ low: 244, high: 655, offset: 244 });
    expect(panes(atOne, 900, 400).dividers[0]).toMatchObject({ low: 244, high: 655, offset: 655 });
    expectMinimumLeaves(atZero, 900, 400);
    expectMinimumLeaves(atOne, 900, 400);
  });

  it('maps keyboard-sized divider steps to clamped geometry at either bound', () => {
    const root = split(firstPane, 'main', 'side', 'right') as Split;
    const divider = panes(root, 900, 400).dividers[0];
    const keyboardRatio = (delta: number) => Math.max(divider.low, Math.min(divider.high, divider.offset + delta)) / divider.range;
    const step = resizePane(root, root.id, keyboardRatio(8));
    const shiftStep = resizePane(root, root.id, keyboardRatio(32));
    expect(panes(step, 900, 400).dividers[0].offset).toBe(divider.offset + 8);
    expect(panes(shiftStep, 900, 400).dividers[0].offset).toBe(divider.offset + 32);
    const edge = resizePane(root, root.id, keyboardRatio(32_000));
    expect(panes(edge, 900, 400).dividers[0].offset).toBe(divider.high);
  });

  it('keeps panes above their minimum width when the available workspace shrinks', () => {
    const twoColumns = split(firstPane, 'main', 'side', 'right');
    const threeColumns = split(twoColumns, 'side', 'third', 'right');
    const geometry = panes(threeColumns, 100, 100);
    expect(geometry.w).toBe(3 * (paneMinWidth + 1) - 1);
    expect(geometry.h).toBe(Math.max(100, paneMinHeight));
    expectMinimumLeaves(threeColumns, 100, 100);
  });

  it('promotes a closed leaf’s sibling subtree without losing its descendants', () => {
    const nested = split(split(firstPane, 'main', 'lower', 'bottom'), 'lower', 'right', 'right');
    const parent = nested as Split;
    const promoted = closeLeaf(nested, 'main');
    expect(promoted).toBe(parent.b);
    expect(leafIds(promoted)).toEqual(['lower', 'right']);
    expect(metrics(promoted)).toEqual({ cols: 2, rows: 1, depth: 1 });
    expect(closeLeaf(firstPane, 'main')).toEqual(firstPane);
  });
});

describe('moving panes', () => {
  it('applies the requested share to the destination after closing the source slot', () => {
    const root = split(firstPane, 'main', 'moving', 'right');
    const preview = paneDrop(90,50,100,100)!;
    if (preview.mode!=='split') throw new Error('Expected split zone');
    const moved = movePane(root, 'moving', 'main', preview.side, preview.incomingRatio)!;
    const geometry = panes(moved, 1201, 600);
    expect(geometry.leaves.get('moving')).toEqual({ x: 901, y: 0, w: 300, h: 600 });
    expect(geometry.leaves.get('main')?.w).toBe(900);
  });

  it('preserves leaf identities and unique dividers when a nested pane moves', () => {
    const root = split(split(firstPane, 'main', 'chat', 'right'), 'chat', 'graph', 'top');
    const moved = movePane(root,'chat','main','left')!;
    expect(leafIds(moved)).toEqual(['chat','main','graph']);
    const ids = panes(moved,1200,800).dividers.map(d=>d.id);
    expect(new Set(ids).size).toBe(2);
    expect(nextFocus(moved,'chat')).toBe('main');
    expect(nextFocus(moved,'graph')).toBe('chat');
    expect(movePane(root,'main','main','left')).toBeNull();
    expect(movePane(root,'absent','chat','right')).toBeNull();
    expect(movePane(root,'main','absent','right')).toBeNull();
    expect(leafIds(root)).toEqual(['main','graph','chat']);
  });
  it('makes space by detaching the source before testing the split limit', () => {
    const root = grid(4,1);
    const [a,b,c,d] = leafIds(root);
    expect(leafIds(movePane(root,d,a,'left')!)).toEqual([d,a,b,c]);
    expect(splitPane(root,a,d,'top')).toBeNull();
  });
});

describe('replacing panes', () => {
  function threeColumns() {
    const root = resizePane(split(split(firstPane, 'main', 'chat', 'right'), 'chat', 'graph', 'bottom'), 'split-chat', .3);
    return resizePane(root, 'split-graph', .7);
  }

  it('replaceLeaf swaps one leaf for a new id and keeps every ratio, divider and sibling order', () => {
    const root = threeColumns();
    const next = replaceLeaf(root, 'graph', 'fresh')!;
    expect(leafIds(next)).toEqual(['main', 'chat', 'fresh']);
    expect(panes(next, 1200, 800).dividers.map(({ id, ratio }) => [id, ratio]))
      .toEqual(panes(root, 1200, 800).dividers.map(({ id, ratio }) => [id, ratio]));
    expect(panes(next, 1200, 800).leaves.get('fresh')).toEqual(panes(root, 1200, 800).leaves.get('graph'));
    expect(leafIds(root)).toEqual(['main', 'chat', 'graph']);
  });

  it('replaceLeaf accepts the only pane and rejects missing targets, split ids and ids already in use', () => {
    expect(replaceLeaf(firstPane, 'main', 'other')).toEqual({ kind: 'leaf', id: 'other' });
    const root = threeColumns();
    expect(replaceLeaf(root, 'absent', 'fresh')).toBeNull();
    expect(replaceLeaf(root, (root as Split).id, 'fresh')).toBeNull();
    expect(replaceLeaf(root, 'graph', 'main')).toBeNull();
    expect(replaceLeaf(root, 'graph', 'graph')).toBeNull();
    expect(replaceLeaf(root, 'graph', (root as Split).id)).toBeNull();
  });

  it('replacePane closes the source and renames the target leaf to the source id', () => {
    const root = grid(3, 1);
    const [a, b, c] = leafIds(root);
    const next = replacePane(root, a, c)!;
    expect(leafIds(next)).toEqual([b, a]);
    expect(metrics(next)).toEqual({ cols: 2, rows: 1, depth: 1 });
    expect(leafIds(root)).toEqual([a, b, c]);
  });

  it('replacePane leaves the other panes’ ratios and sibling order unchanged', () => {
    const root = threeColumns();
    const next = replacePane(root, 'graph', 'main')!;
    expect(leafIds(next)).toEqual(['graph', 'chat']);
    const before = panes(root, 1200, 800), after = panes(next, 1200, 800);
    expect(after.dividers).toHaveLength(1);
    expect(after.dividers[0]).toMatchObject({ id: 'split-chat', ratio: .3, axis: 'x' });
    expect(after.leaves.get('chat')!.x).toBeGreaterThan(after.leaves.get('graph')!.x);
    expect(before.dividers.map(divider => divider.id)).toContain('split-chat');
  });

  it('replacePane collapses a sibling pair so the incoming pane fills the shared slot', () => {
    const root = split(firstPane, 'main', 'side', 'right');
    const next = replacePane(root, 'main', 'side')!;
    expect(next).toEqual({ kind: 'leaf', id: 'main' });
    expect(panes(next, 800, 600).leaves.get('main')).toMatchObject({ x: 0, y: 0, w: 800, h: 600 });
  });

  it('replacePane returns null for the same pane, missing panes and split ids', () => {
    const root = threeColumns();
    expect(replacePane(root, 'main', 'main')).toBeNull();
    expect(replacePane(root, 'absent', 'chat')).toBeNull();
    expect(replacePane(root, 'main', 'absent')).toBeNull();
    expect(replacePane(root, (root as Split).id, 'chat')).toBeNull();
    expect(replacePane(root, 'main', (root as Split).id)).toBeNull();
    expect(replacePane(firstPane, 'main', 'main')).toBeNull();
  });

  it('does not change the split limits', () => {
    const full = grid(4, 4);
    const [first, second] = leafIds(full);
    expect(leafIds(replacePane(full, first, second)!)).toHaveLength(15);
    expect(leafIds(replaceLeaf(full, first, 'fresh')!)).toHaveLength(16);
    expect(splitPane(full, first, 'fifth', 'right')).toBeNull();
  });
});
