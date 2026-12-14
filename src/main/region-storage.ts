import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type RegionThread, type RegionAnchor, sameRegion, validRegionAnchor } from '../shared/region-chat';
import { writePreference } from './write-preference';

interface Source { token: string; path?: string | null }

/** Each board's conversations are private to this application profile. */
export class RegionStorage {
  private readonly directory: string;
  private token = '';
  private path: string | null = null;
  private threads: RegionThread[] = [];

  constructor(userData: string) {
    this.directory = join(userData, 'selection-chats');
  }

  private filename(path: string) {
    return createHash('sha256').update(path).digest('hex') + '.json';
  }

  private load(path: string): RegionThread[] {
    let raw: string;
    try { raw = readFileSync(join(this.directory, this.filename(path)), 'utf8'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || !('threads' in value) || !Array.isArray(value.threads) ||
        !value.threads.every(thread => thread && typeof thread.id === 'string' &&
          typeof thread.color === 'string' && validRegionAnchor(thread.anchor) &&
          Array.isArray(thread.history) && thread.history.every((exchange: RegionThread['history'][number]) =>
            exchange && typeof exchange.question === 'string' && typeof exchange.answer === 'string'))) {
      throw new Error('Unable to read saved selection chats.');
    }
    return value.threads;
  }

  sync(source: Source) {
    let path = source.path ?? null;
    if (path) {
      try { path = realpathSync(path); } catch { path = resolve(path); }
    }
    if (this.token === source.token && this.path === path) return;
    const saved = path ? this.load(path) : [];
    if (this.token === source.token && path && this.threads.length) {
      // Preserve the conversation when an Untitled board is saved or the same board is saved as a copy.
      const ids = new Set(this.threads.map(t => t.id));
      const combined = [...saved.filter(t => !ids.has(t.id)), ...this.threads];
      writePreference(this.directory, this.filename(path), { threads: combined });
      this.threads = combined;
    } else {
      this.threads = saved;
    }
    this.token = source.token;
    this.path = path;
  }

  list(source: Source) {
    this.sync(source);
    return this.threads;
  }

  private write(threads: RegionThread[]) {
    if (this.path) writePreference(this.directory, this.filename(this.path), { threads });
    this.threads = threads;
  }

  open(source: Source, anchor: RegionAnchor) {
    const threads = this.list(source);
    const match = threads.find(t => sameRegion(t.anchor, anchor));
    if (match) {
      this.activate(source, match.id);
      return match;
    }
    // Golden-angle spacing keeps adjacent thread colors visibly distinct.
    const used = new Set(threads.map(thread => thread.color));
    let color: string;
    let index = 0;
    do {
      const hue = (16 + index++ * 137.508) % 360;
      color = `hsl(${hue.toFixed(3)} 46% 56%)`;
    } while (used.has(color));
    const thread = { id: randomUUID(), color, anchor, history: [] };
    this.write([...threads, thread]);
    return thread;
  }

  // The persisted array is ordered from least to most recently opened.
  activate(source: Source, id: string) {
    const threads = this.list(source);
    const index = threads.findIndex(thread => thread.id === id);
    if (index >= 0 && index !== threads.length - 1) {
      this.write([...threads.filter(thread => thread.id !== id), threads[index]]);
    }
  }

  remove(source: Source, id: string) {
    const threads = this.list(source);
    if (threads.some(thread => thread.id === id)) this.write(threads.filter(thread => thread.id !== id));
  }

  update(source: Source, id: string, change: (current: RegionThread) => RegionThread) {
    const threads = this.list(source);
    const index = threads.findIndex(t => t.id === id);
    if (index < 0) throw new Error('The selected conversation is unavailable.');
    const next = change(threads[index]);
    this.write(threads.map((t, i) => i === index ? next : t));
    return next;
  }
}
