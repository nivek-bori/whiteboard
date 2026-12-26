/** A split counts against the axis it divides. Leaves keep stable React keys. */
export type Side = 'left' | 'right' | 'top' | 'bottom';
export type IncomingPaneRatio = 0.25 | 0.5;
export type Pane = { id: string; kind: 'leaf' };
export type Split = { id: string; kind: 'split'; axis: 'x' | 'y'; ratio: number; a: Layout; b: Layout };
export type Layout = Pane | Split;
export interface Box { x: number; y: number; w: number; h: number }

export function paneShortcutOrder(leaves: ReadonlyMap<string, Box>): string[] {
  return [...leaves].sort(([, a], [, b]) => a.x - b.x || a.y - b.y).map(([id]) => id);
}

export type Divider = Box & Pick<Split, 'id' | 'axis' | 'ratio'> & {
  range: number; start: number; low: number; high: number; offset: number;
};
export const firstPane: Pane = { id: 'main', kind: 'leaf' };
export const paneMinWidth = 244;
export const paneMinHeight = 180;
export function metrics(tree: Layout): { cols: number; rows: number; depth: number } {
  if (tree.kind === 'leaf') return { cols: 1, rows: 1, depth: 0 };
  const a = metrics(tree.a), b = metrics(tree.b);
  return {
    cols: tree.axis === 'x' ? a.cols + b.cols : Math.max(a.cols,b.cols),
    rows: tree.axis === 'y' ? a.rows + b.rows : Math.max(a.rows,b.rows),
    depth: 1 + Math.max(a.depth,b.depth),
  };
}

function modify(tree: Layout, id: string, update: (node: Layout) => Layout): Layout {
  if (tree.id === id) return update(tree);
  if (tree.kind === 'leaf') return tree;
  const a = modify(tree.a,id,update), b = modify(tree.b,id,update);
  return tree.a === a && tree.b === b ? tree : { ...tree, a, b };
}

export function leafIds(root: Layout): string[] {
  return root.kind === 'leaf' ? [root.id] : [...leafIds(root.a), ...leafIds(root.b)];
}

function findNode(root: Layout, id: string): Layout | undefined {
  if (root.id === id) return root;
  if (root.kind === 'split') return findNode(root.a,id) ?? findNode(root.b,id);
}

/** Collapse the original parent before checking the proposed split against the limits. */
export function movePane(root: Layout, source: string, target: string, side: Side, incomingRatio: IncomingPaneRatio = 0.5): Layout | null {
  if (source === target || findNode(root,source)?.kind !== 'leaf') return null;
  return splitPane(closeLeaf(root,source),target,source,side,incomingRatio);
}

/** The incoming pane takes the target's slot; its own old slot collapses like a closed pane. */
export function replacePane(root: Layout, source: string, target: string): Layout | null {
  if (source === target || findNode(root,source)?.kind !== 'leaf') return null;
  return replaceLeaf(closeLeaf(root,source),target,source);
}

/** Swap a leaf for a brand-new pane without touching any ratio or sibling order. */
export function replaceLeaf(root: Layout, target: string, id: string): Layout | null {
  if (findNode(root,target)?.kind !== 'leaf' || findNode(root,id)) return null;
  return modify(root,target,() => ({kind:'leaf', id}));
}

export function nextFocus(root: Layout, removed: string): string | undefined {
  if (root.kind === 'leaf') return;
  const sibling = root.a.id === removed ? root.b : root.b.id === removed ? root.a : null;
  if (!sibling) return nextFocus(root.a,removed) ?? nextFocus(root.b,removed);
  let leaf = sibling;
  while (leaf.kind === 'split') leaf = leaf.a;
  return leaf.id;
}

export function splitPane(root: Layout, target: string, id: string, side: Side, incomingRatio: IncomingPaneRatio = 0.5): Layout | null {
  if (findNode(root,id)) return null;
  const incoming: Pane = {kind:'leaf', id};
  let dividerId = 'split-' + id;
  while (findNode(root,dividerId)) dividerId += '-next';
  const first = side === 'left' || side === 'top';
  const next = modify(root,target,old => old.kind !== 'leaf' ? old : ({
    kind:'split', id:dividerId, axis:side === 'left' || side === 'right' ? 'x' : 'y',
    ratio:first ? incomingRatio : 1-incomingRatio, a:first ? incoming : old, b:first ? old : incoming,
  }));
  const {cols,rows,depth} = metrics(next);
  if (next === root || cols > 4 || rows > 4 || depth > 4) return null;
  return next;
}

export function resizePane(root: Layout,id:string,ratio:number) {
  return modify(root,id,node => node.kind === 'split' && Number.isFinite(ratio)
    ? {...node,ratio:Math.max(0,Math.min(1,ratio))} : node);
}

export function closeLeaf(tree: Layout, id: string): Layout {
  if (tree.kind === 'leaf') return tree;
  if (tree.a.id === id) return tree.b;
  if (tree.b.id === id) return tree.a;
  return {...tree,a:closeLeaf(tree.a,id),b:closeLeaf(tree.b,id)};
}

export type PaneDrop = {mode:'replace'} | {mode:'split';side:Side;incomingRatio:IncomingPaneRatio};

export function paneDrop(x:number,y:number,w:number,h:number): PaneDrop | null {
  if (![x,y,w,h].every(Number.isFinite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x > w || y > h) return null;
  const horizontal = x/w, vertical = y/h;
  if (vertical < 1/3) return {mode:'split',side:'top',incomingRatio:.5};
  if (vertical >= 2/3) return {mode:'split',side:'bottom',incomingRatio:.5};
  if (horizontal < .2) return {mode:'split',side:'left',incomingRatio:.25};
  if (horizontal >= .8) return {mode:'split',side:'right',incomingRatio:.25};
  if (horizontal < .4) return {mode:'split',side:'left',incomingRatio:.5};
  if (horizontal >= .6) return {mode:'split',side:'right',incomingRatio:.5};
  return {mode:'replace'};
}

const pixels = (count:number, min:number) => count * (min + 1) - 1;
export function panes(root:Layout, width:number, height:number) {
  const leaves = new Map<string,Box>(), dividers:Divider[] = [];
  const size = metrics(root);
  const w = Math.max(width,pixels(size.cols,paneMinWidth)), h = Math.max(height,pixels(size.rows,paneMinHeight));
  function visit(tree: Layout, box:Box) {
    if (tree.kind === 'leaf') { leaves.set(tree.id,box); return; }
    const {id,axis,ratio,a,b} = tree;
    const x = axis === 'x';
    const minimum = (node: Layout) => x ? pixels(metrics(node).cols,paneMinWidth) : pixels(metrics(node).rows,paneMinHeight);
    const range = (x ? box.w : box.h)-1, low = minimum(a), high = range-minimum(b);
    const offset = Math.max(low,Math.min(high,Math.round(range*ratio)));
    const line = x ? { ...box,x:box.x+offset,w:1 } : { ...box,y:box.y+offset,h:1 };
    dividers.push({...line, id,axis,ratio,range,low,high,offset,start:x?box.x:box.y});
    visit(a,x?{...box,w:offset}:{...box,h:offset});
    visit(b,x?{...box,x:line.x+1,w:range-offset}:{...box,y:line.y+1,h:range-offset});
  }
  visit(root,{x:0,y:0,w,h});
  return {leaves,dividers,w,h};
}
