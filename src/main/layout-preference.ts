import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  defaultTreeLayoutMode, isTreeLayoutSpacing, treeLayoutBlend, treeLayoutEngine, treeLayoutSpacing,
  treeLayoutSpacingBounds, type TreeLayoutEngine, type TreeLayoutMode, type TreeLayoutStructure,
} from '../shared/tree-layout-mode';
import { writePreference } from './write-preference';

const filename = 'tree-layout.json';
function layoutStructure(value: unknown): TreeLayoutStructure | undefined {
  if (value === 'compact' || value === 0) return 'compact';
  if (value === 'crossings' || value === 1) return 'crossings';
  if (typeof value === 'number' && value > 0 && value < 1) return value;
  return undefined;
}

function composeLayout(mode: TreeLayoutStructure, spacing: number, engine: TreeLayoutEngine): TreeLayoutMode {
  if (engine === 'physics') return { blend: treeLayoutBlend(mode), spacing, engine };
  return spacing === treeLayoutSpacingBounds.default ? mode : { blend: treeLayoutBlend(mode), spacing };
}

export function readLayoutMode(userData: string): TreeLayoutMode {
  try {
    const saved = JSON.parse(readFileSync(join(userData, filename), 'utf8')) as
      { mode?: unknown; spacing?: unknown; engine?: unknown } | null;
    const mode = saved?.mode === 'short' ? 0.5 : layoutStructure(saved?.mode) ?? defaultTreeLayoutMode;
    const spacing = isTreeLayoutSpacing(saved?.spacing) ? saved.spacing : treeLayoutSpacingBounds.default;
    const engine = saved?.engine === 'physics' ? 'physics' : 'ranked';
    return composeLayout(mode, spacing, engine);
  } catch { /* Use the default for missing or unreadable settings. */ }
  return defaultTreeLayoutMode;
}

export function saveLayoutMode(userData: string, value: unknown): TreeLayoutMode {
  const previous = readLayoutMode(userData);
  let mode = layoutStructure(value);
  let spacing = treeLayoutSpacing(previous);
  let engine = treeLayoutEngine(previous);
  if (value && typeof value === 'object' && ('spacing' in value || 'engine' in value)) {
    mode = layoutStructure('blend' in value ? value.blend : treeLayoutBlend(previous));
    if ('spacing' in value) {
      if (!isTreeLayoutSpacing(value.spacing)) throw new Error('Unknown node spacing.');
      spacing = value.spacing;
    }
    if ('engine' in value) {
      if (value.engine !== 'ranked' && value.engine !== 'physics') throw new Error('Unknown tree layout engine.');
      engine = value.engine;
    }
  }
  if (mode === undefined) throw new Error('Unknown tree layout.');
  writePreference(userData, filename, engine === 'physics' ? { mode, spacing, engine } : { mode, spacing });
  return composeLayout(mode, spacing, engine);
}
