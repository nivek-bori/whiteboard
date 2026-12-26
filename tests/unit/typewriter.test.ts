import { describe, expect, it } from 'vitest';
import { preservesText, typewriterAllowsInput } from '../../src/shared/typewriter';

describe('typewriter text protection', () => {
  it('allows insertion anywhere while retaining every original code point in order', () => {
    for (const [before, after] of [['', 'First'], ['abc', 'xaybzc'], ['🧪a', '🧪 caféa'], ['x\ny', 'x\n\ny']]) {
      expect(preservesText(before, after)).toBe(true);
    }
    for (const [before, after] of [['abc', 'ac'], ['abc', 'abX'], ['ab', 'ba'], ['🧪', '\ud83e'], ['--', '—']]) {
      expect(preservesText(before, after)).toBe(false);
    }
  });
  it('rejects native deletion, undo and replacement targets but allows formatting', () => {
    for (const input of ['deleteContentBackward', 'deleteWordForward', 'deleteByCut', 'historyUndo', 'historyRedo', 'insertReplacementText']) {
      expect(typewriterAllowsInput(input, false)).toBe(false);
    }
    for (const input of ['insertText', 'insertFromPaste', 'insertParagraph']) {
      expect(typewriterAllowsInput(input, false)).toBe(true);
      expect(typewriterAllowsInput(input, true)).toBe(false);
    }
    expect(typewriterAllowsInput('formatBold', true)).toBe(true);
  });
});
