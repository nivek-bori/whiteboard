import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import schema from '../../schema/whiteboard-v1.schema.json';
import { applyCodexProposal, parseCodexProposal } from '../../src/main/codex-chat-edits';
import { copyFragment, encodeFragment, pasteFragment, readClipboardText } from '../../src/shared/board-clipboard';
import { colors, defaultFont, fonts, selectableFont, selectableFonts } from '../../src/shared/board-style';
import { emptyBoard, parseBoard, serializeBoard, type Board } from '../../src/shared/board';
import { styleSelection, updateBox } from '../../src/shared/commands';
import { estimatedCharacterWidth, estimateBoardLayout } from '../../src/shared/estimated-bounds';

function sample(): Board {
  return {
    schemaVersion: 1,
    boxes: {
      a: { x: 0, y: 10, text: 'A label' },
      b: { x: 260, y: 130, text: 'Another label' },
      c: { x: 40, y: 250, text: 'Unselected' },
    },
    arrows: { edge: { from: 'a', to: 'b' } },
  };
}

it('validates and canonically round-trips optional styles without changing legacy entities', () => {
  expect(Object.keys(colors)).toEqual(schema.$defs.color.enum);
  expect(Object.keys(fonts)).toEqual(schema.$defs.font.enum);
  const board = sample();
  board.boxes.a = { ...board.boxes.a, font: 'serif', color: 'light-violet' };
  board.arrows.edge.color = 'green';
  const canonical = serializeBoard(board);
  expect(Object.keys(JSON.parse(canonical).boxes.a)).toEqual(['x', 'y', 'text', 'color', 'font']);
  expect(Object.keys(JSON.parse(canonical).arrows.edge)).toEqual(['from', 'to', 'color']);
  expect(parseBoard(canonical)).toEqual(board);
  expect(parseBoard(canonical).boxes.b).toEqual(sample().boxes.b);
  expect(serializeBoard(parseBoard(canonical))).toBe(canonical);

  const invalid = JSON.parse(canonical);
  invalid.boxes.a.font = 'Arial';
  expect(() => parseBoard(JSON.stringify(invalid))).toThrow(/boxes\.a\.font: use one of/);
  delete invalid.boxes.a.font;
  invalid.arrows.edge.color = '#099268';
  expect(() => parseBoard(JSON.stringify(invalid))).toThrow(/arrows\.edge\.color: use one of/);
  delete invalid.arrows.edge.color;
  invalid.arrows.edge.font = 'draw';
  expect(() => parseBoard(JSON.stringify(invalid))).toThrow(/arrows\.edge\.font: unknown field/);
});

it('applies one mixed-selection style transaction while retaining positions, endpoints, and no-ops', () => {
  const board = sample();
  expect(styleSelection(board, ['a', 'edge'], { font: 'times', color: 'black' })).toBe(board);
  expect(styleSelection(board, ['edge', 'missing'], { font: 'mono' })).toBe(board);
  Object.freeze(board.boxes);
  Object.freeze(board.arrows);
  const next = styleSelection(board, ['a', 'edge', 'b', 'a'], { color: 'red', font: 'mono' });
  expect(next.boxes.a).toEqual({ ...board.boxes.a, color: 'red', font: 'mono' });
  expect(next.boxes.b).toEqual({ ...board.boxes.b, color: 'red', font: 'mono' });
  expect(next.boxes.c).toBe(board.boxes.c);
  expect(next.arrows.edge).toEqual({ ...board.arrows.edge, color: 'red' });
  expect(styleSelection(next, ['a', 'b', 'edge'], { color: 'red' })).toBe(next);
  const edited = updateBox(next, 'a', { text: 'Revised', width: 38 });
  expect(edited.boxes.a).toEqual({ ...next.boxes.a, text: 'Revised', width: 38 });
});

