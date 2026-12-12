import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultTreeLayoutMode, type TreeLayoutMode } from '../shared/tree-layout-mode';
import { writePreference } from './write-preference';

const filename = 'tree-layout.json';
function layoutMode(value: unknown): TreeLayoutMode | undefined {
  if (value === 'compact' || value === 0) return 'compact';
  if (value === 'crossings' || value === 1) return 'crossings';
  if (typeof value === 'number' && value > 0 && value < 1) return value;
  return undefined;
}

export function readLayoutMode(userData: string): TreeLayoutMode {
  try {
    const mode: unknown = JSON.parse(readFileSync(join(userData, filename), 'utf8'))?.mode;
    if (mode === 'short') return 0.5;
    return layoutMode(mode) ?? defaultTreeLayoutMode;
  } catch { /* Use the default for missing or unreadable settings. */ }
  return defaultTreeLayoutMode;
}

export function saveLayoutMode(userData: string, value: unknown): TreeLayoutMode {
  const mode = layoutMode(value);
  if (mode === undefined) throw new Error('Unknown tree layout.');
  writePreference(userData, filename, { mode });
  return mode;
}
