import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readLayoutMode, saveLayoutMode } from '../../src/main/layout-preference';
import { defaultTreeLayoutMode, treeLayoutEngine } from '../../src/shared/tree-layout-mode';

describe('tree layout preference', () => {
  let profile: string;
  beforeEach(async () => { profile = await mkdtemp(join(tmpdir(), 'whiteboard-layout-')); });
  afterEach(async () => { await rm(profile, { recursive: true, force: true }); });

  it('uses the default for missing, unknown and malformed preferences', async () => {
    expect(readLayoutMode(profile)).toBe(defaultTreeLayoutMode);
    for (const data of ['{', 'null', '{"mode":"random"}', '{"mode":-0.1}', '{"mode":1.1}', '{"mode":"0.37"}']) {
      await writeFile(join(profile, 'tree-layout.json'), data);
      expect(readLayoutMode(profile)).toBe(defaultTreeLayoutMode);
    }
  });

  it('preserves saved endpoints and migrates the retired layout to the midpoint', async () => {
    for (const [stored, expected] of [['compact', 'compact'], ['crossings', 'crossings'], ['short', 0.5]]) {
      await writeFile(join(profile, 'tree-layout.json'), JSON.stringify({ mode: stored }));
      expect(readLayoutMode(profile)).toBe(expected);
    }
  });

  it('persists spacing independently of structure and rejects out-of-range distances', () => {
    saveLayoutMode(profile, 0.25);
    expect(saveLayoutMode(profile, { spacing: 0.5 })).toEqual({ blend: 0.25, spacing: 0.5 });
    expect(saveLayoutMode(profile, 'compact')).toEqual({ blend: 0, spacing: 0.5 });
    expect(saveLayoutMode(profile, { spacing: 1.5 })).toEqual({ blend: 0, spacing: 1.5 });
    expect(() => saveLayoutMode(profile, { spacing: 0.49 })).toThrow();
    expect(readLayoutMode(profile)).toEqual({ blend: 0, spacing: 1.5 });
    expect(saveLayoutMode(profile, { spacing: 1 })).toBe('compact');
  });

  it('round-trips the engine and preserves the other settings on independent updates', () => {
    expect(treeLayoutEngine(readLayoutMode(profile))).toBe('physics');
    saveLayoutMode(profile, { blend: 0.25, spacing: 1.4 });
    expect(saveLayoutMode(profile, { engine: 'physics' })).toEqual({ blend: 0.25, spacing: 1.4, engine: 'physics' });
    expect(treeLayoutEngine(readLayoutMode(profile))).toBe('physics');
    expect(saveLayoutMode(profile, 'compact')).toEqual({ blend: 0, spacing: 1.4, engine: 'physics' });
    expect(saveLayoutMode(profile, { spacing: 1 })).toEqual({ blend: 0, spacing: 1, engine: 'physics' });
    expect(readLayoutMode(profile)).toEqual({ blend: 0, spacing: 1, engine: 'physics' });
    expect(saveLayoutMode(profile, { engine: 'ranked' })).toEqual({ blend: 0, spacing: 1, engine: 'ranked' });
    expect(saveLayoutMode(profile, 0.37)).toEqual({ blend: 0.37, spacing: 1, engine: 'ranked' });
    expect(saveLayoutMode(profile, { spacing: 0.75 })).toEqual({ blend: 0.37, spacing: 0.75, engine: 'ranked' });
    expect(readLayoutMode(profile)).toEqual({ blend: 0.37, spacing: 0.75, engine: 'ranked' });
  });

  it('saves a complete choice and rejects invalid engine updates without changing it', () => {
    const choice = { blend: 0.37, spacing: 0.8, engine: 'physics' } as const;
    expect(saveLayoutMode(profile, choice)).toEqual(choice);
    expect(() => saveLayoutMode(profile, { engine: 'unknown', spacing: 1.2 })).toThrow('Unknown tree layout engine.');
    expect(() => saveLayoutMode(profile, { engine: 'ranked', spacing: 2 })).toThrow('Unknown node spacing.');
    expect(readLayoutMode(profile)).toEqual(choice);
  });

  it.each([undefined, 'unknown'])('uses Physics for an absent or unknown saved engine (%s)', async engine => {
    await writeFile(join(profile, 'tree-layout.json'), JSON.stringify({ mode: 'short', spacing: 1.25, engine }));
    const mode = readLayoutMode(profile);
    expect(mode).toEqual({ blend: 0.5, spacing: 1.25 });
    expect(treeLayoutEngine(mode)).toBe('physics');
  });

  it('persists fractional choices and rejects invalid replacements', () => {
    for (const mode of ['compact', 'crossings', 0.37, 0.654321]) {
      expect(saveLayoutMode(profile, mode)).toBe(mode);
      expect(readLayoutMode(profile)).toBe(mode);
    }
    for (const mode of ['short', 'unknown', -0.1, 1.1, Infinity, NaN, null]) {
      expect(() => saveLayoutMode(profile, mode)).toThrow();
      expect(readLayoutMode(profile)).toBe(0.654321);
    }
    expect(saveLayoutMode(profile, 0)).toBe('compact');
    expect(readLayoutMode(profile)).toBe('compact');
    expect(saveLayoutMode(profile, 1)).toBe('crossings');
    expect(readLayoutMode(profile)).toBe('crossings');
  });
});
