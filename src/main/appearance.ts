import { readFileSync } from 'node:fs';
import { writePreference } from './write-preference';
import { join } from 'node:path';

export type Appearance = 'system' | 'light' | 'dark';

const preferenceFile = 'appearance.json';

function isAppearance(value: unknown): value is Appearance {
  return value === 'system' || value === 'light' || value === 'dark';
}

export function readAppearance(userDataPath: string): Appearance {
  try {
    const preference: { appearance?: unknown } | null = JSON.parse(readFileSync(join(userDataPath, preferenceFile), 'utf8'));
    return isAppearance(preference?.appearance) ? preference.appearance : 'system';
  } catch {
    return 'system';
  }
}

export function writeAppearance(userDataPath: string, choice: Appearance): void {
  if (!isAppearance(choice)) throw new TypeError('Unsupported appearance choice.');

  writePreference(userDataPath, preferenceFile, { appearance: choice });
}
