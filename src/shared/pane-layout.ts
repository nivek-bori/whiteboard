/** A split counts against the axis it divides. Leaves keep stable React keys. */
export type Side = 'left' | 'right' | 'top' | 'bottom';
export type Pane = { id: string; kind: 'leaf' };
export type Split = { id: string; kind: 'split'; axis: 'x' | 'y'; ratio: number; a: Layout; b: Layout };
export type Layout = Pane | Split;
export interface Box { x: number; y: number; w: number; h: number }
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

function findNode(root: Layout, id: string): Layout | undefined {
  if (root.id === id) return root;
  if (root.kind === 'split') return findNode(root.a,id) ?? findNode(root.b,id);
}

/** Collapse the original parent before checking the proposed split against the limits. */
export function movePane(root: Layout, source: string, target: string, side: Side): Layout | null {
  if (source === target || findNode(root,source)?.kind !== 'leaf') return null;
  return splitPane(closeLeaf(root,source),target,source,side);
}

export function nextFocus(root: Layout, removed: string): string | undefined {
  if (root.kind === 'leaf') return;
  const sibling = root.a.id === removed ? root.b : root.b.id === removed ? root.a : null;
  if (!sibling) return nextFocus(root.a,removed) ?? nextFocus(root.b,removed);
  let leaf = sibling;
  while (leaf.kind === 'split') leaf = leaf.a;
  return leaf.id;
}

export function splitPane(root: Layout, target: string, id: string, side: Side): Layout | null {
  if (findNode(root,id)) return null;
  const incoming: Pane = {kind:'leaf', id};
  let dividerId = 'split-' + id;
  while (findNode(root,dividerId)) dividerId += '-next';
  const first = side === 'left' || side === 'top';
  const next = modify(root,target,old => old.kind !== 'leaf' ? old : ({
    kind:'split', id:dividerId, axis:side === 'left' || side === 'right' ? 'x' : 'y',
    ratio:.5, a:first ? incoming : old, b:first ? old : incoming,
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

export function dropSide(x:number,y:number,w:number,h:number): Side | null {
  if (w <= 0 || h <= 0 || x < 0 || y < 0 || x > w || y > h) return null;
  const dx = x/w, dy = y/h;
  if (Math.min(dx,1-dx) <= Math.min(dy,1-dy)) return dx < .5 ? 'left' : 'right';
  return dy < .5 ? 'top' : 'bottom';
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
