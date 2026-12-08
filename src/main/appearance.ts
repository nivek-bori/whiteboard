import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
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

  mkdirSync(userDataPath, { recursive: true });
  const temporary = join(userDataPath, `.appearance-${randomUUID()}.tmp`);
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify({ appearance: choice }));
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, join(userDataPath, preferenceFile));
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* Preserve the original write error. */ }
    throw error;
  }
}
