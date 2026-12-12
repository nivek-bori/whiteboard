import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  defaultTreeLayoutMode, isTreeLayoutSpacing, treeLayoutBlend, treeLayoutSpacing, treeLayoutSpacingBounds,
  type TreeLayoutMode, type TreeLayoutStructure,
} from '../shared/tree-layout-mode';
import { writePreference } from './write-preference';

const filename = 'tree-layout.json';
function layoutStructure(value: unknown): TreeLayoutStructure | undefined {
  if (value === 'compact' || value === 0) return 'compact';
  if (value === 'crossings' || value === 1) return 'crossings';
  if (typeof value === 'number' && value > 0 && value < 1) return value;
  return undefined;
}

function composeLayout(mode: TreeLayoutStructure, spacing: number): TreeLayoutMode {
  return spacing === treeLayoutSpacingBounds.default ? mode : { blend: treeLayoutBlend(mode), spacing };
}

export function readLayoutMode(userData: string): TreeLayoutMode {
  try {
    const saved = JSON.parse(readFileSync(join(userData, filename), 'utf8')) as
      { mode?: unknown; spacing?: unknown } | null;
    const mode = saved?.mode === 'short' ? 0.5 : layoutStructure(saved?.mode) ?? defaultTreeLayoutMode;
    const spacing = isTreeLayoutSpacing(saved?.spacing) ? saved.spacing : treeLayoutSpacingBounds.default;
    return composeLayout(mode, spacing);
  } catch { /* Use the default for missing or unreadable settings. */ }
  return defaultTreeLayoutMode;
}

export function saveLayoutMode(userData: string, value: unknown): TreeLayoutMode {
  const previous = readLayoutMode(userData);
  let mode = layoutStructure(value);
  let spacing = treeLayoutSpacing(previous);
  if (value && typeof value === 'object' && 'spacing' in value) {
    if (!isTreeLayoutSpacing(value.spacing)) throw new Error('Unknown node spacing.');
    spacing = value.spacing;
    mode = layoutStructure('blend' in value ? value.blend : treeLayoutBlend(previous));
  }
  if (mode === undefined) throw new Error('Unknown tree layout.');
  writePreference(userData, filename, { mode, spacing });
  return composeLayout(mode, spacing);
}