it('keeps styles in structured clipboard round trips and font-aware layout', () => {
  const board = styleSelection(sample(), ['a', 'edge'], { color: 'green', font: 'mono' });
  const fragment = copyFragment(board, ['edge'], new Map())!;
  const content = readClipboardText(encodeFragment(fragment));
  expect(content.kind).toBe('fragment');
  if (content.kind !== 'fragment') return;
  const pasted = pasteFragment(emptyBoard(), content.board, { x: 100, y: 200 }).board;
  const [edge] = Object.values(pasted.arrows);
  expect(edge.color).toBe('green');
  expect(pasted.boxes[edge.from]).toMatchObject({ x: 100, y: 200, color: 'green', font: 'mono' });
  expect(pasted.boxes[edge.to].font).toBeUndefined();
  expect(estimateBoardLayout(board).bounds.get('a')!.w).toBeGreaterThan(estimateBoardLayout(sample()).bounds.get('a')!.w);
});

it('preserves explicit styles on Codex text edits, moves and redirects', () => {
  const board = styleSelection(sample(), ['a', 'edge'], { color: 'blue', font: 'sans' });
  const proposal = parseCodexProposal(JSON.stringify({
    answer: 'Updated.',
    editRequest: 'Revise the board',
    operations: [
      { kind: 'update-box', id: 'a', text: 'Renamed', width: 100 },
      { kind: 'move-box', id: 'a', x: 100, y: 200 },
      { kind: 'redirect-arrow', id: 'edge', from: 'a', to: 'c' },
    ],
  }));
  const changed = applyCodexProposal(board, 'Revise the board', proposal);
  expect(changed.boxes.a).toEqual({ x: 100, y: 200, text: 'Renamed', width: 100, color: 'blue', font: 'sans' });
  expect(changed.arrows.edge).toEqual({ from: 'a', to: 'c', color: 'blue' });
});

it('offers four selectable fonts and treats times, serif and no font as the same Serif', () => {
  expect([...selectableFonts]).toEqual(['draw', 'sans', 'serif', 'mono']);
  expect(selectableFonts.every((font) => font in fonts)).toBe(true);
  expect(Object.keys(fonts)).toContain('times');
  expect(defaultFont).toBe('times');
  expect(selectableFont(undefined)).toBe('serif');
  expect(selectableFont('times')).toBe('serif');
  expect(selectableFont('serif')).toBe('serif');
  for (const font of ['draw', 'sans', 'mono'] as const) expect(selectableFont(font)).toBe(font);
  expect(estimatedCharacterWidth('times')).toBe(estimatedCharacterWidth('serif'));
  expect(estimatedCharacterWidth()).toBe(estimatedCharacterWidth('serif'));
});

it('declares the bundled serif faces and maps every serif alias to them', () => {
  const base = readFileSync('src/renderer/base.css', 'utf8');
  const faces = [...base.matchAll(/@font-face\s*{[^}]*font-family: 'Whiteboard Serif';[^}]*}/g)].map(([face]) => ({
    file: /assets\/(IBMPlexSerif-[A-Za-z]+\.woff2)/.exec(face)![1],
    weight: /font-weight: (\d+)/.exec(face)![1],
    style: /font-style: (\w+)/.exec(face)![1],
    display: /font-display: (\w+)/.exec(face)![1],
  }));
  expect(faces).toEqual([
    { file: 'IBMPlexSerif-Medium.woff2', weight: '400', style: 'normal', display: 'block' },
    { file: 'IBMPlexSerif-Bold.woff2', weight: '700', style: 'normal', display: 'block' },
    { file: 'IBMPlexSerif-MediumItalic.woff2', weight: '400', style: 'italic', display: 'block' },
    { file: 'IBMPlexSerif-BoldItalic.woff2', weight: '700', style: 'italic', display: 'block' },
  ]);
  for (const { file } of faces) expect(existsSync('src/renderer/assets/' + file)).toBe(true);
  const styles = readFileSync('src/renderer/board-styles.css', 'utf8');
  expect(styles).toMatch(/\[data-board-font="serif"\],\s*\[data-board-font="times"\] {\s*--wb-object-font: 'Whiteboard Serif', serif;/);
  expect(styles).not.toMatch(/Georgia|Times New Roman/);
  expect(readFileSync('src/renderer/components/canvas.css', 'utf8')).toMatch(/var\(--wb-object-font, 'Whiteboard Serif', serif\)/);
});
