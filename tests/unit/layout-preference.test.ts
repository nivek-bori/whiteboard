import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readLayoutMode, saveLayoutMode } from '../../src/main/layout-preference';
import { defaultTreeLayoutMode } from '../../src/shared/tree-layout-mode';

describe('tree layout preference', () => {
  let profile: string;
  beforeEach(async () => { profile = await mkdtemp(join(tmpdir(), 'whiteboard-layout-')); });
  afterEach(async () => { await rm(profile, { recursive: true, force: true }); });

  it('uses the default for missing, unknown and malformed preferences', async () => {
    expect(readLayoutMode(profile)).toBe(defaultTreeLayoutMode);
    for (const data of ['{', 'null', '{"mode":"random"}']) {
      await writeFile(join(profile, 'tree-layout.json'), data);
      expect(readLayoutMode(profile)).toBe(defaultTreeLayoutMode);
    }
  });

  it('persists all choices and rejects an invalid replacement', () => {
    for (const mode of ['compact', 'short', 'crossings']) {
      expect(saveLayoutMode(profile, mode)).toBe(mode);
      expect(readLayoutMode(profile)).toBe(mode);
    }
    expect(() => saveLayoutMode(profile, 'unknown')).toThrow();
    expect(readLayoutMode(profile)).toBe('crossings');
  });
});
