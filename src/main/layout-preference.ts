import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultTreeLayoutMode, type TreeLayoutMode } from '../shared/tree-layout-mode';
import { writePreference } from './write-preference';

const filename = 'tree-layout.json';
function valid(value: unknown): value is TreeLayoutMode {
  return value === 'compact' || value === 'short' || value === 'crossings';
}

export function readLayoutMode(userData: string): TreeLayoutMode {
  try {
    const mode: unknown = JSON.parse(readFileSync(join(userData, filename), 'utf8'))?.mode;
    if (valid(mode)) return mode;
  } catch { /* Use the default for missing or unreadable settings. */ }
  return defaultTreeLayoutMode;
}

export function saveLayoutMode(userData: string, mode: unknown): TreeLayoutMode {
  if (!valid(mode)) throw new Error('Unknown tree layout.');
  writePreference(userData, filename, { mode });
  return mode;
}
