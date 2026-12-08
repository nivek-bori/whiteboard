import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAppearance, writeAppearance } from '../../src/main/appearance';

const choices = ['system', 'light', 'dark'] as const;

describe('profile appearance settings', () => {
  let profile: string;
  let settings: string;

  beforeEach(() => {
    profile = mkdtempSync(path.join(os.tmpdir(), 'whiteboard-appearance-'));
    settings = path.join(profile, 'appearance.json');
  });
  afterEach(() => rmSync(profile, { recursive: true, force: true }));

  it('defaults to System without creating a preference', () => {
    expect(readAppearance(profile)).toBe('system');
    expect(readdirSync(profile)).toEqual([]);
  });

  it.each([
    '{"appearance":',
    '{"appearance":"Dark"}',
    '{"appearance":"auto"}',
    '{"appearance":false}',
    '{"appearance":null}',
    '{}',
    '"dark"',
    'null',
    '[{"appearance":"dark"}]',
  ])('falls back to System for invalid settings %s', (bytes) => {
    writeFileSync(settings, bytes);
    expect(readAppearance(profile)).toBe('system');
    expect(readFileSync(settings, 'utf8')).toBe(bytes);
  });

  it.each(choices)('round-trips %s in the documented JSON format', (choice) => {
    writeAppearance(profile, choice);
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({ appearance: choice });
    expect(readAppearance(profile)).toBe(choice);
  });

  it('creates settings in the requested profile without affecting a different profile', () => {
    const first = path.join(profile, 'first');
    const second = path.join(profile, 'second');
    mkdirSync(first);
    mkdirSync(second);
    writeAppearance(first, 'dark');
    expect(readAppearance(second)).toBe('system');
    writeAppearance(second, 'light');
    expect(readAppearance(first)).toBe('dark');
    expect(readAppearance(second)).toBe('light');
  });

  it('replaces existing settings without overwriting the file held by an open reader', () => {
    writeAppearance(profile, 'light');
    const reader = openSync(settings, 'r');
    try {
      writeAppearance(profile, 'dark');
      expect(readAppearance(profile)).toBe('dark');
      expect(JSON.parse(readFileSync(reader, 'utf8'))).toEqual({ appearance: 'light' });
      expect(readdirSync(profile)).toEqual(['appearance.json']);
    } finally {
      closeSync(reader);
    }
  });

  it('preserves the destination and cleans up if an atomic replacement fails', () => {
    mkdirSync(settings);
    const marker = path.join(settings, 'marker');
    writeFileSync(marker, 'original');
    expect(() => writeAppearance(profile, 'dark')).toThrow();
    expect(readdirSync(profile)).toEqual(['appearance.json']);
    expect(readFileSync(marker, 'utf8')).toBe('original');
  });
});
