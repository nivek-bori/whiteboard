import { describe, expect, it } from 'vitest';
import type { Board } from '../../src/shared/board';
import type { RegionAnchor } from '../../src/shared/region-chat';
import { enforceEditScope } from '../../src/main/codex-edit-scope';
import { applyCodexProposal, parseCodexProposal } from '../../src/main/codex-chat-edits';

const board: Board = { schemaVersion: 1,
  boxes: { a: { x: 0, y: 0, text: 'A gold ring', formats: [{start:7, end:11, bold:true}] },
    b: { x: 100, y: 0, text: 'B' }, c: { x: 200, y: 0, text: 'C' } },
  arrows: { ab: {from:'a', to:'b'} }, trees: { t: {members:['a','b'],x:30,y:0} },
};
const selected: RegionAnchor = {kind:'objects', ids:['a']};
const range: RegionAnchor = {kind:'text', boxId:'a', start:2,end:6,quote:'gold'};
function edit(operations: object[], anchor: RegionAnchor, source = board) {
  const question = 'Edit the selection';
  const response = parseCodexProposal(JSON.stringify({ operations, editRequest:question, answer:'' }));
  const candidate = applyCodexProposal(source, question, response);
  enforceEditScope(source, candidate, anchor);
  return candidate;
}

describe('selection write boundaries', () => {
  it('allows styles, range formatting and creation referencing unselected endpoints', () => {
    const changed = edit([
      {kind:'style-box',id:'a',font:'mono',color:'red'}, {kind:'format-range', id:'a',start:2,end:6,mark:'underline',enabled:true},
      {kind:'add-arrow', id:'ca', from:'c', to:'a'},
      {kind:'style-arrow', id:'ca', color:'grey'}, {kind:'set-layer', id:'a', z:9}, {kind:'resize-box',id:'a',width:123},
    ], selected);
    expect(changed.arrows.ca.color).toBe('grey');
    expect(changed.boxes.a).toMatchObject({font:'mono',color:'red',z:9,width:123});
    expect(changed.boxes.a.formats).toEqual([{start:2,end:6,underline:true},{start:7,end:11,bold:true}]);
    expect(edit([{kind:'resize-box',id:'a',width:null}], selected, changed).boxes.a.width).toBeUndefined();
    expect(edit([{kind:'ungroup-node',id:'a'}], selected, changed).trees?.t.members).toEqual(['b']);
  });

  it('rejects other records, implicit tree moves, independent arrow deletion and tree merging', () => {
    for (const operation of [
      {kind:'style-arrow',id:'ab',color:'red'},
      {kind:'move-box',id:'a',x:100,y:50},
      {kind:'remove-arrow',id:'ab'},
      {kind:'group-tree',id:'new',members:['a','c']},
    ]) expect(() => edit([operation], selected)).toThrow(/outside the chat selection/);
  });

  it('removes only the selected boxes, incident arrows and selected independent arrows', () => {
    const source: Board = {
      ...board, arrows: { ...board.arrows, bc: { from: 'b', to: 'c' } },
    };
    const operations = [{ kind: 'remove-box', id: 'a' }];
    const candidate = edit(operations, selected, source);
    expect(candidate.boxes).toEqual({ b: source.boxes.b, c: source.boxes.c });
    expect(candidate.arrows).toEqual({ bc: source.arrows.bc });
    expect(candidate.trees).toEqual({ t: { members: ['b'], x: 30, y: 0 } });
    expect(() => edit([...operations, { kind: 'remove-arrow', id: 'bc' }], selected, source)).toThrow(/outside/);
    expect(edit([...operations, { kind: 'remove-arrow', id: 'bc' }], { kind: 'objects', ids: ['a', 'bc'] }, source)
      .arrows).toEqual({});
  });

  it('accepts edits and format runs inside a text selection, preserving its formatted suffix', () => {
    const editResult = edit([
      {kind:'replace-range',id:'a',start:2,end:6,text:'silver'},
      {kind:'format-range',id:'a',start:2,end:8,mark:'italic',enabled:true},
    ], range);
    expect(editResult.boxes.a.text).toBe('A silver ring');
    expect(editResult.boxes.a.formats).toEqual([{start:2,end:8,italic:true},{start:9,end:13,bold:true}]);
  });

  it('can create related objects from a passage without changing other text', () => {
    const result = edit([
      {kind:'add-box',id:'d',text:'Extra',x:0,y:0,width:null},
      {kind:'add-arrow',id:'ad',from:'a',to:'d'},
    ], range);
    expect(result.boxes.a).toEqual(board.boxes.a);
    expect(result.arrows.ad).toMatchObject({from:'a',to:'d'});
  });

  it('preserves the nonblank box invariant and forbids deleting the box through a text range', () => {
    const text = board.boxes.a.text;
    const anchor = { kind: 'text' as const, boxId: 'a', start: 0, end: text.length, quote: text };
    const replacement = { kind: 'replace-range', id: 'a', start: 0, end: text.length, text: '' };
    expect(() => edit([replacement], anchor)).toThrow(/non-whitespace character/);
    expect(() => edit([{ kind: 'remove-box', id: 'a' }], anchor)).toThrow(/outside the chat selection/);
  });

  it('rejects box-wide styling, edits outside a substring and changed marks following it', () => {
    for (const operation of [
      {kind:'style-box',id:'a',color:'red',font:null},
      {kind:'update-box',id:'a',text:'A steel bar',width:null},
      {kind:'format-range',id:'a',start:7,end:11,mark:'bold',enabled:false},
    ]) expect(() => edit([operation], range)).toThrow(/outside the chat selection/);
  });

  it('rejects split surrogate pairs and detached or stale text ranges', () => {
    const emoji = {...board,boxes:{...board.boxes,a:{x:0,y:0,text:'A🌿B'}}};
    expect(() => edit([{kind:'replace-range',id:'a',start:2,end:3,text:'!'}], selected, emoji)).toThrow(/UTF-16/);
    for (const stale of [{...range,quote:'oops'}, {...range,end:2,quote:''}]) {
      expect(() => edit([{kind:'replace-range',id:'a',start:2,end:6,text:'red'}], stale)).toThrow(/outside/);
    }
  });
});
