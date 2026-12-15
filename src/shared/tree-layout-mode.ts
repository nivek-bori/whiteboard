/** Numeric blends run from compact branches (0) to fewer crossings (1). */
export type TreeLayoutStructure = 'compact' | 'crossings' | number;
export type TreeLayoutEngine = 'ranked' | 'physics';
export type TreeLayoutMode = TreeLayoutStructure | { blend: number; spacing: number; engine?: TreeLayoutEngine };
export type TreeLayoutChange = TreeLayoutMode | { spacing: number } | { engine: TreeLayoutEngine };

export const defaultTreeLayoutMode = 'crossings' as const;
export const treeLayoutSpacingBounds = { min: 0.5, max: 1.5, default: 1 } as const;

export function treeLayoutEngine(mode: TreeLayoutMode): TreeLayoutEngine {
  return typeof mode === 'object' && mode.engine === 'physics' ? 'physics' : 'ranked';
}

export function treeLayoutBlend(mode: TreeLayoutMode): number {
  const blend = typeof mode === 'object' ? mode.blend : mode;
  if (blend === 'compact') return 0;
  if (blend === 'crossings' || !Number.isFinite(blend)) return 1;
  return Math.min(1, Math.max(0, blend));
}

export function isTreeLayoutSpacing(value: unknown): value is number {
  return typeof value === 'number' && value >= treeLayoutSpacingBounds.min && value <= treeLayoutSpacingBounds.max;
}

export function treeLayoutSpacing(mode: TreeLayoutMode): number {
  return typeof mode === 'object' && isTreeLayoutSpacing(mode.spacing) ? mode.spacing : treeLayoutSpacingBounds.default;
}
