import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writePreference } from './write-preference';

const filename = 'text-layout.json';

function isWidth(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function readMaxTextWidth(userData: string): number | null {
  try {
    const value = JSON.parse(readFileSync(join(userData, filename), 'utf8'))?.maxTextWidth;
    return isWidth(value) ? value : null;
  } catch { return null; }
}

export function saveMaxTextWidth(userData: string, value: unknown): number | null {
  if (value !== null && !isWidth(value)) throw new Error('Use a positive width or leave it blank.');
  writePreference(userData, filename, { maxTextWidth: value });
  return value;
}
