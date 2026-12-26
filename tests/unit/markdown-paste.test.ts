import { describe, expect, it } from 'vitest';
import { convertMarkdown, insertMarkdown } from '../../src/shared/markdown-paste';

describe('Markdown paste', () => {
  it('converts mixed and shared delimiters, including nested emphasis around emoji', () => {
    expect(convertMarkdown(' **bold _🧪_ tail**\r\n***both*** ')).toEqual({
      text: ' bold 🧪 tail\r\nboth ',
      formats: [
        { start: 1, end: 6, bold: true }, { start: 6, end: 8, bold: true, italic: true },
        { start: 8, end: 13, bold: true }, { start: 15, end: 19, bold: true, italic: true },
      ],
    });
    expect(convertMarkdown('***both** italic*')).toEqual({ text: 'both italic', formats: [
      { start: 0, end: 4, bold: true, italic: true }, { start: 4, end: 11, italic: true },
    ] });
  });

  it('preserves whitespace and plain punctuation, plus literal code and unsupported syntax', () => {
    const source = '  # Title\r\n\r\n* list\r\n2 * 3, snake_case, *unclosed\r\n\r\nstray*\n~~strike~~ `**code**` [link](url) <u>literal</u> ';
    expect(convertMarkdown(source)).toEqual({ text: source });
    expect(convertMarkdown('\\*one\\* and \\_two\\_ then **yes**')).toEqual({
      text: '*one* and _two_ then yes', formats: [{ start: 21, end: 24, bold: true }],
    });
    expect(convertMarkdown('*first\r\nsecond*')).toEqual({
      text: 'first\r\nsecond', formats: [{ start: 0, end: 13, italic: true }],
    });
  });

  it('splices a selection and combines pasted and surrounding marks', () => {
    const current = { text: 'a🧪bc', formats: [{ start: 0, end: 4, underline: true }, { start: 4, end: 5, italic: true }] } as const;
    const result = insertMarkdown({ ...current, formats: [...current.formats] }, { start: 1, end: 4 }, '**😀** X');
    expect(result).toEqual({ text: 'a😀 Xc', range: { start: 5, end: 5 }, formats: [
      { start: 0, end: 1, underline: true }, { start: 1, end: 3, bold: true, underline: true },
      { start: 3, end: 5, underline: true }, { start: 5, end: 6, italic: true },
    ] });
    expect(insertMarkdown({ text: current.text }, { start: 2, end: 4 }, '**x**')).toBeNull();
  });

  it('applies the storage limit to the resulting code points', () => {
    const current = { text: '🧪'.repeat(32767) };
    const end = current.text.length;
    expect(insertMarkdown(current, { start: end, end }, '_🧪_')?.range.start).toBe(end + 2);
    expect(insertMarkdown(current, { start: end, end }, '_🧪🧪_')).toBeNull();
  });
});
