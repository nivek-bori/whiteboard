/** Numeric blends run from compact branches (0) to fewer crossings (1). */
export type TreeLayoutMode = 'compact' | 'crossings' | number;

export const defaultTreeLayoutMode: TreeLayoutMode = 'crossings';

export function treeLayoutBlend(mode: TreeLayoutMode): number {
  if (mode === 'compact') return 0;
  if (mode === 'crossings' || !Number.isFinite(mode)) return 1;
  return Math.min(1, Math.max(0, mode));
}
