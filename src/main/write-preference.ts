import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function writePreference(userDataPath: string, filename: string, value: object) {
  mkdirSync(userDataPath, { recursive: true });
  const temporary = join(userDataPath, `.${filename}-${randomUUID()}.tmp`);
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(value));
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, join(userDataPath, filename));
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* Preserve the original write error. */ }
    throw error;
  }
}
