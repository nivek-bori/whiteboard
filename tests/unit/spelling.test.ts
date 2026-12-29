import { describe, expect, it } from 'vitest';
import { spellingWords } from '../../src/renderer/editor/spelling';

describe('spellingWords', () => {
  it('keeps UTF-16 offsets across accents and surrogate pairs', () => {
    const text = '😀 mispeling résumé recieve\n你好';
    const words = spellingWords(text);
    expect(words.map(({ word }) => word)).toEqual(['mispeling', 'résumé', 'recieve', '你好']);
    for (const { word, start, end } of words) expect(text.slice(start, end)).toBe(word);
    expect(words[0].start).toBe(3);
  });

  it('ignores punctuation and bounds native requests', () => {
    expect(spellingWords('... hello, world!').map(({ word }) => word)).toEqual(['hello', 'world']);
    expect(spellingWords('x'.repeat(129))).toEqual([]);
  });
});
