import type { LayoutNode } from './tree-layout';

interface Band {
  left: number;
  right: number;
}

interface Contour {
  // Deepest band first, so prepending a parent is an amortized O(1) push.
  bands: Band[];
  origin: number;
}

interface Branch {
  node: LayoutNode;
  children: Branch[];
  contour: Contour;
  offset: number;
}

function childrenCount({ node }: Branch) {
  return node.children.length;
}

function orderFamily(family: Branch[]) {
  if (family.length < 3) return family;
  const ordered = [...family].sort((a, b) => childrenCount(b) - childrenCount(a) || b.node.parents.length - a.node.parents.length || a.node.index - b.node.index);
  const [middle, ...others] = ordered;
  if (childrenCount(middle) === childrenCount(ordered[ordered.length - 1])) return family;

  const left: Branch[] = [];
  const right: Branch[] = [];
  let leftWidth = 0;
  let rightWidth = 0;
  for (const branch of others) {
    if (leftWidth <= rightWidth) {
      left.push(branch);
      leftWidth += branch.node.w;
    } else {
      right.push(branch);
      rightWidth += branch.node.w;
    }
  }
  return [...left.reverse(), middle, ...right];
}

function packFamily(family: Branch[], gap: number): Contour {
  let merged: Contour = { bands: [], origin: 0 };
  for (const branch of family) {
    const child = branch.contour;
    const commonDepth = Math.min(merged.bands.length, child.bands.length);
    let offset = 0;
    if (commonDepth > 0) {
      offset = -Infinity;
      for (let depth = 1; depth <= commonDepth; depth++) {
        offset = Math.max(offset, merged.bands.at(-depth)!.right + merged.origin + gap
          - child.bands.at(-depth)!.left - child.origin);
      }
    }
    branch.offset = offset;
    child.origin += offset;

    // Reuse the deeper contour and touch only the shared bands. Each band in
    // the smaller array is consumed once, including in combs and long chains.
    const [base, smaller] = merged.bands.length >= child.bands.length ? [merged, child] : [child, merged];
    const delta = smaller.origin - base.origin;
    for (let depth = 1; depth <= commonDepth; depth++) {
      const band = base.bands.at(-depth)!;
      const other = smaller.bands.at(-depth)!;
      band.left = Math.min(band.left, other.left + delta);
      band.right = Math.max(band.right, other.right + delta);
    }
    merged = base;
  }
  return merged;
}

export function compactCenters(ranked: readonly LayoutNode[], gap: number): Map<LayoutNode, number> {
  const branches = new Map<LayoutNode, Branch>();
  const roots: Branch[] = [];
  for (const node of ranked) {
    const branch: Branch = { node, children: [], contour: { bands: [], origin: 0 }, offset: 0 };
    branches.set(node, branch);
    const parent = node.parents.find((candidate) => candidate.rank === node.rank - 1);
    if (parent) branches.get(parent)!.children.push(branch);
    else roots.push(branch);
  }

  for (let i = ranked.length - 1; i >= 0; i--) {
    const branch = branches.get(ranked[i])!;
    const children = orderFamily(branch.children);
    const contour = packFamily(children, gap);
    const nextBand = contour.bands.at(-1);
    if (nextBand) {
      const center = (nextBand.left + nextBand.right) / 2 + contour.origin;
      contour.origin -= center;
      for (const child of children) child.offset -= center;
    }
    const half = branch.node.w / 2;
    contour.bands.push({ left: -half - contour.origin, right: half - contour.origin });
    branch.contour = contour;
  }
  packFamily(orderFamily(roots), gap * 1.5);

  const centers = new Map<LayoutNode, number>();
  for (const root of roots) centers.set(root.node, root.offset);
  for (const node of ranked) {
    const center = centers.get(node)!;
    for (const child of branches.get(node)!.children) centers.set(child.node, center + child.offset);
  }
  return centers;
}
